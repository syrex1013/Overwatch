"""Fetch Google Street View frames without a Maps API key.

The retired keyless perspective endpoint (geo0.ggpht.com/cbk) and the
GeoPhotoService metadata services are gone, but the tile service that
streetview-dl-style tools use still answers without a key:

    https://streetviewpixels-pa.googleapis.com/v1/tile?cb_client=maps_sv.tactile&panoid={pano}&x={x}&y={y}&zoom={z}

At zoom ``z`` a panorama is a ``2**z`` by ``2**(z-1)`` grid of 512 px tiles
(zoom 6+ and out-of-range tiles come back as one identical black placeholder).
Unofficial photospheres (``CAoS`` ids, which unwrap to ``CIHM`` media ids) are
rejected by the tile service; those are fetched whole from the lh3 jsapi2
endpoint instead. This script stitches the tiles into an equirectangular pano
and crops the same
perspective frames ``pilot/streetview.py fetch`` writes, so `streetview.py index`
consumes the output unchanged:

    python pilot/google_fetch.py --catalog .pilot-cache/google-lublin.jsonl --max-frames 8000
    python pilot/google_fetch.py --catalog .pilot-cache/google-wolynska-frames.jsonl
    python pilot/google_fetch.py "https://www.google.com/maps/@?api=1&map_action=pano&pano=PANOID&viewpoint=51.25,22.58"

Inputs may be catalog JSONL in either existing schema (probe records with
``pano``/``headings``, or frames records carrying ``source_url`` and one
``heading``), Google Maps pano URLs, or both. Downloads are resumable: frames
already on disk are skipped and recorded in the manifest.

Headings are relative to the tile origin. Google no longer exposes the
per-pano yaw metadata that would make them absolute compass headings (the
offset varies per pano; measured 303, 306 and 180 degrees on three Lublin
panos against API-key frames). All eight directions are still captured, which
is what gallery matching uses. Pass ``--yaw-offset`` when a pano's offset is
known to label crops with absolute headings.
"""

import argparse
import base64
import binascii
import json
import math
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / ".pilot-cache"
HEADINGS = (0, 45, 90, 135, 180, 225, 270, 315)
TILE_URL = "https://streetviewpixels-pa.googleapis.com/v1/tile"
TILE_SIZE = 512
USER_AGENT = "ImageOSINT/0.1 (local geolocation tool)"


def get_bytes(url, timeout=30, attempts=4):
    for attempt in range(attempts):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            if error.code in (400, 403, 404) or attempt == attempts - 1:
                raise
            time.sleep(1.5 * (attempt + 1))
        except (urllib.error.URLError, TimeoutError):
            if attempt == attempts - 1:
                raise
            time.sleep(1.5 * (attempt + 1))
    raise RuntimeError("unreachable")


def _read_varint(data, pos):
    value = 0
    shift = 0
    while pos < len(data):
        byte = data[pos]
        pos += 1
        value |= (byte & 0x7F) << shift
        if not byte & 0x80:
            return value, pos
        shift += 7
    raise ValueError("truncated varint")


def decode_caos_id(pano):
    """Unwrap a CAoS photosphere id to its CIHM media id, or None.

    CAoS ids are base64 protobufs ``{type: int32 = 1, id: string = 2}`` with
    type 10 for unofficial panoramas and ``.`` in place of ``=`` padding.
    """
    if not pano.startswith("CAoS"):
        return None
    text = pano.rstrip(".")
    try:
        raw = base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
        pos, pano_type, media_id = 0, None, None
        while pos < len(raw):
            tag, pos = _read_varint(raw, pos)
            field, wire = tag >> 3, tag & 7
            if field == 1 and wire == 0:
                pano_type, pos = _read_varint(raw, pos)
            elif field == 2 and wire == 2:
                length, pos = _read_varint(raw, pos)
                media_id = raw[pos:pos + length].decode("utf-8")
                pos += length
            else:
                return None
    except (ValueError, UnicodeDecodeError, binascii.Error):
        return None
    return media_id if pano_type == 10 and media_id else None


def photosphere_id(pano):
    """Media id for panoramas the tile service rejects, or None for official ids."""
    decoded = decode_caos_id(pano)
    if decoded:
        return decoded
    if pano.startswith(("CIHM", "CIAB")) or len(pano) > 22:
        return pano
    return None


def tile_url(pano, x, y, zoom):
    query = urllib.parse.urlencode(
        {"cb_client": "maps_sv.tactile", "panoid": pano, "x": x, "y": y, "zoom": zoom})
    return f"{TILE_URL}?{query}"


def tile_grid(zoom):
    """(columns, rows) of the tile pyramid at a zoom level."""
    return 2 ** zoom, max(1, 2 ** (zoom - 1))


class TileClient:
    """Tile fetches with placeholder detection and per-pano zoom resolution."""

    def __init__(self, fetch=get_bytes, timeout=30, delay=0.0, tile_workers=1):
        self.fetch = fetch
        self.timeout = timeout
        self.delay = delay
        self.tile_workers = tile_workers
        self._black = {}

    def tile(self, pano, x, y, zoom):
        if self.delay:
            time.sleep(self.delay)
        return self.fetch(tile_url(pano, x, y, zoom), self.timeout)

    def black_tile(self, pano, zoom):
        key = (pano, zoom)
        if key not in self._black:
            # An out-of-range coordinate on a real pano returns the placeholder tile;
            # an unknown pano id is rejected with HTTP 400 instead.
            self._black[key] = self.tile(pano, 999, 999, zoom)
        return self._black[key]

    def is_black(self, data, pano, zoom):
        return data == self.black_tile(pano, zoom)

    def resolve_zoom(self, pano, requested):
        """Highest zoom at or below the request that has tiles for this pano."""
        for zoom in range(requested, -1, -1):
            if not self.is_black(self.tile(pano, 0, 0, zoom), pano, zoom):
                return zoom
        return None

    def stitch(self, pano, zoom):
        """Download the tile grid into one equirectangular image, or None if empty."""
        columns, rows = tile_grid(zoom)
        pano_image = Image.new("RGB", (columns * TILE_SIZE, rows * TILE_SIZE))
        coords = [(column, row) for row in range(rows) for column in range(columns)]
        if self.tile_workers > 1:
            with ThreadPoolExecutor(max_workers=self.tile_workers) as pool:
                tiles = list(pool.map(lambda xy: self.tile(pano, xy[0], xy[1], zoom), coords))
        else:
            tiles = [self.tile(pano, column, row, zoom) for column, row in coords]
        for (column, row), data in zip(coords, tiles):
            if self.is_black(data, pano, zoom):
                continue
            pano_image.paste(Image.open(BytesIO(data)).convert("RGB"),
                             (column * TILE_SIZE, row * TILE_SIZE))
        return pano_image

    def photosphere(self, pano, zoom):
        """Fetch a whole photosphere equirect from the lh3 jsapi2 endpoint."""
        media_id = photosphere_id(pano)
        width = TILE_SIZE * 2 ** zoom
        url = f"https://lh3.ggpht.com/jsapi2/a/b/c/w{width}-h{width // 2}/{media_id}"
        if self.delay:
            time.sleep(self.delay)
        data = self.fetch(url, self.timeout)
        if data[:2] != b"\xff\xd8":
            raise ValueError(f"photosphere response is not a JPEG: {data[:80]!r}")
        return Image.open(BytesIO(data)).convert("RGB")

    def equirect(self, pano, zoom):
        """The pano as one equirectangular image: lh3 for photospheres, tiles otherwise."""
        if photosphere_id(pano):
            return self.photosphere(pano, zoom)
        resolved = self.resolve_zoom(pano, zoom)
        return self.stitch(pano, resolved) if resolved is not None else None


def crop_perspective(equirect, heading, pitch=0.0, fov=90.0, size=(640, 640), yaw_offset=0.0):
    """Crop one perspective frame from an equirectangular pano.

    ``heading`` is clockwise from the tile origin (plus ``yaw_offset``);
    ``fov`` is the horizontal field of view in degrees.
    """
    source = np.asarray(equirect)
    width, height = equirect.size
    out_w, out_h = size
    xs = (np.arange(out_w) + 0.5) / out_w * 2 - 1
    ys = (np.arange(out_h) + 0.5) / out_h * 2 - 1
    tan_h = math.tan(math.radians(fov) / 2)
    tan_v = tan_h * out_h / out_w
    grid_x, grid_y = np.meshgrid(xs, ys)
    dx = grid_x * tan_h
    dy = -grid_y * tan_v
    dz = np.ones_like(dx)
    pitch_rad = math.radians(pitch)
    dy_up = dy * math.cos(pitch_rad) + dz * math.sin(pitch_rad)
    dz_forward = -dy * math.sin(pitch_rad) + dz * math.cos(pitch_rad)
    lon = heading + yaw_offset + np.degrees(np.arctan2(dx, dz_forward))
    lat = np.degrees(np.arctan2(dy_up, np.hypot(dx, dz_forward)))
    map_x = ((lon + 180) % 360) / 360 * width
    map_y = np.clip((90 - lat) / 180 * height, 0, height - 1)
    rendered = cv2.remap(source, map_x.astype(np.float32), map_y.astype(np.float32),
                         cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    return Image.fromarray(rendered)


def parse_maps_url(url):
    """Extract pano id and viewpoint coordinates from a Google Maps URL."""
    parsed = urlparse(url)
    query = {key: values[0] for key, values in parse_qs(parsed.query).items()}
    pano = query.get("pano")
    if not pano:
        match = re.search(r"!1s(PANO[A-Za-z0-9_-]+|[A-Za-z0-9_-]{10,})", parsed.path + parsed.query)
        pano = match.group(1) if match else None
    latitude = longitude = None
    viewpoint = query.get("viewpoint", "")
    if "," in viewpoint:
        try:
            latitude, longitude = (float(part) for part in viewpoint.split(",", 1))
        except ValueError:
            latitude = longitude = None
    if latitude is None:
        match = re.search(r"@(-?\d+\.\d+),(-?\d+\.\d+)", parsed.path)
        if match:
            latitude, longitude = float(match.group(1)), float(match.group(2))
    if not pano:
        raise ValueError(f"no pano id found in URL: {url}")
    return {"pano": pano, "latitude": latitude, "longitude": longitude}


def record_pano(record):
    pano = record.get("pano") or record.get("sequence")
    if not pano and record.get("source_url"):
        pano = parse_maps_url(record["source_url"])["pano"]
    return pano


def job_headings(record, override=None):
    if override:
        return override
    if record.get("headings"):
        return [int(heading) for heading in record["headings"]]
    if record.get("heading") is not None:
        return [int(record["heading"])]
    return list(HEADINGS)


def record_jobs(record, override=None):
    pano = record_pano(record)
    if not pano:
        return []
    captured_at = record.get("captured_at") or record.get("date") or ""
    return [{"pano": pano, "heading": heading,
             "latitude": record.get("latitude"), "longitude": record.get("longitude"),
             "captured_at": captured_at} for heading in job_headings(record, override)]


def frame_name(pano, heading):
    return f"google-{pano}-{heading:03d}.jpg"


def frame_row(job, yaw_offset):
    return {"file": frame_name(job["pano"], job["heading"]), "source": "google",
            "title": f"{job['pano']}-{job['heading']}",
            "latitude": job["latitude"], "longitude": job["longitude"],
            "license": "Google", "author": "Google", "sequence": job["pano"],
            "heading": job["heading"], "captured_at": job["captured_at"],
            "source_url": f"https://www.google.com/maps/@?api=1&map_action=pano&pano={job['pano']}",
            "yaw_offset": yaw_offset}


def existing_frame(path):
    if not path.is_file() or path.stat().st_size == 0:
        return False
    with path.open("rb") as handle:
        return handle.read(2) == b"\xff\xd8"


def download_group(jobs, directory, manifest, options, client):
    """Fetch every job in one input group; write its frames manifest. Returns (saved, failed)."""
    seen = set()
    unique = []
    for job in jobs:
        key = (job["pano"], job["heading"])
        if key not in seen:
            seen.add(key)
            unique.append(job)
    jobs = unique
    directory.mkdir(parents=True, exist_ok=True)
    by_pano = {}
    for job in jobs:
        by_pano.setdefault(job["pano"], []).append(job)

    def pending(pano_jobs):
        return [job for job in pano_jobs
                if options.force or not existing_frame(directory / frame_name(job["pano"], job["heading"]))]

    def fetch_pano(item):
        pano, pano_jobs = item
        todo = pending(pano_jobs)
        if not todo:
            return pano, []
        try:
            pano_image = client.equirect(pano, options.zoom)
            if pano_image is None:
                return pano, [(job, "no tiles at any zoom") for job in todo]
        except Exception as error:
            return pano, [(job, str(error)) for job in todo]
        done = []
        for job in todo:
            try:
                frame = crop_perspective(pano_image, job["heading"], pitch=options.pitch,
                                         fov=options.fov, size=options.size, yaw_offset=options.yaw_offset)
                frame.save(directory / frame_name(pano, job["heading"]), quality=90)
                done.append(job)
            except Exception as error:
                done.append((job, str(error)))
        return pano, done

    finished = {}
    failed = 0
    todo_panos = [(pano, pano_jobs) for pano, pano_jobs in by_pano.items() if pending(pano_jobs)]
    print(f"fetching {len(jobs)} frames ({len(by_pano)} panoramas, {len(todo_panos)} to fetch) into {directory}; "
          f"headings are relative to each pano's tile origin" + (f" + {options.yaw_offset} deg yaw offset" if options.yaw_offset else ""))
    with ThreadPoolExecutor(max_workers=options.workers) as pool:
        for count, (pano, result) in enumerate(pool.map(fetch_pano, todo_panos), 1):
            for entry in result:
                if isinstance(entry, tuple):
                    failed += 1
                    if failed <= 5:
                        print(f"  skip {pano} {entry[0]['heading']}: {entry[1]}", file=sys.stderr)
                    finished[(pano, entry[0]["heading"])] = False
                else:
                    finished[(entry["pano"], entry["heading"])] = True
            if count % 25 == 0 or count == len(todo_panos):
                print(f"  {count}/{len(todo_panos)} panoramas fetched", flush=True)

    rows = []
    for job in jobs:
        key = (job["pano"], job["heading"])
        if finished.get(key, True) and existing_frame(directory / frame_name(*key)):
            rows.append(frame_row(job, options.yaw_offset))
        elif key not in finished:
            failed += 1
    manifest.parent.mkdir(parents=True, exist_ok=True)
    manifest.write_text("".join(json.dumps(row) + "\n" for row in rows))
    print(f"saved {len(rows)} frames, {failed} failed")
    print(f"wrote {manifest}")
    return len(rows), failed


def read_catalog(path, override):
    jobs, bad = [], 0
    for line in path.read_text().splitlines():
        if not line.strip():
            continue
        try:
            jobs.extend(record_jobs(json.loads(line), override))
        except (ValueError, KeyError, TypeError):
            bad += 1
    if bad:
        print(f"  warning: skipped {bad} unreadable lines in {path}", file=sys.stderr)
    return jobs


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("urls", nargs="*", help="Google Maps pano URLs")
    parser.add_argument("--catalog", type=Path, action="append", default=[],
                        help="probe or frames JSONL catalog (repeatable)")
    parser.add_argument("--directory", type=Path, help="where frame JPEGs go")
    parser.add_argument("--manifest", type=Path, help="frames JSONL to write (single input group only)")
    parser.add_argument("--headings", help="comma separated headings, default is the catalog's or eight directions")
    parser.add_argument("--max-frames", type=int, help="stop after this many frames")
    parser.add_argument("--size", default="640x640", help="frame size WxH, default 640x640 (matches streetview.py fetch)")
    parser.add_argument("--zoom", type=int, default=3, choices=range(0, 6),
                        help="tile zoom 0-5, default 3 (4096x2048 pano, 32 tiles); lower zoom auto-falls back per pano")
    parser.add_argument("--fov", type=float, default=90)
    parser.add_argument("--pitch", type=float, default=0)
    parser.add_argument("--yaw-offset", type=float, default=0,
                        help="add this many degrees to every crop heading (tile-origin headings are relative)")
    parser.add_argument("--workers", type=int, default=4, help="panoramas fetched in parallel")
    parser.add_argument("--tile-workers", type=int, default=1,
                        help="tiles fetched in parallel within one pano; total connections are roughly workers x tile-workers")
    parser.add_argument("--delay", type=float, default=0, help="seconds to wait before each tile request")
    parser.add_argument("--timeout", type=float, default=30)
    parser.add_argument("--force", action="store_true", help="re-fetch frames already on disk")
    parser.add_argument("--dry-run", action="store_true", help="print the job count and tile estimate, write nothing")
    options = parser.parse_args()

    try:
        options.size = tuple(int(part) for part in options.size.lower().split("x"))
        if len(options.size) != 2 or min(options.size) <= 0:
            raise ValueError
    except ValueError:
        parser.error("--size must look like 640x640")
    if options.max_frames is not None and options.max_frames <= 0:
        parser.error("--max-frames must be positive")
    override = [int(part) for part in options.headings.split(",")] if options.headings else None

    groups = []  # (jobs, manifest or None, label)
    for catalog in options.catalog:
        if not catalog.is_file():
            parser.error(f"catalog not found: {catalog}")
        groups.append((read_catalog(catalog, override), catalog.with_name(catalog.stem + "-frames.jsonl"), str(catalog)))
    if options.urls:
        url_jobs = []
        for url in options.urls:
            try:
                parsed = parse_maps_url(url)
            except ValueError as error:
                parser.error(str(error))
            url_jobs.extend(record_jobs({**parsed, "date": ""}, override))
        groups.append((url_jobs, None, "URLs"))
    if not groups:
        parser.error("give at least one --catalog or a Google Maps pano URL")

    if options.directory:
        directory = options.directory
    elif len(groups) == 1 and options.catalog:
        directory = options.catalog[0].with_suffix("")
    elif options.urls and not options.catalog:
        directory = CACHE / "google-urls"
    else:
        parser.error("--directory is required with multiple catalogs or a mix of catalogs and URLs")
    if options.manifest and len(groups) > 1:
        parser.error("--manifest needs a single input group; per-catalog manifests are derived from catalog names")
    if options.manifest:
        groups = [(jobs, options.manifest, label) for jobs, _, label in groups]
    groups = [(jobs, manifest if manifest else directory.with_name(directory.name + "-frames.jsonl"), label)
              for jobs, manifest, label in groups]

    remaining = options.max_frames
    sliced = []
    for jobs, manifest, label in groups:
        if remaining is not None:
            jobs = jobs[:remaining]
            remaining -= len(jobs)
        sliced.append((jobs, manifest, label))
    groups = sliced
    if options.dry_run:
        for jobs, _, label in groups:
            panos = len({job["pano"] for job in jobs})
            columns, rows = tile_grid(options.zoom)
            print(f"{label}: {len(jobs)} frames, {panos} panoramas, about {panos * columns * rows} tile requests at zoom {options.zoom} (less if a pano falls back)")
        print(f"dry run: {sum(len(jobs) for jobs, _, _ in groups)} frames planned, nothing fetched or written")
        return

    client = TileClient(timeout=options.timeout, delay=options.delay, tile_workers=options.tile_workers)
    saved = failed = 0
    for jobs, manifest, _ in groups:
        if not jobs:
            continue
        group_saved, group_failed = download_group(jobs, directory, manifest, options, client)
        saved += group_saved
        failed += group_failed
    if saved == 0:
        raise SystemExit("no frames were fetched; see the errors above")


if __name__ == "__main__":
    main()

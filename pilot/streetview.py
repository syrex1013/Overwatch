"""Pull Street View frames for one area and index them as a gallery.

Street View Static API, Essentials tier: 10,000 free image requests a month.
Metadata lookups are not charged. Set GOOGLE_MAPS_KEY to a key with the
Street View Static API enabled.

    python pilot/streetview.py probe --center 51.252392,22.585128 --radius 250
    python pilot/streetview.py probe --roads .pilot-cache/lublin-road-map.json --spacing 25 --catalog .pilot-cache/google-lublin.jsonl
    python pilot/streetview.py fetch --catalog .pilot-cache/google-wolynska.jsonl
    python pilot/streetview.py index --catalog .pilot-cache/google-wolynska.jsonl --slug lublin-google
"""

import argparse
import hashlib
import json
import math
import os
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / ".pilot-cache"
GALLERIES = CACHE / "cities"
HEADINGS = (0, 45, 90, 135, 180, 225, 270, 315)
VIEW_SIZE = 640
METADATA = "https://maps.googleapis.com/maps/api/streetview/metadata"
IMAGE = "https://maps.googleapis.com/maps/api/streetview"


def api_key():
    key = os.environ.get("GOOGLE_MAPS_KEY")
    if not key:
        raise SystemExit("Set GOOGLE_MAPS_KEY to a Street View Static API key.")
    return key


def get(url, attempts=3):
    for attempt in range(attempts):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "ImageOSINT/0.1"}), timeout=30) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            if error.code in (403, 404):
                raise
            if attempt == attempts - 1:
                raise
            time.sleep(1.5 * (attempt + 1))
        except (urllib.error.URLError, TimeoutError):
            if attempt == attempts - 1:
                raise
            time.sleep(1.5 * (attempt + 1))
    raise RuntimeError("unreachable")


def haversine(lat1, lon1, lat2, lon2):
    radius = 6371000
    phi = math.radians
    box = (math.sin(phi(lat2 - lat1) / 2) ** 2
           + math.cos(phi(lat1)) * math.cos(phi(lat2)) * math.sin(phi(lon2 - lon1) / 2) ** 2)
    return 2 * radius * math.asin(math.sqrt(min(1, box)))


def grid(centre, radius, spacing):
    lat, lon = centre
    step = spacing / 111320
    lon_step = step / math.cos(math.radians(lat))
    points = []
    for row in range(-int(radius / spacing), int(radius / spacing) + 1):
        for column in range(-int(radius / spacing), int(radius / spacing) + 1):
            y, x = lat + row * step, lon + column * lon_step
            if haversine(lat, lon, y, x) <= radius:
                points.append((round(y, 6), round(x, 6)))
    return points


def road_points(path, spacing):
    """Sample every road polyline in a lublin-road-map.json file at the given spacing in metres."""
    points = set()
    for _, _, line in json.loads(Path(path).read_text())["roads"]:
        carry = 0.0
        for (x1, y1), (x2, y2) in zip(line, line[1:]):
            length = haversine(y1, x1, y2, x2)
            distance = carry
            while distance <= length:
                t = distance / length if length else 0
                points.add((round(y1 + (y2 - y1) * t, 6), round(x1 + (x2 - x1) * t, 6)))
                distance += spacing
            carry = distance - length
    return sorted(points)


def probe(options):
    key = api_key()
    if options.roads:
        centre = None
        points = road_points(options.roads, options.spacing)
        print(f"probing {len(points)} road points every {options.spacing:.0f} m (metadata is not billed)")
    else:
        centre = tuple(float(part) for part in options.center.split(","))
        points = grid(centre, options.radius, options.spacing)
        print(f"probing {len(points)} grid points within {options.radius:.0f} m")

    def lookup(point):
        query = urllib.parse.urlencode({"location": f"{point[0]},{point[1]}", "radius": 50, "key": key})
        try:
            payload = json.loads(get(f"{METADATA}?{query}"))
        except urllib.error.HTTPError as error:
            return {"error": f"HTTP {error.code}"}
        if payload.get("status") != "OK":
            return {"status": payload.get("status"), "message": payload.get("error_message", "")}
        location = payload["location"]
        return {"pano": payload["pano_id"], "latitude": location["lat"], "longitude": location["lng"],
                "date": payload.get("date", ""), "status": "OK"}

    catalog = options.catalog
    catalog.parent.mkdir(parents=True, exist_ok=True)

    def checkpoint(panos):
        catalog.write_text("".join(json.dumps(dict(record, source="google", headings=list(HEADINGS))) + "\n"
                                   for record in panos.values()))

    results, tally, panos, done = [], {}, {}, 0
    checkpoint_every = max(500, len(points) // 40)
    with ThreadPoolExecutor(max_workers=8) as pool:
        for result in pool.map(lookup, points):
            done += 1
            status = result.get("status", "OK")
            tally[status] = tally.get(status, 0) + 1
            if result.get("pano"):
                results.append(result)
                panos.setdefault(result["pano"], result)
            if done % checkpoint_every == 0 or done == len(points):
                checkpoint(panos)
                print(f"  {done}/{len(points)} points, {len(panos)} panoramas so far", flush=True)
    if "REQUEST_DENIED" in tally:
        message = next((r.get("message") for r in results if r.get("message")), "")
        print(json.dumps(tally))
        raise SystemExit(f"Google refused the key: {message or 'enable Street View Static API and billing'}")
    checkpoint(panos)
    distances = sorted(haversine(centre[0], centre[1], record["latitude"], record["longitude"])
                       for record in panos.values()) if centre else []
    print(f"{len(panos)} distinct panoramas, nearest {distances[0]:.0f} m" if distances
          else f"{len(panos)} distinct panoramas" if panos else "no panoramas found")
    print(f"wrote {catalog}")


def fetch(options):
    key = api_key()
    records = [json.loads(line) for line in options.catalog.read_text().splitlines() if line.strip()]
    directory = options.directory or options.catalog.with_suffix("")
    directory.mkdir(parents=True, exist_ok=True)
    headings = [int(part) for part in options.headings.split(",")] if options.headings else None
    jobs = [(record, heading) for record in records for heading in headings or record.get("headings", HEADINGS)]
    if options.max_frames:
        jobs = jobs[:options.max_frames]
    print(f"fetching {len(jobs)} frames ({len(records)} panoramas) into {directory}; "
          f"Street View Static bills about $7 per 1,000 requests past the free tier")

    def download(job):
        record, heading = job
        name = f"google-{record['pano']}-{heading:03d}.jpg"
        path = directory / name
        if path.is_file() and path.stat().st_size > 0:
            return {"record": record, "heading": heading, "file": name, "cached": True}
        query = urllib.parse.urlencode({"size": f"{VIEW_SIZE}x{VIEW_SIZE}", "pano": record["pano"],
                                        "heading": heading, "pitch": 0, "fov": 90, "key": key})
        try:
            payload = get(f"{IMAGE}?{query}")
        except urllib.error.HTTPError as error:
            return {"record": record, "heading": heading, "error": f"HTTP {error.code}"}
        if payload[:2] != b"\xff\xd8":
            return {"record": record, "heading": heading, "error": payload[:200].decode("utf8", "replace")}
        path.write_bytes(payload)
        return {"record": record, "heading": heading, "file": name}

    rows, failed, used = [], 0, 0
    with ThreadPoolExecutor(max_workers=4) as pool:
        for done, result in enumerate(pool.map(download, jobs), 1):
            record = result["record"]
            if "error" in result:
                failed += 1
                if failed <= 5:
                    print(f"  skip {record['pano']} {result['heading']}: {result['error']}", file=sys.stderr)
                continue
            if not result.get("cached"):
                used += 1
            rows.append({"file": result["file"], "source": "google", "title": f"{record['pano']}-{result['heading']}",
                         "latitude": record["latitude"], "longitude": record["longitude"],
                         "license": "Google", "author": "Google", "sequence": record["pano"],
                         "heading": result["heading"], "captured_at": record.get("date", ""),
                         "source_url": f"https://www.google.com/maps/@?api=1&map_action=pano&pano={record['pano']}"})
            if done % 40 == 0:
                print(f"  {done}/{len(jobs)} frames, {used} billed this run")
    manifest = options.catalog.with_name(options.catalog.stem + "-frames.jsonl")
    manifest.write_text("".join(json.dumps(row) + "\n" for row in rows))
    print(f"saved {len(rows)} frames, {failed} failed, {used} requests billed this run")
    print(f"wrote {manifest}")


def index(options):
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import match
    import numpy as np
    import torch

    manifest = options.catalog.with_name(options.catalog.stem + "-frames.jsonl")
    records = [json.loads(line) for line in manifest.read_text().splitlines() if line.strip()]
    directory = options.directory or options.catalog.with_suffix("")

    embed = match.batch_embedder()
    dino = match.batch_dino_embedder()
    chunk_size = 256
    shards = directory.with_name(directory.name + "-shards")
    shards.mkdir(exist_ok=True)
    usable, vector_chunks, dino_chunks = [], [], []
    started, computed = time.time(), 0

    def load(start):
        def read(number):
            path = directory / records[number]["file"]
            if not path.is_file() or path.stat().st_size > match.MAX_BYTES:
                return None
            try:
                return match.decode(path.read_bytes())
            except ValueError:
                return None

        numbers = range(start, min(start + chunk_size, len(records)))
        decoded = list(decoders.map(read, numbers))
        return [n for n, f in zip(numbers, decoded) if f is not None], [f for f in decoded if f is not None]

    decoders = ThreadPoolExecutor(6)
    prefetch = ThreadPoolExecutor(1)
    starts = [start for start in range(0, len(records), chunk_size)
              if not (shards / f"{start:08d}.npz").is_file()]
    pending = {start: prefetch.submit(load, start) for start in starts[:2]}

    for start in range(0, len(records), chunk_size):
        shard = shards / f"{start:08d}.npz"
        if shard.is_file():
            with np.load(shard) as saved:
                kept, vectors_part, dino_part = saved["kept"], saved["vectors"], saved["dino"]
        else:
            kept, frames = pending.pop(start).result()
            following = starts.index(start) + 2
            if following < len(starts):
                pending[starts[following]] = prefetch.submit(load, starts[following])
            kept = np.array(kept, dtype=np.int64)
            vectors_part = embed(frames) if frames else np.zeros((0, 512), np.float32)
            with torch.autocast("mps", dtype=torch.float16):  # DINOv2 fp16: 2x faster, cosine 0.99999 vs fp32
                dino_part = dino(frames) if frames else np.zeros((0, 384), np.float32)
            partial = shard.with_suffix(".tmp.npz")
            np.savez(partial, kept=kept, vectors=vectors_part, dino=dino_part)
            partial.replace(shard)
            computed += len(range(start, min(start + chunk_size, len(records))))
            done = start + chunk_size
            rate = computed / (time.time() - started)
            eta = (len(records) - done) / rate if rate else 0
            print(f"  {min(done, len(records))}/{len(records)} frames, {rate:.1f}/s, eta {eta / 60:.0f} min", flush=True)
        usable.extend(records[number] for number in kept)
        vector_chunks.append(vectors_part)
        dino_chunks.append(dino_part)
    if not usable:
        raise SystemExit("No Street View frames decoded.")
    print(f"embedded {len(usable)} frames")

    vectors = np.concatenate(vector_chunks, axis=0)
    extra = {"dino_vectors": np.concatenate(dino_chunks, axis=0)}

    points = [(record["latitude"], record["longitude"]) for record in usable]
    centre = (sum(point[0] for point in points) / len(points), sum(point[1] for point in points) / len(points))
    radius = max(haversine(centre[0], centre[1], lat, lon) for lat, lon in points)
    digest = hashlib.sha256(json.dumps(usable, sort_keys=True).encode()).hexdigest()
    target = options.out or GALLERIES / "staging" / f"{options.slug}.npz"
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, suffix=".npz", delete=False) as pending:
        temporary = Path(pending.name)
    try:
        np.savez_compressed(
            temporary,
            version=digest,
            city=options.slug,
            label=options.label,
            latitude=centre[0],
            longitude=centre[1],
            radius=float(math.ceil(radius)),
            directory=str(directory),
            vectors=vectors.astype(np.float32),
            coords=np.array([[record["longitude"], record["latitude"]] for record in usable], dtype=np.float64),
            files=np.array([record["file"] for record in usable]),
            titles=np.array([record["title"] for record in usable]),
            sources=np.array([record["source"] for record in usable]),
            licenses=np.array([record["license"] for record in usable]),
            authors=np.array([record["author"] for record in usable]),
            sequences=np.array([record["sequence"] for record in usable]),
            source_urls=np.array([record["source_url"] for record in usable]),
            license_urls=np.array(["" for _ in usable]),
            panoramas=np.zeros(len(usable), dtype=bool),
            captured_at=np.array([record.get("captured_at", "") for record in usable]),
            headings=np.array([record["heading"] for record in usable], dtype=np.float32),
            **extra,
        )
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)
    print(f"Wrote {target} ({target.stat().st_size / 1e6:.1f} MB) with {len(usable)} Street View frames.")


def augment(options):
    """Add MegaLoc vectors to an index built by `index`: sharded and resumable, then PCA-reduced to --dims."""
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import match
    import numpy as np

    source = np.load(options.index, allow_pickle=False)
    contents = {key: source[key] for key in source.files}
    files, directory = [str(name) for name in contents["files"]], Path(str(contents["directory"]))
    embed = match.batch_megaloc_embedder()
    chunk_size = 256
    shards = directory.with_name(directory.name + "-megaloc-shards")
    shards.mkdir(exist_ok=True)

    def load(start):
        def read(name):
            path = directory / name
            if path.stat().st_size > match.MAX_BYTES:
                raise ValueError(name)
            return match.decode(path.read_bytes())
        return list(decoders.map(read, files[start:start + chunk_size]))

    decoders = ThreadPoolExecutor(6)
    prefetch = ThreadPoolExecutor(1)
    starts = [start for start in range(0, len(files), chunk_size)
              if not (shards / f"{start:08d}.npy").is_file()]
    pending = {start: prefetch.submit(load, start) for start in starts[:2]}
    started, computed = time.time(), 0
    for number, start in enumerate(starts):
        frames = pending.pop(start).result()
        if number + 2 < len(starts):
            pending[starts[number + 2]] = prefetch.submit(load, starts[number + 2])
        partial = shards / f"{start:08d}.tmp.npy"
        np.save(partial, embed(frames).astype(np.float16))
        partial.replace(shards / f"{start:08d}.npy")
        computed += len(frames)
        rate = computed / (time.time() - started)
        print(f"  {start + len(frames)}/{len(files)} frames, {rate:.1f}/s, "
              f"eta {(len(files) - start - len(frames)) / rate / 60:.0f} min", flush=True)

    full = np.concatenate([np.load(shards / f"{start:08d}.npy") for start in range(0, len(files), chunk_size)])
    mean = full.astype(np.float32).mean(axis=0)
    sample = full[np.random.default_rng(0).choice(len(full), min(len(full), 20000), replace=False)]
    _, _, components = np.linalg.svd(sample.astype(np.float32) - mean, full_matrices=False)
    basis = components[:options.dims].astype(np.float32)
    reduced = np.empty((len(full), options.dims), dtype=np.float16)
    for offset in range(0, len(full), 8192):
        block = (full[offset:offset + 8192].astype(np.float32) - mean) @ basis.T
        reduced[offset:offset + 8192] = block / np.linalg.norm(block, axis=1, keepdims=True)
    contents.update(megaloc_vectors=reduced, megaloc_basis=basis, megaloc_mean=mean)
    target = options.out or options.index
    with tempfile.NamedTemporaryFile(dir=target.parent, suffix=".npz", delete=False) as pending_file:
        temporary = Path(pending_file.name)
    try:
        np.savez_compressed(temporary, **contents)
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)
    print(f"Wrote {target} with MegaLoc vectors ({options.dims}-d).")


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    probe_parser = commands.add_parser("probe")
    probe_parser.add_argument("--center")
    probe_parser.add_argument("--roads", type=Path, help="lublin-road-map.json: probe along every road instead of a disc")
    probe_parser.add_argument("--radius", type=float, default=250)
    probe_parser.add_argument("--spacing", type=float, default=20)
    probe_parser.add_argument("--catalog", type=Path, default=CACHE / "google-panos.jsonl")
    probe_parser.set_defaults(run=probe)
    fetch_parser = commands.add_parser("fetch")
    fetch_parser.add_argument("--catalog", type=Path, required=True)
    fetch_parser.add_argument("--directory", type=Path)
    fetch_parser.add_argument("--headings", help="comma separated headings, default is the catalog's eight")
    fetch_parser.add_argument("--max-frames", type=int, help="stop after this many frames")
    fetch_parser.set_defaults(run=fetch)
    index_parser = commands.add_parser("index")
    index_parser.add_argument("--catalog", type=Path, required=True)
    index_parser.add_argument("--directory", type=Path)
    index_parser.add_argument("--slug", default="lublin-google")
    index_parser.add_argument("--label", default="Google Street View, Lublin")
    index_parser.add_argument("--out", type=Path)
    index_parser.set_defaults(run=index)
    augment_parser = commands.add_parser("augment")
    augment_parser.add_argument("--index", type=Path, required=True)
    augment_parser.add_argument("--dims", type=int, default=1024)
    augment_parser.add_argument("--out", type=Path)
    augment_parser.set_defaults(run=augment)
    options = parser.parse_args()
    if options.command == "probe" and not (options.center or options.roads):
        parser.error("probe needs --center or --roads")
    options.run(options)


if __name__ == "__main__":
    main()

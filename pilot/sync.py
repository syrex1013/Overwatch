"""Build an embedded photo gallery for one city.

Downloads geotagged photos from free sources, embeds them with the same
CosPlace ResNet18 model the Lublin pilot uses, and writes a gallery that
`match.py gallery` can search in about a second.

    python pilot/sync.py "Lublin" --radius 3000 --limit 240
    python pilot/sync.py --lat 45.755 --lon 4.835 --radius 1500 --sources panoramax
    python pilot/sync.py "Warsaw" --sources commons,mapillary

Free sources, no key required:
  commons    Wikimedia Commons geosearch, worldwide, landmark-ish photos
  panoramax  Panoramax street-level panoramas, strongest in France
  mapillary  Mapillary street-level photos, needs MAPILLARY_TOKEN in the env
  kartaview  KartaView (OpenStreetCam) street-level photos, no key
Google Street View frames come from pilot/streetview.py and join the gallery with --contributed.
"""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import sqlite3
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import match  # noqa: E402  (shares the CosPlace embedder, weights and cache paths)

USER_AGENT = "ImageOSINT/0.1 (local geolocation tool)"
CACHE = match.CACHE
GALLERIES = CACHE / "cities"
MAX_IMAGE_BYTES = 4 * 1024 * 1024
PHOTO_BATCH = 64
TIMEOUT = 20.0
IMAGE_HOSTS = (
    "wikimedia.org",
    "panoramax.cloud",
    "panoramax.xyz",
    "panoramax.fr",
    "panoramax.ign.fr",
    "panoramax.openstreetmap.fr",
    "panoramax.mapcomplete.org",
    "panoramax-storage-public-fast.s3.gra.perf.cloud.ovh.net",
    "fbcdn.net",
    "openstreetcam.org",
    "kartaview.org",
)
IMAGE_TYPES = ("image/jpeg", "image/png", "image/webp")


def fetch(url, limit=MAX_IMAGE_BYTES, expect_image=True, token=None):
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    if token:
        request.add_unredirected_header("Authorization", f"OAuth {token}")
    with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
        if expect_image:
            kind = (response.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            if kind and kind not in IMAGE_TYPES:
                raise ValueError(f"unexpected content type {kind}")
        return response.read(limit + 1)


def get_json(url, token=None):
    return json.loads(fetch(url, limit=8 * 1024 * 1024, expect_image=False, token=token))


def slugify(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-") or "city"


def geocode(name, boundary=False):
    query = urllib.parse.urlencode({"q": name, "format": "json", "limit": 1,
                                    "polygon_geojson": int(boundary)})
    results = get_json(f"https://nominatim.openstreetmap.org/search?{query}")
    if not results:
        raise SystemExit(f"Could not geocode {name!r}.")
    place = results[0]
    south, north, west, east = (float(value) for value in place["boundingbox"])
    return {
        "name": place.get("display_name") or name,
        "latitude": float(place["lat"]),
        "longitude": float(place["lon"]),
        "bbox": (west, south, east, north),
        "boundary": place.get("geojson"),
    }


def within(record, centre, radius):
    lat, lon = record["latitude"], record["longitude"]
    dlat = (lat - centre["latitude"]) * 111_320
    dlon = (lon - centre["longitude"]) * 111_320 * np.cos(np.radians(centre["latitude"]))
    return float(np.hypot(dlat, dlon)) <= radius


def tile_centres(centre, radius):
    """Nine overlapping sample points, so a gallery is not limited to one disc.

    Geocoded city centres often sit in a residential district, several kilometres from the
    landmark quarter; sampling a grid across the search area picks both up.
    """
    scale = np.cos(np.radians(centre["latitude"]))
    for dy in (-0.55, 0.0, 0.55):
        for dx in (-0.55, 0.0, 0.55):
            yield (centre["latitude"] + dy * radius / 111_320,
                   centre["longitude"] + dx * radius / (111_320 * max(scale, 1e-6)))


def commons_items(lat, lon, radius, limit):
    """Plain geosearch: pageid, title and coordinates, paginated with gsroffset.

    Asking for prop=imageinfo in the same generator request is much heavier and trips the
    search API's overload response, so coordinates and thumbnails come in two passes.
    """
    items, offset = [], 0
    while len(items) < limit:
        params = {
            "action": "query",
            "format": "json",
            "formatversion": "2",
            "list": "geosearch",
            "gscoord": f"{lat}|{lon}",
            "gsradius": str(min(max(int(radius), 10), 10_000)),
            "gsnamespace": "6",
            "gslimit": str(min(50, limit - len(items))),
        }
        if offset:
            params["gsroffset"] = str(offset)
        payload = None
        for attempt in range(5):
            try:
                payload = get_json("https://commons.wikimedia.org/w/api.php?"
                                   + urllib.parse.urlencode(params))
            except Exception as error:  # noqa: BLE001 - network hiccup, retry
                print(f"  commons: {error}", file=sys.stderr)
                payload = None
            if payload and not payload.get("error"):
                break
            if payload:
                print(f"  commons: {payload['error'].get('code')}", file=sys.stderr)
            payload = None
            # The search backend load-sheds in bursts; short retries just re-hit the shed.
            time.sleep(5.0 * (attempt + 1))
        if payload is None:
            break
        batch = payload.get("query", {}).get("geosearch", [])
        if not batch:
            break
        items.extend(batch)
        offset += len(batch)
        if len(batch) < 50:
            break
        time.sleep(1.0)
    return items[:limit]


# Satellite imagery, maps and diagrams are geotagged like real places but never match a
# ground-level photo, so they only pollute a gallery.
JUNK_TITLE = re.compile(
    r"\b(ISS\d+|Landsat|Sentinel|MODIS|SPOT\s?\d|aerial|satellite|orthophoto|map of|"
    r"diagram|coat of arms|logo|plan of)\b",
    re.IGNORECASE,
)


def usable_title(title):
    return not JUNK_TITLE.search(title or "")


def commons(centre, radius, limit):
    """Wikimedia Commons geotagged photos across the whole search area."""
    found, seen = [], set()
    if radius > 2_000:
        areas = [(lat, lon, radius * 0.6) for lat, lon in tile_centres(centre, radius)]
    else:
        # Small-radius geosearch is the first thing the backend sheds, so a single wider
        # query is asked instead; the distance filter below keeps only nearby photos.
        areas = [(centre["latitude"], centre["longitude"], max(radius, 2_000.0))]
    for lat, lon, span in areas:
        if len(found) >= limit:
            break
        for item in commons_items(lat, lon, span, 50):
            if item["pageid"] in seen:
                continue
            seen.add(item["pageid"])
            found.append(item)
        time.sleep(1.5)
    if not found:
        widen = max(radius, 4_000.0)
        print(f"  commons: geosearch was empty, retrying one {widen:.0f} m query", file=sys.stderr)
        for item in commons_items(centre["latitude"], centre["longitude"], widen, limit):
            if item["pageid"] not in seen:
                seen.add(item["pageid"])
                found.append(item)
    if not found:
        return []
    records, index = [], {}
    for chunk_start in range(0, len(found), 50):
        chunk = found[chunk_start:chunk_start + 50]
        params = {
            "action": "query",
            "format": "json",
            "formatversion": "2",
            "pageids": "|".join(str(item["pageid"]) for item in chunk),
            "prop": "imageinfo",
            "iiprop": "url|extmetadata",
            "iiurlwidth": "1024",
        }
        try:
            payload = get_json("https://commons.wikimedia.org/w/api.php?"
                               + urllib.parse.urlencode(params))
        except Exception as error:  # noqa: BLE001 - one bad batch must not stop the sync
            print(f"  commons: {error}", file=sys.stderr)
            continue
        for page in payload.get("query", {}).get("pages", []):
            index[page.get("pageid")] = (page.get("imageinfo") or [{}])[0]
        time.sleep(0.5)
    for item in found:
        info = index.get(item["pageid"]) or {}
        url = info.get("thumburl")
        if not url or not usable_title(item["title"]):
            continue
        if int(info.get("width") or 0) < 500 or int(info.get("height") or 0) < 350:
            continue
        meta = info.get("extmetadata") or {}
        record = {
            "source": "commons",
            "title": item["title"],
            "url": url,
            "latitude": float(item["lat"]),
            "longitude": float(item["lon"]),
            "license": (meta.get("LicenseShortName") or {}).get("value"),
        }
        if within(record, centre, radius):
            records.append(record)
    return records[:limit]


def panoramax(centre, radius, limit):
    """Panoramax street-level imagery. Coverage is largely French."""
    lat = np.radians(centre["latitude"])
    dlat = radius / 111_320
    dlon = radius / (111_320 * max(np.cos(lat), 1e-6))
    bbox = ",".join(f"{value:.6f}" for value in (
        centre["longitude"] - dlon, centre["latitude"] - dlat,
        centre["longitude"] + dlon, centre["latitude"] + dlat,
    ))
    query = urllib.parse.urlencode({"bbox": bbox, "limit": str(min(limit, 100))})
    try:
        payload = get_json(f"https://api.panoramax.xyz/api/search?{query}")
    except Exception as error:  # noqa: BLE001 - optional source
        print(f"  panoramax: {error}", file=sys.stderr)
        return []
    return [record for record in panoramax_records(payload) if within(record, centre, radius)]


def panoramax_records(payload):
    records = []
    for feature in payload.get("features", []):
        if feature.get("geometry", {}).get("type") != "Point":
            continue
        longitude, latitude = feature["geometry"]["coordinates"][:2]
        properties = feature.get("properties", {})
        assets = feature.get("assets", {})
        url = assets.get("sd", {}).get("href") or properties.get("geovisio:thumbnail")
        license_name = properties.get("license")
        if not url or license_name not in ("CC-BY-SA-4.0", "CC-BY-4.0", "CC0-1.0", "etalab-2.0"):
            continue
        url = urllib.parse.urljoin("https://api.panoramax.xyz/", url)
        image_id = str(feature.get("id", ""))
        if not re.fullmatch(r"[a-zA-Z0-9_-]+", image_id):
            continue
        records.append({
            "source": "panoramax",
            "title": image_id,
            "url": url,
            "source_url": f"https://explore.panoramax.fr/#pic={image_id}",
            "latitude": float(latitude),
            "longitude": float(longitude),
            "license": license_name,
            "license_url": {
                "CC-BY-SA-4.0": "https://creativecommons.org/licenses/by-sa/4.0/",
                "CC-BY-4.0": "https://creativecommons.org/licenses/by/4.0/",
                "CC0-1.0": "https://creativecommons.org/publicdomain/zero/1.0/",
                "etalab-2.0": "https://www.etalab.gouv.fr/licence-ouverte-open-licence/",
            }[license_name],
            "author": properties.get("exif", {}).get("Exif.Image.Artist") or properties.get("geovisio:producer") or "",
            "captured_at": properties.get("datetime"),
            "sequence": feature.get("collection"),
            "heading": properties.get("view:azimuth"),
            "panorama": properties.get("pers:interior_orientation", {}).get("camera_model") == "spherical",
        })
    return records


MAPILLARY_PAGE = 2000
MAPILLARY_FIELDS = ("id,thumb_1024_url,computed_geometry,geometry,captured_at,creator,sequence,"
                  "is_pano,computed_compass_angle,compass_angle")


def mapillary_images(bounds, limit, token):
    bbox = ",".join(f"{value:.9f}" for value in bounds)
    query = urllib.parse.urlencode({"fields": MAPILLARY_FIELDS, "bbox": bbox, "limit": limit})
    for attempt in range(3):
        try:
            return get_json(f"https://graph.mapillary.com/images?{query}", token)["data"]
        except (urllib.error.URLError, TimeoutError) as error:
            status = getattr(error, "code", None)
            if attempt == 2 or status not in (None, 429, 500, 502, 503, 504):
                raise
            retry_after = (getattr(error, "headers", None) or {}).get("Retry-After", "")
            time.sleep(int(retry_after) if retry_after.isdecimal() else 2 ** (attempt + 1))


def mapillary_records(images):
    records = []
    for image in images:
        image_id = str(image["id"])
        geometry = image.get("computed_geometry") or image.get("geometry") or {}
        coordinates = geometry.get("coordinates") or []
        if len(coordinates) < 2 or not re.fullmatch(r"[0-9]+", image_id):
            continue
        creator = image.get("creator") or {}
        records.append({
            "source": "mapillary",
            "title": image_id,
            "url": image.get("thumb_1024_url"),
            "latitude": float(coordinates[1]),
            "longitude": float(coordinates[0]),
            "license": "CC BY-SA 4.0",
            "author": creator.get("username") or "",
            "captured_at": image.get("captured_at"),
            "sequence": image.get("sequence"),
            "panorama": bool(image.get("is_pano")),
            "heading": image.get("computed_compass_angle", image.get("compass_angle")),
            "source_url": f"https://www.mapillary.com/app/?pKey={image_id}",
        })
    return records


def mapillary(centre, radius, limit):
    """Mapillary street-level photos; requires MAPILLARY_TOKEN."""
    token = os.environ.get("MAPILLARY_TOKEN", "").strip()
    if not token:
        print("  mapillary: skipped, MAPILLARY_TOKEN is not set", file=sys.stderr)
        return []
    dlat = radius / 111_320
    dlon = dlat / max(math.cos(math.radians(centre["latitude"])), 1e-6)
    lon, lat = centre["longitude"], centre["latitude"]
    try:
        images = mapillary_images((lon - dlon, lat - dlat, lon + dlon, lat + dlat),
                                 min(limit, 200), token)
    except urllib.error.URLError as error:
        print(f"  mapillary: {error}", file=sys.stderr)
        return []
    return [record for record in mapillary_records(images) if record["url"]]


def in_boundary(records, polygons):
    """Clip computed image points to the city's polygons, including any holes."""
    lon = np.array([record["longitude"] for record in records])
    lat = np.array([record["latitude"] for record in records])
    included = np.zeros(len(records), dtype=bool)
    for polygon in polygons:
        inside = np.zeros(len(records), dtype=bool)
        for ring in polygon:
            for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
                if y1 != y2:
                    inside ^= ((y1 > lat) != (y2 > lat)) & (
                        lon < x1 + (x2 - x1) * (lat - y1) / (y2 - y1)
                    )
        included |= inside
    return [record for record, keep in zip(records, included) if keep]


def mapillary_city(centre, workers):
    token = os.environ.get("MAPILLARY_TOKEN", "").strip()
    if not token:
        raise SystemExit("Set MAPILLARY_TOKEN to sync the city boundary.")
    boundary = centre["boundary"] or {}
    polygons = boundary.get("coordinates")
    if boundary.get("type") == "Polygon":
        polygons = [polygons]
    elif boundary.get("type") != "MultiPolygon":
        raise SystemExit("The place lookup did not return a municipal polygon.")
    west, south, east, north = centre["bbox"]
    x = np.linspace(west, east, max(2, math.ceil((east - west) / 0.015) + 1))
    y = np.linspace(south, north, max(2, math.ceil((north - south) / 0.015) + 1))
    tiles = [(a, b, c, d) for a, c in zip(x, x[1:]) for b, d in zip(y, y[1:])]

    def scan(bounds):
        page = mapillary_images(bounds, MAPILLARY_PAGE, token)
        if len(page) < MAPILLARY_PAGE:
            return mapillary_records(page)
        a, b, c, d = bounds
        if min(c - a, d - b) <= 0.000002:
            raise RuntimeError(f"Mapillary still caps results in {tuple(map(float, bounds))}")
        if (c - a) * math.cos(math.radians(b)) >= d - b:
            split = (a + c) / 2
            return scan((a, b, split, d)) + scan((split, b, c, d))
        split = (b + d) / 2
        return scan((a, b, c, split)) + scan((a, split, c, d))

    inventory = {}
    print(f"  mapillary: scanning {len(tiles)} tiles across the municipal boundary")
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for number, records in enumerate(pool.map(scan, tiles), 1):
            for record in in_boundary(records, polygons):
                inventory[record["title"]] = record
            if number % 20 == 0 or number == len(tiles):
                print(f"  mapillary: {number}/{len(tiles)} tiles, {len(inventory)} distinct photos")
    return sorted(inventory.values(), key=lambda record: record["title"])


def sample_mapillary(records, limit):
    if not limit or len(records) <= limit:
        return records
    cells = {}
    for record in records:
        key = (math.floor(record["latitude"] * 900), math.floor(record["longitude"] * 600))
        cells.setdefault(key, []).append(record)
    # Visit occupied cells in a stable, dispersed order, then take another pass if needed.
    cell_order = sorted(cells, key=lambda key: hashlib.sha256(str(key).encode()).digest())
    ordered = [cells[key] for key in cell_order]
    selected = []
    while len(selected) < limit:
        for cell in ordered:
            if cell:
                selected.append(cell.pop())
                if len(selected) == limit:
                    break
    return selected


def panoramax_city(centre):
    polygons = centre["boundary"]["coordinates"]
    if centre["boundary"]["type"] == "Polygon":
        polygons = [polygons]

    def scan(bounds):
        query = urllib.parse.urlencode({"bbox": ",".join(map(str, bounds)), "limit": 100})
        batch = get_json(f"https://api.panoramax.xyz/api/search?{query}")
        if len(batch.get("features", ())) < 100:
            return panoramax_records(batch)
        west, south, east, north = bounds
        if max(east - west, north - south) < 0.000002:
            raise RuntimeError(f"Panoramax result cap reached for {bounds}")
        if east - west > north - south:
            middle = (east + west) / 2
            return scan((west, south, middle, north)) + scan((middle, south, east, north))
        middle = (north + south) / 2
        return scan((west, south, east, middle)) + scan((west, middle, east, north))

    return in_boundary(scan(centre["bbox"]), polygons)


def contributed_records(manifest, centre):
    base = manifest.resolve().parent
    records = []
    with manifest.open() as stream:
        for line in stream:
            row = json.loads(line)
            local = (base / row["file"]).resolve()
            latitude, longitude = float(row["latitude"]), float(row["longitude"])
            if not local.is_relative_to(base) or not local.is_file():
                raise ValueError(f"Invalid contributed image path: {row['file']}")
            if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
                raise ValueError(f"Invalid coordinates in {row['file']}")
            if not row.get("license") or not row.get("author"):
                raise ValueError(f"Contributed image needs license and author: {row['file']}")
            if any(row.get(key) and urllib.parse.urlsplit(row[key]).scheme != "https"
                   for key in ("source_url", "license_url")):
                raise ValueError(f"Contributed attribution links must use HTTPS: {row['file']}")
            with local.open("rb") as image_file:
                image_id = hashlib.file_digest(image_file, "sha256").hexdigest()
            records.append({**row, "source": "contributed", "title": image_id,
                            "latitude": latitude, "longitude": longitude, "local": local, "url": None})
    boundary = centre["boundary"]
    polygons = [boundary["coordinates"]] if boundary["type"] == "Polygon" else boundary["coordinates"]
    return in_boundary(records, polygons)


KARTAVIEW = "https://api.kartaview.org/2.0/photo/"
KARTAVIEW_RADIUS = 500


def kartaview_records(items):
    records = []
    for item in items:
        url = item.get("fileurlLTh") or item.get("fileurlProc")
        try:
            latitude, longitude = float(item["lat"]), float(item["lng"])
        except (KeyError, TypeError, ValueError):
            continue
        if not url or not re.fullmatch(r"[0-9]+", str(item.get("id", ""))):
            continue
        records.append({
            "source": "kartaview",
            "title": str(item["id"]),
            "url": url,
            "latitude": latitude,
            "longitude": longitude,
            "license": "CC BY-SA 4.0",
            "author": "KartaView contributor",
            "captured_at": item.get("shotDate"),
            "sequence": str(item.get("sequenceId", "")),
            "heading": float(item["heading"]) if item.get("heading") not in (None, "") else None,
            "source_url": f"https://kartaview.org/details/{item.get('sequenceId')}/{item.get('sequenceIndex')}/track-info",
        })
    return records


def kartaview_disc(point):
    items = []
    for page in range(1, 41):
        query = urllib.parse.urlencode({"lat": f"{point[0]:.6f}", "lng": f"{point[1]:.6f}",
                                        "radius": KARTAVIEW_RADIUS, "itemsPerPage": 100, "page": page})
        result = {}
        for attempt in range(3):
            try:
                result = get_json(f"{KARTAVIEW}?{query}").get("result") or {}
                break
            except (urllib.error.URLError, TimeoutError):
                if attempt == 2:
                    return items
                time.sleep(2 ** (attempt + 1))
        items.extend(result.get("data") or [])
        if not result.get("hasMoreData"):
            break
    return items


def kartaview_scan(points, workers=4):
    found = {}
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for number, items in enumerate(pool.map(kartaview_disc, points), 1):
            for record in kartaview_records(items):
                found[record["title"]] = record
            if number % 50 == 0 or number == len(points):
                print(f"  kartaview: {number}/{len(points)} discs, {len(found)} photos")
    return list(found.values())


def kartaview(centre, radius, limit):
    """KartaView street-level photos, no key. The API caps each query at 500 m."""
    spacing = KARTAVIEW_RADIUS * 1.4
    steps = int(radius / spacing) + 1
    scale = max(math.cos(math.radians(centre["latitude"])), 1e-6)
    points = [(centre["latitude"] + row * spacing / 111_320,
               centre["longitude"] + column * spacing / (111_320 * scale))
              for row in range(-steps, steps + 1) for column in range(-steps, steps + 1)]
    records = [record for record in kartaview_scan(points) if within(record, centre, radius)]
    return sample_mapillary(records, limit)


def kartaview_city(centre):
    boundary = centre["boundary"]
    polygons = [boundary["coordinates"]] if boundary["type"] == "Polygon" else boundary["coordinates"]
    west, south, east, north = centre["bbox"]
    step = KARTAVIEW_RADIUS * 1.4 / 111_320
    scale = max(math.cos(math.radians((south + north) / 2)), 1e-6)
    points = [(lat, lon) for lat in np.arange(south, north + step, step)
              for lon in np.arange(west, east + step / scale, step / scale)]
    return in_boundary(kartaview_scan(points), polygons)


SOURCES = {"commons": commons, "panoramax": panoramax, "mapillary": mapillary, "kartaview": kartaview}


def allowed(url):
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != "https":
        return False
    host = parts.hostname or ""
    return any(host == name or host.endswith("." + name) for name in IMAGE_HOSTS)


def download(record, directory, index):
    local = record.get("local")
    extension = local.suffix.lower() if local else Path(urllib.parse.urlsplit(record["url"]).path).suffix.lower()
    if extension not in (".jpg", ".jpeg", ".png", ".webp"):
        extension = ".jpg"
    if record["source"] in ("mapillary", "panoramax", "kartaview", "contributed"):
        # The API's order can change between runs. Cache by image ID, not array position.
        name = f"{record['source']}-id-{record['title']}{extension}"
    else:
        name = f"{record['source']}-{index:04d}{extension}"
    path = directory / name
    if path.is_file() and path.stat().st_size:
        return path
    if not local and not allowed(record["url"]):
        raise ValueError("host is not on the download allowlist")
    url = record.get("url")
    for attempt in range(3):
        try:
            if local:
                with local.open("rb") as stream:
                    content = stream.read(MAX_IMAGE_BYTES + 1)
            else:
                content = fetch(url)
            break
        except Exception as error:  # noqa: BLE001 - 429/5xx from the image host
            status = getattr(error, "code", None)
            if attempt == 0 and status in (401, 403, 404) and record["source"] == "mapillary":
                token = os.environ.get("MAPILLARY_TOKEN", "").strip()
                fresh = get_json(f"https://graph.mapillary.com/{record['title']}?fields=thumb_1024_url", token)
                url = fresh.get("thumb_1024_url")
                if not url or not allowed(url):
                    raise ValueError("Mapillary has no allowed replacement thumbnail") from error
                continue
            if attempt == 2 or status not in (429, 500, 502, 503, 504):
                raise
            time.sleep(2.0 * (attempt + 1))
    if len(content) > MAX_IMAGE_BYTES:
        raise ValueError("image is larger than 4 MiB")
    with tempfile.NamedTemporaryFile(dir=directory, delete=False) as pending:
        temporary = Path(pending.name)
        try:
            pending.write(content)
            pending.close()
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)
    return path


def build(city, options):
    centre = ({"name": f"{options.lat:.4f},{options.lon:.4f}", "latitude": options.lat,
               "longitude": options.lon, "bbox": None}
              if options.lat is not None and options.lon is not None
              else geocode(city, options.city_boundary))
    print(f"Centre: {centre['name']} at {centre['latitude']:.5f}, {centre['longitude']:.5f}")

    wanted = [name.strip() for name in options.sources.split(",") if name.strip() in SOURCES]
    if not wanted:
        raise SystemExit(f"Pick at least one of: {', '.join(SOURCES)}")
    slug = slugify(options.slug or city or centre["name"])
    directory = GALLERIES / slug
    workers = max(1, min(options.workers, 4))
    records = []
    for name in wanted:
        if options.city_boundary and name == "mapillary":
            inventory = mapillary_city(centre, workers)
            if options.catalog:
                token = os.environ.get("MAPILLARY_TOKEN", "").strip()
                fresh = {row["title"]: row for row in inventory}
                with options.catalog.open() as stream:
                    old = {row["title"]: row for row in map(json.loads, stream)}
                for image_id in old.keys() - fresh.keys():
                    if not re.fullmatch(r"[0-9]+", image_id):
                        continue
                    try:
                        image = get_json(f"https://graph.mapillary.com/{image_id}?fields={MAPILLARY_FIELDS}", token)
                    except urllib.error.HTTPError as error:
                        if error.code not in (400, 404):
                            raise
                        fresh[image_id] = {**old[image_id], "url": None}
                    else:
                        for item in mapillary_records([image]):
                            fresh[image_id] = item
                inventory = sorted(fresh.values(), key=lambda row: row["title"])
            GALLERIES.mkdir(parents=True, exist_ok=True)
            catalog = GALLERIES / f"{slug}.mapillary.jsonl"
            with tempfile.NamedTemporaryFile(mode="w", dir=GALLERIES, delete=False, encoding="utf-8") as pending:
                temporary = Path(pending.name)
                try:
                    for record in inventory:
                        metadata = {key: value for key, value in record.items() if key != "url"}
                        pending.write(json.dumps(metadata) + "\n")
                    pending.close()
                    temporary.replace(catalog)
                finally:
                    temporary.unlink(missing_ok=True)
            print(f"Wrote {catalog} with {len(inventory)} Mapillary metadata records.")
            downloadable = [record for record in inventory if record["url"]]
            print(f"  mapillary: {len(inventory) - len(downloadable)} records have no thumbnail")
            found = sample_mapillary(downloadable, options.limit)
        elif options.city_boundary and name == "kartaview":
            found = sample_mapillary(kartaview_city(centre), options.limit)
        elif options.city_boundary and name == "panoramax":
            found = sample_mapillary(panoramax_city(centre), options.limit)
        else:
            found = SOURCES[name](centre, options.radius, options.limit)
        print(f"  {name}: {len(found)} geotagged photos")
        records.extend(found)
    if options.contributed:
        records.extend(contributed_records(options.contributed, centre))
    if options.city_boundary:
        west, south, east, north = centre["bbox"]
        options.radius = max(math.hypot((lat - centre["latitude"]) * 111_320,
                                       (lon - centre["longitude"]) * 111_320
                                       * math.cos(math.radians(centre["latitude"])))
                             for lon in (west, east) for lat in (south, north))
    if not records:
        raise SystemExit("No photos found. Widen --radius or pick another --sources value.")

    unique, seen_records = [], set()
    for record in records:
        key = (record["source"], record["title"], round(record["latitude"], 6),
               round(record["longitude"], 6))
        if key in seen_records:
            continue
        seen_records.add(key)
        unique.append(record)
    records = unique

    directory.mkdir(parents=True, exist_ok=True)

    def grab(item):
        number, record = item
        try:
            path = download(record, directory, number)
        except Exception as error:  # noqa: BLE001 - one bad photo must not stop the sync
            print(f"  skip {record['source']} #{number}: {error}", file=sys.stderr)
            return None
        return {**record, "file": path.name, "bytes": path.stat().st_size}

    saved = []
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for offset in range(0, len(records), 250):
            if options.city_boundary and shutil.disk_usage(GALLERIES).free < 8 * 1024 ** 3:
                raise SystemExit("Stopped before the next batch to preserve 8 GiB of free disk space.")
            batch = records[offset:offset + 250]
            saved.extend(item for item in pool.map(grab, enumerate(batch, start=offset)) if item)
            print(f"  downloaded {len(saved)}/{offset + len(batch)} photos ({len(records)} selected)")
    if not saved:
        raise SystemExit("Nothing downloaded.")

    print(f"Embedding {len(saved)} photos with CosPlace ResNet18...")
    match.fetch_weights()
    embed = match.batch_embedder()
    dino = match.batch_dino_embedder(download=True) if options.dino else None
    vectors, usable, skipped = [], [], 0
    perspectives, perspective_rows, perspective_yaws, primary_dino, extra_dino = [], [], [], [], []
    model_key = match.CHECKSUM + (match.DINO_REVISION if dino else "")

    def load(record):
        try:
            return match.decode((directory / record["file"]).read_bytes())
        except (OSError, ValueError):
            return None

    with sqlite3.connect(directory / ".descriptors.sqlite3") as cache:
        cache.execute("CREATE TABLE IF NOT EXISTS descriptors (id TEXT PRIMARY KEY, cos BLOB, dino BLOB)")
        # Decoding is the serial bottleneck, so read files on a thread pool and hand the
        # whole chunk to the batched embedder in one forward pass.
        with ThreadPoolExecutor(max_workers=max(2, options.workers * 2)) as readers:
            for offset in range(0, len(saved), PHOTO_BATCH):
                chunk = saved[offset:offset + PHOTO_BATCH]
                descriptors = []
                for record in chunk:
                    path = directory / record["file"]
                    stamp = path.stat()
                    panorama = bool(record.get("panorama"))
                    key = f"{path.name}:{stamp.st_size}:{stamp.st_mtime_ns}:{panorama}:{model_key}"
                    row = cache.execute("SELECT cos, dino FROM descriptors WHERE id = ?", (key,)).fetchone()
                    if row:
                        cos = np.frombuffer(row[0], dtype=np.float32).reshape(-1, 512)
                        alt = np.frombuffer(row[1], dtype=np.float32).reshape(-1, 384) if dino else None
                        descriptors.append((record, cos, alt, None))
                    else:
                        descriptors.append((record, None, None, key))
                pending = [(number, item) for number, item in enumerate(descriptors) if item[1] is None]
                frames = list(readers.map(load, [item[0] for _, item in pending])) if pending else []
                flat, slices = [], []
                for (number, item), frame in zip(pending, frames):
                    if frame is None:
                        skipped += 1
                        (directory / item[0]["file"]).unlink(missing_ok=True)
                        continue
                    views = ([match.perspective(frame, yaw) for yaw in (0, 90, 180, 270)]
                             if item[0].get("panorama") else [frame])
                    slices.append((number, len(flat), len(views)))
                    flat.extend(views)
                if flat:
                    cos_all = embed(flat)
                    alt_all = dino(flat) if dino else None
                    for number, start, count in slices:
                        cos = cos_all[start:start + count]
                        alt = alt_all[start:start + count] if dino else None
                        record, _, _, key = descriptors[number]
                        descriptors[number] = (record, cos, alt, key)
                        cache.execute("INSERT INTO descriptors VALUES (?, ?, ?)",
                                      (key, cos.tobytes(), alt.tobytes() if dino else None))
                cache.commit()
                for record, cos, alt, _ in descriptors:
                    if cos is None:
                        continue
                    panorama = bool(record.get("panorama"))
                    vectors.append(cos[0])
                    if dino:
                        primary_dino.append(alt[0])
                        extra_dino.extend(alt[1:])
                    if panorama:
                        perspectives.extend(cos[1:])
                        perspective_rows.extend([len(usable)] * 3)
                        perspective_yaws.extend((90, 180, 270))
                    usable.append(record)
                print(f"  embedded {len(usable)}/{len(saved)} photos")
    cache.close()
    if not usable:
        raise SystemExit("None of the downloaded files decoded.")
    if skipped:
        print(f"  skipped {skipped} undecodable files", file=sys.stderr)

    manifest = [{"file": record["file"], "source": record["source"], "title": record["title"],
                 "latitude": record["latitude"], "longitude": record["longitude"],
                 "license": record["license"], "author": record.get("author", "")} for record in usable]
    digest = hashlib.sha256(json.dumps(manifest, sort_keys=True).encode()).hexdigest()
    destination = GALLERIES / "staging" if options.staging else GALLERIES
    target = Path(options.out) if options.out else destination / f"{slug}.npz"
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, suffix=".npz", delete=False) as pending:
        temporary = Path(pending.name)
    extra = {}
    if dino:
        extra["dino_vectors"] = np.stack(primary_dino + extra_dino)
    if perspectives:
        extra.update(perspective_vectors=np.stack(perspectives), perspective_rows=np.array(perspective_rows),
                     perspective_yaws=np.array(perspective_yaws))
    try:
        np.savez_compressed(
            temporary,
            version=digest,
            city=slug,
            label=centre["name"],
            latitude=centre["latitude"],
            longitude=centre["longitude"],
            radius=float(options.radius),
            directory=str(directory),
            vectors=np.stack(vectors).astype(np.float32),
            coords=np.array([[record["longitude"], record["latitude"]] for record in usable], dtype=np.float64),
            files=np.array([record["file"] for record in usable]),
            titles=np.array([record["title"] for record in usable]),
            sources=np.array([record["source"] for record in usable]),
            licenses=np.array([record["license"] or "" for record in usable]),
            authors=np.array([record.get("author", "") for record in usable]),
            sequences=np.array([record.get("sequence") or "" for record in usable]),
            source_urls=np.array([record.get("source_url") or "" for record in usable]),
            license_urls=np.array([record.get("license_url") or "" for record in usable]),
            panoramas=np.array([bool(record.get("panorama")) for record in usable]),
            captured_at=np.array([str(record.get("captured_at") or "") for record in usable]),
            headings=np.array([record["heading"] if record.get("heading") is not None else np.nan
                               for record in usable], dtype=np.float32),
            **extra,
        )
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)
    size = target.stat().st_size / 1e6
    print(f"Wrote {target} ({size:.1f} MB) with {len(usable)} embedded photos.")
    if len(usable) != len(records):
        print(f"  unavailable: {len(records) - len(saved)} downloads, {skipped} undecodable files")
    print("Search it with: python pilot/match.py gallery   (see lib/gallery.mjs)")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("city", nargs="?", help="city or place name to geocode")
    parser.add_argument("--lat", type=float, help="centre latitude, skips geocoding")
    parser.add_argument("--lon", type=float, help="centre longitude, skips geocoding")
    parser.add_argument("--radius", type=float, default=3000, help="search radius in metres (default 3000)")
    parser.add_argument("--limit", type=int, default=200,
                        help="maximum gallery photos per source (default 200, 0 for all with --city-boundary)")
    parser.add_argument("--city-boundary", action="store_true",
                        help="inventory Mapillary, Panoramax and KartaView imagery across the entire geocoded city polygon")
    parser.add_argument("--sources", default="commons,panoramax,mapillary",
                        help="comma separated: commons,panoramax,mapillary,kartaview")
    parser.add_argument("--slug", help="gallery name, defaults to the city name")
    parser.add_argument("--out", help="output .npz path")
    parser.add_argument("--staging", action="store_true", help="save index outside automatic discovery")
    parser.add_argument("--dino", action="store_true", help="also build a pinned DINOv2 index")
    parser.add_argument("--contributed", type=Path, help="local JSONL manifest of extra images, such as the Street View frames from streetview.py")
    parser.add_argument("--catalog", type=Path, help="keep known IDs from an earlier Mapillary JSONL scan")
    parser.add_argument("--workers", type=int, default=4, help="parallel downloads, capped at 4 (default 4)")
    options = parser.parse_args()
    if options.city is None and (options.lat is None or options.lon is None):
        parser.error("give a city name, or both --lat and --lon")
    selected_sources = {name.strip() for name in options.sources.split(",")}
    if options.city_boundary and (not options.city or options.lat is not None or options.lon is not None
                                  or selected_sources - {"mapillary", "panoramax", "kartaview"}):
        parser.error("--city-boundary requires a city name and --sources mapillary, panoramax and/or kartaview")
    if options.contributed and not options.city_boundary:
        parser.error("--contributed requires --city-boundary")
    if options.catalog and (not options.city_boundary or "mapillary" not in selected_sources):
        parser.error("--catalog requires --city-boundary and the Mapillary source")
    if options.limit < 0 or (options.limit == 0 and not options.city_boundary):
        parser.error("--limit must be positive (or 0 with --city-boundary)")
    build(options.city, options)


if __name__ == "__main__":
    main()

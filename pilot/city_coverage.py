"""Measure reference-camera proximity along public Lublin streets and paths."""

import argparse
import json
import math
from pathlib import Path
import tempfile
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import numpy as np
import cv2

if __package__:
    from .sync import USER_AGENT, geocode, in_boundary
else:
    from sync import USER_AGENT, geocode, in_boundary


HIGHWAYS = ("primary|secondary|tertiary|unclassified|residential|living_street|service|"
            "pedestrian|footway|path|cycleway|track|steps")


def load_ways():
    query = ('[out:json][timeout:35];rel(2206549);map_to_area->.lublin;'
             f'way(area.lublin)["highway"~"^({HIGHWAYS})$"]["access"!~"^(private|no)$"];out geom;')
    url = "https://overpass-api.de/api/interpreter?" + urlencode({"data": query})
    request = Request(url, headers={"User-Agent": USER_AGENT})
    with urlopen(request, timeout=45) as response:
        payload = json.load(response)
    if "remark" in payload:
        raise RuntimeError(f"Overpass returned incomplete data: {payload['remark']}")
    return payload


def pieces(ways, x_scale, y_scale):
    for way in ways:
        tags = way.get("tags", {})
        for start, end in zip(way["geometry"], way["geometry"][1:]):
            length = math.hypot((end["lon"] - start["lon"]) * x_scale,
                                (end["lat"] - start["lat"]) * y_scale)
            count = max(1, math.ceil(length / 25))
            for step in range(count):
                points = [[start[axis] + (end[axis] - start[axis]) * fraction / count
                           for axis in ("lon", "lat")] for fraction in (step, step + 1)]
                yield {"longitude": (points[0][0] + points[1][0]) / 2,
                       "latitude": (points[0][1] + points[1][1]) / 2,
                       "points": points, "length": length / count, "id": way["id"],
                       "highway": tags.get("highway"), "name": tags.get("name")}


def coverage(ways, photos, boundary, centre):
    x_scale = 111320 * math.cos(math.radians(centre["latitude"]))
    y_scale = 111320
    polygons = [boundary["coordinates"]] if boundary["type"] == "Polygon" else boundary["coordinates"]
    cells = {}
    for longitude, latitude in photos:
        x, y = longitude * x_scale, latitude * y_scale
        cells.setdefault((math.floor(x / 50), math.floor(y / 50)), []).append((x, y))
    for point in in_boundary(list(pieces(ways, x_scale, y_scale)), polygons):
        x, y = point["longitude"] * x_scale, point["latitude"] * y_scale
        col, row = math.floor(x / 50), math.floor(y / 50)
        neighbors = (camera for dx in (-1, 0, 1) for dy in (-1, 0, 1)
                     for camera in cells.get((col + dx, row + dy), ()))
        nearest = min((math.hypot(u - x, v - y) for u, v in neighbors), default=math.inf)
        yield {
            "type": "Feature",
            "geometry": {"type": "LineString", "coordinates": point["points"]},
            "properties": {"osm_way": point["id"], "name": point["name"], "highway": point["highway"],
                           "length_m": round(point["length"], 2), "within_50m": nearest <= 50,
                           "nearest_camera_m": round(nearest, 1) if nearest <= 50 else None},
        }


def write_road_map(coverage_report, target):
    """Export a compact offline basemap alongside the full coverage report."""
    routes = []
    previous_id = None
    for feature in coverage_report["features"]:
        properties = feature["properties"]
        start, stop = feature["geometry"]["coordinates"]
        way = properties["osm_way"]
        if way == previous_id and routes[-1][2][-1] == start:
            routes[-1][2].append(stop)
        else:
            routes.append((properties["highway"], properties["name"], [start, stop]))
        previous_id = way
    roads = []
    for highway, name, coordinates in routes:
        # A three-metre simplification preserves road shape at workspace map scales.
        origin = np.array(coordinates[0])
        scale = np.array([70_000, 111_320])
        points = ((np.asarray(coordinates) - origin) * scale).astype(np.float32)
        simplified = cv2.approxPolyDP(points, 3, False).reshape(-1, 2) / scale + origin
        roads.append([highway, name, simplified.round(5).tolist()])
    data = {"attribution": coverage_report["attribution"], "license": coverage_report["license"], "roads": roads}
    with tempfile.NamedTemporaryFile(mode="w", dir=target.parent, delete=False, encoding="utf-8") as pending:
        temporary = Path(pending.name)
        try:
            json.dump(data, pending, ensure_ascii=False, separators=(",", ":"))
            pending.close()
            temporary.replace(target)
        finally:
            temporary.unlink(missing_ok=True)
def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--index", type=Path, action="append", required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--osm-json", type=Path, help="Reuse a saved Overpass response")
    parser.add_argument("--boundary", type=Path, help="Use a local Lublin polygon instead of geocoding")
    options = parser.parse_args()
    centre = {"latitude": 51.25, "boundary": json.loads(options.boundary.read_text())} if options.boundary else geocode(
        "Lublin, Poland", boundary=True)
    payload = json.loads(options.osm_json.read_text()) if options.osm_json else load_ways()
    ways = [way for way in payload["elements"] if way.get("type") == "way" and way.get("geometry")]
    if not ways:
        raise SystemExit("OpenStreetMap returned no public Lublin routes.")
    photos = []
    for index in options.index:
        with np.load(index, allow_pickle=False) as data:
            photos.extend(data["coords"])
    segments = list(coverage(ways, photos, centre["boundary"], centre))
    if not segments:
        raise SystemExit("No routes fell within the supplied boundary.")
    gaps = sum(not it["properties"]["within_50m"] for it in segments)
    total_m = round(sum(it["properties"]["length_m"] for it in segments))
    gap_m = round(sum(it["properties"]["length_m"] for it in segments if not it["properties"]["within_50m"]))
    report = {"type": "FeatureCollection", "attribution": "© OpenStreetMap contributors",
              "license": "https://www.openstreetmap.org/copyright",
              "coverage": {"segments": len(segments), "camera_proximity_gaps": gaps,
                           "total_m": total_m, "without_camera_m": gap_m},
              "features": segments}
    options.out.write_text(json.dumps(report, ensure_ascii=False))
    write_road_map(report, options.out.with_name("lublin-road-map.json"))
    print(f"{gaps}/{len(segments)} segments have no indexed camera within 50 m.")


if __name__ == "__main__":
    main()

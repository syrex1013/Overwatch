"""Print indexing metadata for gallery .npz files as JSON (for the coverage tab)."""

import argparse
import json
from collections import Counter
from pathlib import Path

import numpy as np


def scalar(value):
    item = value.item() if hasattr(value, "item") else value
    return item.decode("utf-8", "replace") if isinstance(item, bytes) else item


def describe(path):
    with np.load(path, allow_pickle=False) as data:
        indexed = {"indexed": int(data["vectors"].shape[0]) if "vectors" in data else None}
        if "dino_vectors" in data:
            indexed["dinoVectors"] = int(data["dino_vectors"].shape[0])
        if "coords" in data and data["coords"].size:
            coords = data["coords"]
            # Gallery coords are stored as [longitude, latitude] pairs.
            indexed["bbox"] = {
                "west": round(float(coords[:, 0].min()), 5),
                "south": round(float(coords[:, 1].min()), 5),
                "east": round(float(coords[:, 0].max()), 5),
                "north": round(float(coords[:, 1].max()), 5),
            }
        for key in ("sources", "licenses"):
            if key in data:
                indexed[key] = dict(Counter(str(value) for value in data[key]))
        for key, name in (("city", "city"), ("label", "label"), ("directory", "directory"),
                          ("latitude", "latitude"), ("longitude", "longitude"), ("radius", "radiusM")):
            if key in data:
                value = scalar(data[key])
                indexed[name] = round(float(value), 5) if isinstance(value, float) else value
        return indexed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("indexes", nargs="+", type=Path)
    options = parser.parse_args()
    report = {}
    for path in options.indexes:
        try:
            report[str(path)] = describe(path)
        except Exception as error:  # one unreadable index must not hide the rest
            report[str(path)] = {"error": str(error)}
    print(json.dumps(report))


if __name__ == "__main__":
    main()

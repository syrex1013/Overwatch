import os
import unittest
from unittest.mock import patch

import numpy as np

from pilot import sync
from pilot.city_coverage import coverage


class MapillarySyncTest(unittest.TestCase):
    def test_saturated_tiles_split_and_duplicate_ids_and_holes_are_excluded(self):
        bounds = (0.0, 0.0, 0.012, 0.012)
        outline = [(0, 0), (0.012, 0), (0.012, 0.012), (0, 0.012), (0, 0)]
        hole = [(0.007, 0.007), (0.009, 0.007), (0.009, 0.009), (0.007, 0.009), (0.007, 0.007)]
        centre = {"bbox": bounds, "boundary": {"type": "Polygon", "coordinates": [outline, hole]}}
        edge = {"id": "1", "geometry": {"coordinates": [0.006, 0.002]}}
        inside_hole = {"id": "2", "computed_geometry": {"coordinates": [0.008, 0.008]}}
        other = {"id": "3", "computed_geometry": {"coordinates": [0.010, 0.003]}}
        pages = [[edge, inside_hole, other], [edge], [edge, other]]
        with patch.dict(os.environ, {"MAPILLARY_TOKEN": "fixture"}), \
                patch.object(sync, "MAPILLARY_PAGE", 3), \
                patch.object(sync, "mapillary_images", side_effect=pages) as fetch:
            found = sync.mapillary_city(centre, workers=1)
        self.assertEqual(fetch.call_count, 3)
        self.assertEqual([record["title"] for record in found], ["1", "3"])

    def test_sampling_visits_distinct_cells_before_reusing_one(self):
        records = [
            {"latitude": 51.24, "longitude": 22.56},
            {"latitude": 51.24, "longitude": 22.56},
            {"latitude": 51.28, "longitude": 22.60},
        ]
        picked = sync.sample_mapillary(records, 2)
        self.assertEqual(len({record["latitude"] for record in picked}), 2)
        self.assertEqual(sync.sample_mapillary(records, 0), records)

    def test_perspective_view_uses_camera_heading(self):
        frame = np.zeros((128, 256, 3), dtype=np.uint8)
        frame[:, 112:144, 0] = 255
        self.assertEqual(sync.match.perspective(frame, 0)[256, 256, 0], 255)
        self.assertEqual(sync.match.perspective(frame, 180)[256, 256, 0], 0)

    def test_camera_proximity_marks_covered_and_uncovered_way_sections(self):
        boundary = {"type": "Polygon", "coordinates": [[(-1, -1), (1, -1), (1, 1), (-1, 1), (-1, -1)]]}
        ways = [{"id": 1, "geometry": [{"lat": 0.0, "lon": 0.0}, {"lat": 0.0, "lon": 0.002}]}]
        report = list(coverage(ways, [(0.0, 0.0)], boundary, {"latitude": 0.0}))
        self.assertTrue(report[0]["properties"]["within_50m"])
        self.assertFalse(report[-1]["properties"]["within_50m"])

import json
import tempfile
import unittest
import urllib.error
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import parse_qs, urlparse

import numpy as np
from PIL import Image

from pilot import google_fetch

BLACK = b"black-placeholder-tile"


def fake_fetch(max_zoom=None, failing=()):
    """Tile stand-in: solid color per tile, the black placeholder out of range."""
    calls = []

    def fetch(url, timeout=30):
        calls.append(url)
        query = {key: values[0] for key, values in parse_qs(urlparse(url).query).items()}
        pano, x, y, zoom = query["panoid"], int(query["x"]), int(query["y"]), int(query["zoom"])
        columns, rows = google_fetch.tile_grid(zoom)
        if pano in failing:
            raise urllib.error.URLError("boom")
        if pano == "none" or pano.startswith("missing") or x >= columns or y >= rows:
            return BLACK
        if max_zoom is not None and zoom > max_zoom:
            return BLACK
        image = Image.new("RGB", (512, 512), ((x * 37) % 256, (y * 91) % 256, (zoom * 53) % 256))
        buffer = BytesIO()
        image.save(buffer, format="JPEG")
        return buffer.getvalue()

    fetch.calls = calls
    return fetch


def options(**overrides):
    values = {"size": (32, 32), "zoom": 2, "fov": 90, "pitch": 0, "yaw_offset": 0, "force": False, "workers": 1}
    return SimpleNamespace(**{**values, **overrides})


class ParseMapsUrlTest(unittest.TestCase):
    def test_api_url_with_pano_and_viewpoint(self):
        parsed = google_fetch.parse_maps_url(
            "https://www.google.com/maps/@?api=1&map_action=pano&pano=ABC123_-&viewpoint=51.25,22.58")
        self.assertEqual(parsed, {"pano": "ABC123_-", "latitude": 51.25, "longitude": 22.58})

    def test_api_url_with_pano_only(self):
        parsed = google_fetch.parse_maps_url("https://www.google.com/maps/@?api=1&map_action=pano&pano=ABC123")
        self.assertEqual(parsed["pano"], "ABC123")
        self.assertIsNone(parsed["latitude"])

    def test_place_url_with_data_pano_and_at_coords(self):
        url = "https://www.google.com/maps/place/X/@51.25,22.58,3a,75y,90h/data=!3m8!1e1!3m6!1sPANOID123456"
        parsed = google_fetch.parse_maps_url(url)
        self.assertEqual(parsed, {"pano": "PANOID123456", "latitude": 51.25, "longitude": 22.58})

    def test_url_without_pano_is_rejected(self):
        with self.assertRaises(ValueError):
            google_fetch.parse_maps_url("https://www.google.com/maps/@51.25,22.58")


class RecordJobsTest(unittest.TestCase):
    def test_probe_record(self):
        record = {"pano": "P1", "latitude": 51.25, "longitude": 22.58, "date": "2024-01", "headings": [0, 90]}
        jobs = google_fetch.record_jobs(record)
        self.assertEqual([job["heading"] for job in jobs], [0, 90])
        self.assertEqual(jobs[0]["captured_at"], "2024-01")

    def test_frames_record_uses_source_url_and_single_heading(self):
        record = {"file": "google-P1-045.jpg", "heading": 45, "latitude": 51.25, "longitude": 22.58,
                  "captured_at": "2020-12",
                  "source_url": "https://www.google.com/maps/@?api=1&map_action=pano&pano=P1"}
        jobs = google_fetch.record_jobs(record)
        self.assertEqual(len(jobs), 1)
        self.assertEqual((jobs[0]["pano"], jobs[0]["heading"], jobs[0]["captured_at"]), ("P1", 45, "2020-12"))

    def test_heading_override_wins(self):
        jobs = google_fetch.record_jobs({"pano": "P1", "headings": [0]}, override=[10, 20])
        self.assertEqual([job["heading"] for job in jobs], [10, 20])


class CaosDecodeTest(unittest.TestCase):
    def test_decodes_plain_and_dotted_ids(self):
        self.assertEqual(google_fetch.decode_caos_id("CAoSF0NJSE0wb2dLRUlDQWdJRHF2ZHpnaGdF"),
                         "CIHM0ogKEICAgIDqvdzghgE")
        self.assertEqual(google_fetch.decode_caos_id("CAoSFkNJSE0wb2dLRUlDQWdJRHFpNmEyTHc."),
                         "CIHM0ogKEICAgIDqi6a2Lw")

    def test_non_caos_and_garbage(self):
        self.assertIsNone(google_fetch.decode_caos_id("mSRJhxjoG4MtJR-vUICbng"))
        self.assertIsNone(google_fetch.decode_caos_id("CAoSnot-valid!!!"))
        self.assertIsNone(google_fetch.photosphere_id("mSRJhxjoG4MtJR-vUICbng"))
        self.assertEqual(google_fetch.photosphere_id("CIHM0ogKEICAgIDqvdzghgE"), "CIHM0ogKEICAgIDqvdzghgE")

    def test_photosphere_fetch_uses_decoded_id_on_lh3(self):
        seen = []

        def fetch(url, timeout=30):
            seen.append(url)
            image = Image.new("RGB", (256, 128), (10, 20, 30))
            buffer = BytesIO()
            image.save(buffer, format="JPEG")
            return buffer.getvalue()

        client = google_fetch.TileClient(fetch=fetch)
        pano = client.equirect("CAoSF0NJSE0wb2dLRUlDQWdJRHF2ZHpnaGdF", 2)
        self.assertEqual(pano.size, (256, 128))
        self.assertEqual(seen, ["https://lh3.ggpht.com/jsapi2/a/b/c/w2048-h1024/CIHM0ogKEICAgIDqvdzghgE"])


class TilesTest(unittest.TestCase):
    def test_tile_grid_pyramid(self):
        self.assertEqual(google_fetch.tile_grid(0), (1, 1))
        self.assertEqual(google_fetch.tile_grid(3), (8, 4))
        self.assertEqual(google_fetch.tile_grid(5), (32, 16))

    def test_stitch_places_tiles(self):
        client = google_fetch.TileClient(fetch=fake_fetch())
        pano = client.stitch("P1", 2)
        self.assertEqual(pano.size, (2048, 1024))
        # tile (3, 1) is solid (111, 91, 106); sample its center (JPEG tolerance)
        pixel = pano.getpixel((3 * 512 + 256, 512 + 256))
        for channel, expected in zip(pixel, (111, 91, 106)):
            self.assertAlmostEqual(channel, expected, delta=4)

    def test_stitch_parallel_tiles_matches_sequential(self):
        sequential = google_fetch.TileClient(fetch=fake_fetch()).stitch("P1", 2)
        parallel = google_fetch.TileClient(fetch=fake_fetch(), tile_workers=4).stitch("P1", 2)
        self.assertEqual(list(sequential.getdata()), list(parallel.getdata()))

    def test_resolve_zoom_falls_back_and_rejects_missing(self):
        client = google_fetch.TileClient(fetch=fake_fetch(max_zoom=2))
        self.assertEqual(client.resolve_zoom("P1", 5), 2)
        self.assertIsNone(client.resolve_zoom("missing1", 5))


class CropTest(unittest.TestCase):
    def sector_pano(self):
        # 360x180 equirect: four 90-degree longitude sectors centered on 0/90/180/270.
        image = np.zeros((180, 360, 3), dtype=np.uint8)
        colors = [(255, 0, 0), (0, 200, 0), (0, 0, 255), (255, 200, 0)]
        for index, color in enumerate(colors):
            start = int((index * 90 - 45 + 180))
            image[:, (start + np.arange(90)) % 360] = color
        image[0:5, :] = (255, 255, 255)
        return Image.fromarray(image)

    def center(self, heading, **kwargs):
        frame = google_fetch.crop_perspective(self.sector_pano(), heading, size=(15, 15), **kwargs)
        pixel = np.asarray(frame)[7, 7]
        return tuple(int(value) for value in pixel)

    def test_heading_centers(self):
        self.assertEqual(self.center(0), (255, 0, 0))
        self.assertEqual(self.center(90), (0, 200, 0))
        self.assertEqual(self.center(180), (0, 0, 255))
        self.assertEqual(self.center(270), (255, 200, 0))

    def test_yaw_offset_and_pitch(self):
        self.assertEqual(self.center(0, yaw_offset=90), (0, 200, 0))
        self.assertEqual(self.center(0, pitch=90), (255, 255, 255))


class DownloadGroupTest(unittest.TestCase):
    def jobs(self):
        return [{"pano": "P1", "heading": 0, "latitude": 51.25, "longitude": 22.58, "captured_at": "2024-01"},
                {"pano": "P1", "heading": 90, "latitude": 51.25, "longitude": 22.58, "captured_at": "2024-01"},
                {"pano": "P2", "heading": 0, "latitude": 51.26, "longitude": 22.59, "captured_at": ""}]

    def test_fetch_writes_frames_and_manifest_then_resumes(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory, manifest = Path(tmp) / "frames", Path(tmp) / "out-frames.jsonl"
            fetch = fake_fetch()
            client = google_fetch.TileClient(fetch=fetch)
            saved, failed = google_fetch.download_group(self.jobs(), directory, manifest, options(), client)
            self.assertEqual((saved, failed), (3, 0))
            for name in ("google-P1-000.jpg", "google-P1-090.jpg", "google-P2-000.jpg"):
                frame = Image.open(directory / name)
                self.assertEqual(frame.size, (32, 32))
            rows = [json.loads(line) for line in manifest.read_text().splitlines()]
            self.assertEqual([row["file"] for row in rows],
                             ["google-P1-000.jpg", "google-P1-090.jpg", "google-P2-000.jpg"])
            self.assertEqual(rows[0]["source_url"],
                             "https://www.google.com/maps/@?api=1&map_action=pano&pano=P1")
            self.assertEqual(rows[0]["title"], "P1-0")
            self.assertEqual(rows[0]["sequence"], "P1")

            calls = len(fetch.calls)
            saved, failed = google_fetch.download_group(self.jobs(), directory, manifest, options(), client)
            self.assertEqual((saved, failed), (3, 0))
            self.assertEqual(len(fetch.calls), calls)

    def test_missing_pano_fails_without_crashing(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory, manifest = Path(tmp) / "frames", Path(tmp) / "out-frames.jsonl"
            client = google_fetch.TileClient(fetch=fake_fetch())
            jobs = [{"pano": "missing1", "heading": 0, "latitude": 1.0, "longitude": 2.0, "captured_at": ""}]
            saved, failed = google_fetch.download_group(jobs, directory, manifest, options(), client)
            self.assertEqual((saved, failed), (0, 1))
            self.assertEqual(manifest.read_text(), "")

    def test_caos_pano_downloads_via_photosphere_path(self):
        def fetch(url, timeout=30):
            if "lh3.ggpht.com" in url:
                image = Image.new("RGB", (256, 128), (200, 100, 50))
                buffer = BytesIO()
                image.save(buffer, format="JPEG")
                return buffer.getvalue()
            return fake_fetch()(url, timeout)

        with tempfile.TemporaryDirectory() as tmp:
            directory, manifest = Path(tmp) / "frames", Path(tmp) / "out-frames.jsonl"
            client = google_fetch.TileClient(fetch=fetch)
            jobs = [{"pano": "CAoSF0NJSE0wb2dLRUlDQWdJRHF2ZHpnaGdF", "heading": 0,
                     "latitude": 51.25, "longitude": 22.58, "captured_at": ""}]
            saved, failed = google_fetch.download_group(jobs, directory, manifest, options(), client)
            self.assertEqual((saved, failed), (1, 0))
            rows = [json.loads(line) for line in manifest.read_text().splitlines()]
            self.assertEqual(rows[0]["sequence"], "CAoSF0NJSE0wb2dLRUlDQWdJRHF2ZHpnaGdF")
            self.assertTrue((directory / "google-CAoSF0NJSE0wb2dLRUlDQWdJRHF2ZHpnaGdF-000.jpg").is_file())

    def test_transport_error_fails_the_pano_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory, manifest = Path(tmp) / "frames", Path(tmp) / "out-frames.jsonl"
            client = google_fetch.TileClient(fetch=fake_fetch(failing={"P1"}))
            saved, failed = google_fetch.download_group(self.jobs(), directory, manifest, options(), client)
            self.assertEqual((saved, failed), (1, 2))


if __name__ == "__main__":
    unittest.main()

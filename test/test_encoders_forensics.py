import json
import tempfile
import unittest
from pathlib import Path

import cv2
import numpy as np

from pilot import encoders, forensics
from pilot import match


def encode_jpeg(frame, quality=95):
    ok, buf = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), int(quality)])
    assert ok
    return buf.tobytes()


def encode_png(frame):
    ok, buf = cv2.imencode(".png", frame)
    assert ok
    return buf.tobytes()


class MockEmbedder:
    name = "mock"

    def embed_many(self, frames):
        rows = []
        for frame in frames:
            vec = np.arange(8, dtype=np.float32) + float(frame.mean() % 7)
            rows.append(vec / max(np.linalg.norm(vec), 1e-12))
        return np.asarray(rows, dtype=np.float32)


class FactoryTest(unittest.TestCase):
    def test_rejects_unknown_embedder(self):
        with self.assertRaises(ValueError):
            encoders.get_embedder("nope")


class EmbeddingCacheTest(unittest.TestCase):
    def test_roundtrip(self):
        with tempfile.TemporaryDirectory() as tmp:
            cache = encoders.EmbeddingCache(tmp)
            digest = encoders.EmbeddingCache.digest(b"abc")
            vector = np.linspace(-1, 1, 16, dtype=np.float32)
            vector = vector / np.linalg.norm(vector)
            self.assertIsNone(cache.get(digest, "mock"))
            cache.put(digest, "mock", vector)
            loaded = cache.get(digest, "mock")
            self.assertEqual(loaded.dtype, np.float32)
            np.testing.assert_allclose(loaded, vector, rtol=0, atol=0)


class EmbedPathsTest(unittest.TestCase):
    def test_cache_used_with_mock_embedder(self):
        original = encoders.get_embedder

        def fake_get(name, download=False, batch=48, where=None):
            self.assertEqual(name, "dino")
            return MockEmbedder()

        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "a.jpg"
            path.write_bytes(encode_jpeg(np.zeros((64, 64, 3), dtype=np.uint8) + 40))
            encoders.get_embedder = fake_get
            try:
                first = encoders.embed_paths([path], "dino", cache_dir=Path(tmp) / "cache")
                second = encoders.embed_paths([path], "dino", cache_dir=Path(tmp) / "cache")
            finally:
                encoders.get_embedder = original
            self.assertEqual(first[0]["dim"], 8)
            self.assertFalse(first[0]["cached"])
            self.assertTrue(second[0]["cached"])
            self.assertEqual(first[0]["sha256"], second[0]["sha256"])


@unittest.skipUnless(match.WEIGHTS.is_file(), "CosPlace weights not cached")
class CosPlaceCachedTest(unittest.TestCase):
    def test_embed_many_l2_unit(self):
        frame = np.zeros((96, 128, 3), dtype=np.uint8)
        frame[:, :] = (20, 80, 140)
        vectors = encoders.get_embedder("cosplace", download=False, batch=2).embed_many([frame, frame])
        self.assertEqual(vectors.shape, (2, 512))
        self.assertEqual(vectors.dtype, np.float32)
        norms = np.linalg.norm(vectors, axis=1)
        np.testing.assert_allclose(norms, np.ones(2), rtol=0, atol=1e-5)


class ForensicsTest(unittest.TestCase):
    def setUp(self):
        rng = np.random.default_rng(0)
        clean = rng.integers(40, 200, size=(128, 160, 3), dtype=np.uint8)
        self.clean_jpeg = encode_jpeg(clean, quality=92)
        spliced = clean.copy()
        patch = rng.integers(0, 255, size=(40, 50, 3), dtype=np.uint8)
        spliced[30:70, 40:90] = patch
        # Re-encode the pasted region more aggressively to create a local mismatch.
        region = spliced[30:70, 40:90]
        ok, buf = cv2.imencode(".jpg", region, [int(cv2.IMWRITE_JPEG_QUALITY), 30])
        assert ok
        spliced[30:70, 40:90] = cv2.imdecode(buf, cv2.IMREAD_COLOR)
        self.spliced_jpeg = encode_jpeg(spliced, quality=92)
        self.png = encode_png(clean)

    def _assert_report(self, report):
        self.assertEqual(set(report), {"signals", "summary", "disclaimer"})
        self.assertIn("heuristic", report["disclaimer"].lower())
        names = [row["name"] for row in report["signals"]]
        self.assertEqual(names, [
            "ela_score", "double_jpeg", "resampling_fft", "metadata_consistency", "noise_inconsistency",
        ])
        for row in report["signals"]:
            self.assertEqual(set(row), {"name", "value", "detail"})
            if row["value"] is not None:
                self.assertTrue(np.isfinite(row["value"]))

    def test_clean_and_spliced_keys_ranges_finite(self):
        clean = forensics.analyze_image(self.clean_jpeg)
        spliced = forensics.analyze_image(self.spliced_jpeg)
        self._assert_report(clean)
        self._assert_report(spliced)
        for report in (clean, spliced):
            self.assertTrue(report["summary"]["jpeg"])
            for row in report["signals"]:
                if row["value"] is None:
                    continue
                self.assertGreaterEqual(row["value"], 0.0)

    def test_non_jpeg_nulls_jpeg_only_signals(self):
        report = forensics.analyze_image(self.png)
        self._assert_report(report)
        by_name = {row["name"]: row for row in report["signals"]}
        self.assertIsNone(by_name["ela_score"]["value"])
        self.assertIsNone(by_name["double_jpeg"]["value"])
        self.assertIsNone(by_name["metadata_consistency"]["value"])
        self.assertTrue(np.isfinite(by_name["resampling_fft"]["value"]))
        self.assertTrue(np.isfinite(by_name["noise_inconsistency"]["value"]))

    def test_injected_exif_dimension_mismatch(self):
        report = forensics.analyze_image(
            self.clean_jpeg,
            exif={"ImageWidth": 1, "ImageHeight": 1, "Orientation": 1},
        )
        meta = next(row for row in report["signals"] if row["name"] == "metadata_consistency")
        self.assertEqual(meta["value"], 0.0)
        self.assertIn("dimension_mismatch", meta["detail"]["issues"])


if __name__ == "__main__":
    unittest.main()

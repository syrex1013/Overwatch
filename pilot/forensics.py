"""Lightweight image forensics signals.

Each signal is a heuristic hint only. None of these is definitive alone.
"""

from __future__ import annotations

import argparse
import json
import struct
import sys

import cv2
import numpy as np

DISCLAIMER = (
    "These forensics signals are weak heuristics only; none is definitive alone "
    "and they must not be treated as proof of authenticity or manipulation."
)


def _signal(name, value, detail):
    return {"name": name, "value": None if value is None else float(value), "detail": detail}


def _is_jpeg(content):
    return len(content) >= 3 and content[:2] == b"\xff\xd8" and content[2] == 0xff


def decode_bgr(content):
    frame = cv2.imdecode(np.frombuffer(content, dtype=np.uint8), cv2.IMREAD_COLOR)
    if frame is None:
        raise ValueError("Could not decode image")
    return frame


def ela_score(frame, quality=90):
    """Mean absolute difference after recompressing at a fixed JPEG quality."""
    ok, encoded = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), int(quality)])
    if not ok:
        return _signal("ela_score", None, {"error": "recompress_failed", "quality": quality})
    recompressed = cv2.imdecode(encoded, cv2.IMREAD_COLOR)
    if recompressed is None:
        return _signal("ela_score", None, {"error": "decode_failed", "quality": quality})
    diff = np.abs(frame.astype(np.float32) - recompressed.astype(np.float32))
    mean = float(diff.mean())
    return _signal("ela_score", mean, {
        "quality": int(quality),
        "max": float(diff.max()),
        "note": "higher mean residual can indicate locally uneven prior compression",
    })


def _block_dct_ac(gray):
    """Collect AC coefficients from non-overlapping 8x8 DCT blocks (orthogonal DCT)."""
    height, width = gray.shape
    height -= height % 8
    width -= width % 8
    if height < 8 or width < 8:
        return np.array([], dtype=np.float64)
    crop = gray[:height, :width].astype(np.float64) - 128.0
    coeffs = []
    for y in range(0, height, 8):
        for x in range(0, width, 8):
            block = crop[y:y + 8, x:x + 8]
            transformed = cv2.dct(block)
            flat = transformed.reshape(-1)
            coeffs.append(flat[1:])  # drop DC
    return np.concatenate(coeffs) if coeffs else np.array([], dtype=np.float64)


def double_jpeg(frame):
    """DCT AC histogram periodicity score.

    Double JPEG quantization tends to create periodic gaps in AC coefficient
    histograms. Value is the strongest non-DC FFT peak ratio of the |AC|
    histogram (simple documented proxy, not a calibrated detector).
    """
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    ac = _block_dct_ac(gray)
    if ac.size < 256:
        return _signal("double_jpeg", None, {"error": "too_small"})
    magnitudes = np.abs(ac)
    hist, _ = np.histogram(magnitudes, bins=128, range=(0, max(64.0, float(np.percentile(magnitudes, 99)))))
    spectrum = np.abs(np.fft.rfft(hist.astype(np.float64)))
    if spectrum.size < 3 or spectrum[0] <= 0:
        return _signal("double_jpeg", None, {"error": "empty_spectrum"})
    peak = float(spectrum[1:].max())
    ratio = peak / float(spectrum[0])
    peak_bin = int(np.argmax(spectrum[1:]) + 1)
    return _signal("double_jpeg", ratio, {
        "peak_bin": peak_bin,
        "dc": float(spectrum[0]),
        "note": "histogram FFT peak/DC ratio; periodicity can follow requantization",
    })


def resampling_fft(frame):
    """Peak ratio in the 2D FFT of a high-pass residual (resampling proxy)."""
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY).astype(np.float64)
    if min(gray.shape) < 32:
        return _signal("resampling_fft", None, {"error": "too_small"})
    residual = gray - cv2.GaussianBlur(gray, (0, 0), 1.0)
    spectrum = np.fft.fftshift(np.abs(np.fft.fft2(residual)))
    cy, cx = (spectrum.shape[0] // 2, spectrum.shape[1] // 2)
    spectrum[cy - 1:cy + 2, cx - 1:cx + 2] = 0  # suppress DC neighbourhood
    if spectrum.size < 2:
        return _signal("resampling_fft", None, {"error": "empty"})
    iy, ix = np.unravel_index(int(np.argmax(spectrum)), spectrum.shape)
    peak = float(spectrum[iy, ix])
    masked = spectrum.copy()
    masked[max(0, iy - 2):iy + 3, max(0, ix - 2):ix + 3] = 0
    # Real images yield Hermitian pairs; ignore the conjugate twin.
    my, mx = spectrum.shape[0] - 1 - iy, spectrum.shape[1] - 1 - ix
    masked[max(0, my - 2):my + 3, max(0, mx - 2):mx + 3] = 0
    second = float(masked.max())
    ratio = second / peak if peak > 0 else 0.0
    return _signal("resampling_fft", ratio, {
        "peak": peak,
        "second": second,
        "note": "second/peak magnitude after DC + conjugate suppress; resampling can raise periodic peaks",
    })


def parse_jpeg_app1(content):
    """Minimal JPEG APP1 / Exif presence parse (no full TIFF IFD decode)."""
    if not _is_jpeg(content):
        return None
    i = 2
    end = len(content)
    while i + 4 <= end:
        if content[i] != 0xff:
            break
        marker = content[i + 1]
        if marker in (0xd8, 0xd9):
            i += 2
            continue
        if marker == 0xda:  # SOS
            break
        if marker == 0x00 or marker == 0xff:
            i += 1
            continue
        length = struct.unpack(">H", content[i + 2:i + 4])[0]
        if length < 2 or i + 2 + length > end:
            break
        payload = content[i + 4:i + 2 + length]
        if marker == 0xe1:
            has_exif = payload.startswith(b"Exif\x00\x00")
            return {
                "has_app1": True,
                "has_exif": has_exif,
                "app1_length": length,
                "payload_prefix": payload[:8].hex() if payload else "",
            }
        i += 2 + length
    return {"has_app1": False, "has_exif": False}


def metadata_consistency(content, exif=None, frame=None):
    """Cheap consistency checks over APP1 presence or an injected exif dict."""
    detail = {"source": "injected" if exif is not None else "app1"}
    if exif is not None:
        meta = dict(exif)
    else:
        if not _is_jpeg(content):
            return _signal("metadata_consistency", None, {"error": "not_jpeg"})
        parsed = parse_jpeg_app1(content)
        detail.update(parsed or {})
        if not parsed or not parsed.get("has_exif"):
            return _signal("metadata_consistency", None, {**detail, "note": "no Exif APP1"})
        meta = parsed

    score = 1.0
    issues = []
    width = height = None
    if frame is not None:
        height, width = frame.shape[:2]
    exif_w = meta.get("ImageWidth") or meta.get("PixelXDimension")
    exif_h = meta.get("ImageHeight") or meta.get("PixelYDimension")
    if width and height and exif_w and exif_h:
        if int(exif_w) != int(width) or int(exif_h) != int(height):
            score = 0.0
            issues.append("dimension_mismatch")
    if meta.get("GPSLatitude") is not None and meta.get("GPSLongitude") is None:
        score = min(score, 0.3)
        issues.append("partial_gps")
    if meta.get("Orientation") is not None:
        try:
            orientation = int(meta["Orientation"])
            if orientation < 1 or orientation > 8:
                score = 0.0
                issues.append("bad_orientation")
        except (TypeError, ValueError):
            score = 0.0
            issues.append("bad_orientation")
    if not issues and exif is None:
        # Presence-only parse: treat well-formed Exif marker as weakly consistent.
        score = 1.0
        issues.append("exif_present_unverified")
    detail["issues"] = issues
    return _signal("metadata_consistency", score, detail)


def noise_inconsistency(frame, block=32):
    """Spread of per-block residual variance (local noise mismatch proxy)."""
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY).astype(np.float64)
    residual = gray - cv2.GaussianBlur(gray, (0, 0), 1.2)
    height, width = residual.shape
    if height < block or width < block:
        return _signal("noise_inconsistency", None, {"error": "too_small", "block": block})
    variances = []
    for y in range(0, height - block + 1, block):
        for x in range(0, width - block + 1, block):
            patch = residual[y:y + block, x:x + block]
            variances.append(float(patch.var()))
    variances = np.asarray(variances, dtype=np.float64)
    mean = float(variances.mean()) if variances.size else 0.0
    spread = float(variances.std()) / mean if mean > 1e-12 else 0.0
    return _signal("noise_inconsistency", spread, {
        "block": int(block),
        "blocks": int(variances.size),
        "mean_var": mean,
        "note": "coefficient of variation of block residual variance",
    })


def analyze_image(content, exif=None):
    """Return forensics signals for image bytes.

    Non-JPEG inputs still get pixel-domain signals; JPEG-only fields may be null.
    """
    if not isinstance(content, (bytes, bytearray)):
        raise TypeError("content must be bytes")
    content = bytes(content)
    frame = decode_bgr(content)
    jpeg = _is_jpeg(content)

    signals = [
        ela_score(frame) if jpeg else _signal("ela_score", None, {"error": "not_jpeg"}),
        double_jpeg(frame) if jpeg else _signal("double_jpeg", None, {"error": "not_jpeg"}),
        resampling_fft(frame),
        metadata_consistency(content, exif=exif, frame=frame),
        noise_inconsistency(frame),
    ]
    present = [s for s in signals if s["value"] is not None]
    summary = {
        "jpeg": jpeg,
        "width": int(frame.shape[1]),
        "height": int(frame.shape[0]),
        "signal_count": len(signals),
        "measured_count": len(present),
    }
    return {"signals": signals, "summary": summary, "disclaimer": DISCLAIMER}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("image", nargs="?", help="Image path; omit to read bytes from stdin")
    parser.add_argument("--exif-json", type=str, default=None,
                        help="Optional injected exif dict as JSON object")
    options = parser.parse_args(argv)
    if options.image:
        content = open(options.image, "rb").read()
    else:
        content = sys.stdin.buffer.read()
    exif = json.loads(options.exif_json) if options.exif_json else None
    print(json.dumps(analyze_image(content, exif=exif)))


if __name__ == "__main__":
    main()

import argparse
from contextlib import redirect_stdout
import hashlib
import math
import json
import os
from pathlib import Path
import sys
import tempfile
import urllib.request

os.environ.setdefault("OPENCV_IO_MAX_IMAGE_PIXELS", "50000000")
import cv2
import numpy as np
import torch
from lightglue import ALIKED, LightGlue
from torch import nn
from torch.nn import functional as F
from torchvision.models import resnet18


ROOT = Path(__file__).resolve().parent
DATA = ROOT / "lublin"
CACHE = ROOT.parent / ".pilot-cache"
WEIGHTS = CACHE / "resnet18_512_cosplace.pth"
INDEX = CACHE / "lublin.npz"
CHECKSUM = "db09310a175e325fe25e7a460b41886ab9357b19c41d370a9ed3ed81bc9abf9f"
FEATURE_KEYS = ("keypoints", "descriptors", "image_size")
CHECKPOINTS = CACHE / "torch/checkpoints"
MODEL_FILES = (
    (WEIGHTS, "https://github.com/gmberton/CosPlace/releases/download/v1.0/ResNet18_512_cosplace.pth",
     CHECKSUM),
    (CHECKPOINTS / "aliked-n16.pth",
     "https://raw.githubusercontent.com/Shiaoming/ALIKED/683d7c65197395c0b3f01ebe76e1084a27e73a65/models/aliked-n16.pth",
     "5be8704840ed662d9d8c561bf7279c222092674e7eb05fd0feab94899e9d82f2"),
    (CHECKPOINTS / "aliked_lightglue_v0-1_arxiv.pth",
     "https://github.com/cvg/LightGlue/releases/download/v0.1_arxiv/aliked_lightglue.pth",
     "d975e965b105311a6143194852297dff4f02aea5cc2e10cecfed966ca0e22503"),
)
MAX_BYTES = 12 * 1024 * 1024
COLOR_MEAN = torch.tensor([0.485, 0.456, 0.406]).view(1, 3, 1, 1)
COLOR_STD = torch.tensor([0.229, 0.224, 0.225]).view(1, 3, 1, 1)
DINO_REVISION = "ed25f3a31f01632728cabb09d1542f84ab7b0056"
MEGALOC_REVISION = "5fe0dd697c4a70ba3e23607f6716ab3c606b16db"
MEGALOC_SIZE = 224
torch.set_num_threads(2)
cv2.setNumThreads(2)
torch.hub.set_dir(str(CACHE / "torch"))


def decode(content):
    frame = cv2.imdecode(np.frombuffer(content, dtype=np.uint8), cv2.IMREAD_COLOR)
    if frame is None:
        raise ValueError("Could not decode the input image.")
    return frame


def resize(frame, maximum):
    height, width = frame.shape[:2]
    scale = min(1.0, maximum / max(height, width))
    if scale == 1:
        return frame
    return cv2.resize(frame, (max(1, round(width * scale)), max(1, round(height * scale))),
                      interpolation=cv2.INTER_AREA)


def embedder():
    state = torch.load(WEIGHTS, map_location="cpu", weights_only=True)
    backbone = nn.Sequential(*list(resnet18(weights=None).children())[:-2]).eval()
    backbone.load_state_dict({key.removeprefix("backbone."): value
                              for key, value in state.items() if key.startswith("backbone.")})
    power = state["aggregation.1.p"]

    @torch.inference_mode()
    def embed(frame):
        rgb = cv2.cvtColor(resize(frame, 512), cv2.COLOR_BGR2RGB)
        tensor = torch.from_numpy(rgb).permute(2, 0, 1).unsqueeze(0).float() / 255.0
        features = F.normalize(backbone((tensor - COLOR_MEAN) / COLOR_STD), dim=1)
        pooled = features.clamp_min(1e-6).pow(power).mean(dim=(2, 3)).pow(1 / power)
        projected = F.linear(pooled, state["aggregation.3.weight"], state["aggregation.3.bias"])
        return F.normalize(projected, dim=1)[0].numpy()

    return embed


def embedding_device():
    """Apple GPU when available, which is ~8x faster for batched gallery embedding."""
    return torch.device("mps") if torch.backends.mps.is_available() else torch.device("cpu")


def _cosplace_tensors(frames):
    tensors = []
    for frame in frames:
        rgb = cv2.cvtColor(resize(frame, 512), cv2.COLOR_BGR2RGB)
        tensors.append(torch.from_numpy(rgb).permute(2, 0, 1).float() / 255.0)
    return tensors


def batch_embedder(where=None, batch=48):
    """CosPlace embedder that scores many frames per forward pass."""
    where = where or embedding_device()
    state = torch.load(WEIGHTS, map_location="cpu", weights_only=True)
    backbone = nn.Sequential(*list(resnet18(weights=None).children())[:-2]).eval()
    backbone.load_state_dict({key.removeprefix("backbone."): value
                              for key, value in state.items() if key.startswith("backbone.")})
    backbone.to(where)
    power = float(state["aggregation.1.p"])
    weight = state["aggregation.3.weight"].to(where)
    bias = state["aggregation.3.bias"].to(where)
    mean, std = COLOR_MEAN.to(where), COLOR_STD.to(where)

    @torch.inference_mode()
    def embed_many(frames):
        tensors = _cosplace_tensors(frames)
        vectors = np.zeros((len(tensors), 512), dtype=np.float32)
        buckets = {}
        for number, tensor in enumerate(tensors):
            buckets.setdefault(tuple(tensor.shape), []).append(number)
        for indices in buckets.values():
            for offset in range(0, len(indices), batch):
                selected = indices[offset:offset + batch]
                images = torch.stack([tensors[index] for index in selected]).to(where)
                features = F.normalize(backbone((images - mean) / std), dim=1)
                pooled = features.clamp_min(1e-6).pow(power).mean(dim=(2, 3)).pow(1 / power)
                scored = F.normalize(F.linear(pooled, weight, bias), dim=1).cpu().numpy()
                vectors[selected] = scored
        return vectors

    return embed_many


def batch_dino_embedder(download=False, where=None, batch=48):
    """DINOv2 (CLS token) embedder that scores many frames per forward pass."""
    from transformers import Dinov2Model

    where = where or embedding_device()
    model = Dinov2Model.from_pretrained(
        "facebook/dinov2-small", revision=DINO_REVISION, use_safetensors=True,
        local_files_only=not download, cache_dir=CACHE / "models",
    ).eval().to(where)
    mean, std = COLOR_MEAN.to(where), COLOR_STD.to(where)

    @torch.inference_mode()
    def embed_many(frames):
        tensors = [torch.from_numpy(
            cv2.cvtColor(cv2.resize(frame, (224, 224), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2RGB)
        ).permute(2, 0, 1).float() / 255.0 for frame in frames]
        vectors = []
        for offset in range(0, len(tensors), batch):
            images = torch.stack(tensors[offset:offset + batch]).to(where)
            features = model(pixel_values=(images - mean) / std).last_hidden_state[:, 0]
            vectors.append(F.normalize(features, dim=1).cpu().numpy())
        return np.concatenate(vectors).astype(np.float32)

    return embed_many


def dino_embedder(download=False):
    from transformers import Dinov2Model

    model = Dinov2Model.from_pretrained(
        "facebook/dinov2-small", revision=DINO_REVISION, use_safetensors=True,
        local_files_only=not download, cache_dir=CACHE / "models",
    ).eval()

    @torch.inference_mode()
    def embed(frame):
        rgb = cv2.cvtColor(cv2.resize(frame, (224, 224), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2RGB)
        tensor = torch.from_numpy(rgb).permute(2, 0, 1).unsqueeze(0).float() / 255.0
        features = model(pixel_values=(tensor - COLOR_MEAN) / COLOR_STD).last_hidden_state[:, 0]
        return F.normalize(features, dim=1)[0].numpy()

    return embed


def batch_megaloc_embedder(where=None, batch=64):
    """MegaLoc (DINOv2 + SALAD-style aggregation) descriptors, 8448-d; far stronger than CosPlace for viewpoint change."""
    where = where or embedding_device()
    model = torch.hub.load(f"gmberton/MegaLoc:{MEGALOC_REVISION}", "get_trained_model", trust_repo=True)
    model = model.eval().to(where)
    mean, std = COLOR_MEAN.to(where), COLOR_STD.to(where)

    @torch.inference_mode()
    def embed_many(frames):
        vectors = []
        for offset in range(0, len(frames), batch):
            rgb = np.stack([cv2.cvtColor(cv2.resize(frame, (MEGALOC_SIZE,) * 2, interpolation=cv2.INTER_AREA),
                                         cv2.COLOR_BGR2RGB) for frame in frames[offset:offset + batch]])
            images = torch.from_numpy(rgb).permute(0, 3, 1, 2).float().div(255).to(where)
            with torch.autocast(where.type, dtype=torch.float16, enabled=where.type == "mps"):
                features = model((images - mean) / std)
            vectors.append(F.normalize(features.float(), dim=1).cpu().numpy())
        return np.concatenate(vectors).astype(np.float32)

    return embed_many

SALAD_SIZE = 322


def _salad_import_stubs():
    # serizba/salad's hubconf imports pytorch_lightning and
    # pytorch_metric_learning only for training plumbing; stub both so the
    # inference model loads without those heavy dependencies.
    import types
    if "pytorch_lightning" not in sys.modules:
        class _LightningModule(nn.Module):
            def save_hyperparameters(self, *args, **kwargs):
                pass
        pl = types.ModuleType("pytorch_lightning")
        pl.LightningModule = _LightningModule
        sys.modules["pytorch_lightning"] = pl

    class _AnyModule(types.ModuleType):
        def __getattr__(self, name):
            if name[:1].islower():
                return _AnyModule(name)
            return type(name, (), {"__init__": lambda self, *a, **k: None})

    for name in ("pytorch_metric_learning", "pytorch_metric_learning.losses",
                 "pytorch_metric_learning.distances", "pytorch_metric_learning.miners",
                 "pytorch_metric_learning.reducers"):
        sys.modules.setdefault(name, _AnyModule(name))


def batch_salad_embedder(where=None, batch=32):
    """DINOv2 SALAD (GSV-Cities fine-tuned) descriptors, 8448-d.

    Measured on held-out Lublin night photos: SALAD ranks the true pano
    #1-#7 in a 23k-frame subset where MegaLoc ranks it #157-#1703, because
    SALAD training (GSV-Cities) includes day/night pairs. Used only for
    dark queries; daytime keeps the MegaLoc path.
    """
    _salad_import_stubs()
    where = where or embedding_device()
    model = torch.hub.load("serizba/salad", "dinov2_salad", pretrained=True, trust_repo=True)
    model = model.eval().to(where)
    mean, std = COLOR_MEAN.to(where), COLOR_STD.to(where)

    @torch.inference_mode()
    def embed_many(frames):
        vectors = []
        for offset in range(0, len(frames), batch):
            rgb = np.stack([cv2.cvtColor(cv2.resize(frame, (SALAD_SIZE,) * 2, interpolation=cv2.INTER_AREA),
                                         cv2.COLOR_BGR2RGB) for frame in frames[offset:offset + batch]])
            images = torch.from_numpy(rgb).permute(0, 3, 1, 2).float().div(255).to(where)
            with torch.autocast(where.type, dtype=torch.float16, enabled=where.type == "mps"):
                features = model((images - mean) / std)
            vectors.append(F.normalize(features.float(), dim=1).cpu().numpy())
        return np.concatenate(vectors).astype(np.float32)

    return embed_many


def perspective(frame, yaw):
    """Project a level, equirectangular panorama to a 90° perspective view."""
    height, width = frame.shape[:2]
    rays = np.linspace(-1, 1, 512, dtype=np.float32)
    x, y = np.meshgrid(rays, rays)
    lon = np.arctan(x) + np.radians(yaw)
    lat = np.arctan2(y, np.hypot(x, 1))
    map_x = ((lon / (2 * np.pi) + .5) * width % width).astype(np.float32)
    map_y = ((lat / np.pi + .5) * (height - 1)).astype(np.float32)
    return cv2.remap(frame, map_x, map_y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP)


def pitch_warp(frame, pitch_deg, yaw_deg=0.0, fov_deg=90.0):
    """Re-aim a level perspective frame at a virtual pitched/yawed camera (same FOV)."""
    height, width = frame.shape[:2]
    focal = width / 2 / math.tan(math.radians(fov_deg / 2))
    camera = np.array([[focal, 0, width / 2], [0, focal, height / 2], [0, 0, 1]], dtype=np.float64)
    cy, sy = math.cos(math.radians(yaw_deg)), math.sin(math.radians(yaw_deg))
    cp, sp = math.cos(math.radians(pitch_deg)), math.sin(math.radians(pitch_deg))
    rotate_yaw = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    rotate_pitch = np.array([[1, 0, 0], [0, cp, -sp], [0, sp, cp]])
    transform = camera @ rotate_pitch @ rotate_yaw @ np.linalg.inv(camera)
    return cv2.warpPerspective(frame, transform, (width, height),
                               flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


@torch.inference_mode()
def warped_counts(query, reference, matcher):
    """Raw match counts for one warped pair: (pairs, homography, fundamental, ratio, coverage)."""
    if query is None or reference is None:
        return None
    if min(query["keypoints"].shape[1], reference["keypoints"].shape[1]) < 16:
        return None
    pairs = matcher({"image0": query, "image1": reference})["matches"][0]
    if len(pairs) < 16:
        return None
    source = query["keypoints"][0, pairs[:, 0]].numpy().astype(np.float64)
    target = reference["keypoints"][0, pairs[:, 1]].numpy().astype(np.float64)
    _, mask = cv2.findHomography(source, target, cv2.RANSAC, 4.0)
    if mask is None:
        return None
    inliers = mask.ravel().astype(bool)
    count = int(inliers.sum())
    _, fmask = cv2.findFundamentalMat(source, target, cv2.FM_RANSAC, 1.0, 0.999)
    fundamental = int(fmask.sum()) if fmask is not None else 0
    coverage = []
    for coordinates, image_size in [(source, query["image_size"]), (target, reference["image_size"])]:
        image_area = float(np.asarray(image_size).prod())
        try:
            hull = cv2.convexHull(coordinates[inliers].astype(np.float32)) if inliers.sum() >= 3 else None
            coverage.append(cv2.contourArea(hull) / image_area if hull is not None else 0.0)
        except cv2.error:
            coverage.append(0.0)
    return {"pairs": int(len(pairs)), "inliers": count, "fundamental": fundamental,
            "ratio": round(count / len(inliers), 3), "coverage": round(min(coverage), 4)}


def local_models(keypoints=1536):
    if not all(path.is_file() for path, _, _ in MODEL_FILES):
        raise ValueError("The LightGlue weights are missing. Run npm run pilot:index.")
    with redirect_stdout(sys.stderr):
        return (ALIKED(max_num_keypoints=keypoints).eval(),
                LightGlue(features="aliked", flash=False).eval())


@torch.inference_mode()
def extract(frame, extractor):
    rgb = cv2.cvtColor(resize(frame, 760), cv2.COLOR_BGR2RGB)
    if min(rgb.shape[:2]) < 32:
        return None
    tensor = torch.from_numpy(rgb).permute(2, 0, 1).float() / 255.0
    return extractor.extract(tensor, resize=None)


@torch.inference_mode()
def verify(query, reference, matcher):
    if min(query["keypoints"].shape[1], reference["keypoints"].shape[1]) < 16:
        return None
    pairs = matcher({"image0": query, "image1": reference})["matches"][0]
    if len(pairs) < 16:
        return None

    source = query["keypoints"][0, pairs[:, 0]].numpy()
    target = reference["keypoints"][0, pairs[:, 1]].numpy()
    _, mask = cv2.findHomography(source, target, cv2.RANSAC, 4.0)
    if mask is None:
        return None
    inlier_mask = mask.ravel().astype(bool)
    count = int(inlier_mask.sum())
    ratio = count / len(inlier_mask)
    if count < 20 or ratio < 0.35:
        return None
    coverage = []
    for coordinates, image_size in [(source, query["image_size"]), (target, reference["image_size"])]:
        image_area = float(image_size.prod())
        coverage.append(cv2.contourArea(cv2.convexHull(coordinates[inlier_mask])) / image_area)
    if min(coverage) < 0.007:
        return None
    return {"inliers": count, "ratio": round(ratio, 3), "coverage": round(min(coverage), 4)}


def screenshot_views(frame):
    """Keep the original and provide overlapping crops that exclude viewer edges."""
    height, width = frame.shape[:2]
    if min(height, width) < 128:
        return [frame]
    top, bottom = round(height * .12), round(height * .85)
    return [
        frame,
        frame[top:bottom, round(width * .09):round(width * .91)],
        frame[top:bottom, round(width * .05):round(width * .72)],
        frame[top:bottom, round(width * .28):round(width * .95)],
    ]


def gallery_pool(candidates, limit):
    """Reserve verification slots for other places while retaining the strongest hits."""
    distinct, reserve, ids, cells = [], [], set(), set()
    for hit in candidates:
        key = (hit["source"], hit["title"])
        if key in ids:
            continue
        ids.add(key)
        cell = (int(hit["latitude"] * 2200), int(hit["longitude"] * 1400))
        if cell in cells:
            reserve.append(hit)
        else:
            distinct.append(hit)
            cells.add(cell)
    best = sorted(distinct + reserve, key=lambda hit: -hit["priority"])[:limit // 2]
    chosen = {(hit["source"], hit["title"]) for hit in best}
    return (best + [hit for hit in distinct + reserve if (hit["source"], hit["title"]) not in chosen])[:limit]


def spatial_pool(candidates, extra=12, depth=3000):
    """Add verification slots for places that several mid-ranked photos agree on."""
    window = [hit for hit in candidates[:depth]]
    cells = {}
    for hit in window:
        cell = (int(hit["latitude"] * 1000), int(hit["longitude"] * 660))
        bucket = cells.setdefault(cell, [])
        bucket.append(hit)
    ranked = sorted((bucket for bucket in cells.values() if len(bucket) >= 3),
                    key=lambda bucket: -sum(hit["priority"] for hit in bucket[:25]))
    chosen, taken = [], set()
    for bucket in ranked:
        for hit in bucket[:3]:
            key = (hit["source"], hit["title"])
            if key in taken or len(chosen) == extra:
                continue
            taken.add(key)
            chosen.append(hit)
        if len(chosen) == extra:
            break
    return chosen


def fetch_weights():
    CHECKPOINTS.mkdir(parents=True, exist_ok=True)
    for path, url, expected in MODEL_FILES:
        if path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == expected:
            continue
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
            temp = Path(stream.name)
        try:
            urllib.request.urlretrieve(url, temp)
            if hashlib.sha256(temp.read_bytes()).hexdigest() != expected:
                raise ValueError(f"{path.name} failed the SHA-256 check.")
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)


def reference_data():
    raw = (DATA / "references.json").read_bytes()
    manifest = json.loads(raw)
    checksum = hashlib.sha256(raw + CHECKSUM.encode() + b"/aliked-v1")
    for entry in manifest["images"]:
        checksum.update((DATA / "references" / entry["file"]).read_bytes())
    return manifest["images"], checksum.hexdigest()


def build_index():
    fetch_weights()
    pictures, version = reference_data()
    embed = embedder()
    extractor, _ = local_models()
    index = {"version": version}
    vectors = []
    for number, entry in enumerate(pictures):
        frame = decode((DATA / "references" / entry["file"]).read_bytes())
        vectors.append(embed(frame))
        features = extract(frame, extractor)
        index.update({f"{key}{number}": features[key].numpy() for key in FEATURE_KEYS})
    index["vectors"] = np.stack(vectors)
    with tempfile.NamedTemporaryFile(dir=CACHE, suffix=".npz", delete=False) as stream:
        temp = Path(stream.name)
    try:
        np.savez_compressed(temp, **index)
        temp.replace(INDEX)
    finally:
        temp.unlink(missing_ok=True)
    print(f"Indexed {len(pictures)} Lublin reference images.")


def search(frame, pictures, index, embed, extractor, matcher):
    similarities = index["vectors"] @ embed(frame)
    ranked = np.argsort(-similarities)[:8]
    distinct = list(dict.fromkeys(pictures[number]["site"] for number in ranked))
    query = extract(frame, extractor)
    if query is None:
        return {"retrieval": distinct, "verified": [], "match": None}
    by_site = {}
    for number in ranked:
        photo = pictures[number]
        reference = {key: torch.from_numpy(index[f"{key}{number}"]) for key in FEATURE_KEYS}
        geometry = verify(query, reference, matcher)
        if geometry:
            hit = {"file": photo["file"], "site": photo["site"], **geometry}
            previous = by_site.get(photo["site"])
            if previous is None or hit["inliers"] > previous["inliers"]:
                by_site[photo["site"]] = hit
    verified = sorted(by_site.values(), key=lambda hit: -hit["inliers"])
    # shortcut: abstain on conflicting landmarks, fit a calibrated threshold after collecting more queries.
    accepted = bool(verified and (len(verified) == 1 or verified[0]["inliers"] >= verified[1]["inliers"] * 1.35))
    return {"retrieval": distinct, "verified": verified, "match": verified[0] if accepted else None}


def verify_request():
    """Score one query image against arbitrary reference files supplied by the caller.

    Street-level verification downloads references at request time, so it cannot use the
    prebuilt index. Input is JSON on stdin: {"query": path, "references": [{"id": ..., "path": ...}]}.
    """
    request = json.load(sys.stdin)
    query_path = Path(request["query"])
    references = request.get("references", [])
    if not references:
        return []
    extractor, matcher = local_models()
    query = extract(decode(query_path.read_bytes()), extractor)
    if query is None:
        return []
    hits = []
    for reference in references:
        path = Path(reference["path"])
        if not path.is_file() or path.stat().st_size > MAX_BYTES:
            continue
        try:
            frame = decode(path.read_bytes())
        except ValueError:
            continue
        geometry = verify(query, extract(frame, extractor), matcher)
        hits.append({"id": reference.get("id", path.name), "geometry": geometry})
    return hits


_MODEL_CACHE = {}
_GALLERY_CACHE = {}


def _cached_model(key, make):
    if key not in _MODEL_CACHE:
        _MODEL_CACHE[key] = make()
    return _MODEL_CACHE[key]


def _gallery_arrays(path):
    key = str(path)
    if key not in _GALLERY_CACHE:
        with np.load(path, allow_pickle=False) as data:
            arrays = {name: data[name] for name in data.files}
        # Optional SALAD sidecar (pilot/build_salad.py), row-aligned with
        # "files": enables night retrieval against the same gallery.
        salad_path = path.with_name(path.stem + "-salad.npz")
        if salad_path.is_file():
            with np.load(salad_path, allow_pickle=False) as sidecar:
                vectors = sidecar["salad_vectors"]
            if vectors.shape[0] == len(arrays["files"]):
                arrays["salad_vectors"] = vectors
        _GALLERY_CACHE[key] = arrays
    return _GALLERY_CACHE[key]


def gallery_search(request):
    """Rank one query image against city galleries built by pilot/sync.py.

    Galleries are on-demand, so they carry their own CosPlace vectors. Input is JSON on
    stdin: {"query": path, "galleries": [npz path], "top": 6, "verify": true}. The query
    image is embedded once, then every gallery is scanned and the best candidates are
    optionally confirmed with the same ALIKED + LightGlue geometry used by the Lublin index.
    """
    query_path = Path(request["query"])
    top = max(1, min(int(request.get("top", 6)), 100))
    mode = request.get("mode")
    modern = mode in ("lublin", "modern")
    loaded = []
    for item in request.get("galleries", []):
        path = Path(item)
        if path.is_file():
            data = _gallery_arrays(path)
            # SALAD sidecars (*-salad.npz) are not galleries; globbing
            # callers may pass them anyway.
            if "vectors" not in data or "city" not in data:
                continue
            if mode != "lublin" or str(data["city"]).startswith("lublin"):
                loaded.append((path, data))
    if not loaded:
        return {"galleries": [], "hits": []}

    frame = decode(query_path.read_bytes())
    # Night queries rank daytime gallery frames near-randomly with the
    # day-trained embedders, and ALIKED detects little across the night/day
    # gap. CLAHE lifts shadows enough for both stages; the upper band
    # (buildings/road layout) carries place identity while foreground
    # ground is generic dark texture, so night retrieval views are the
    # enhanced top bands. Threshold 42 separates measured night photos
    # (mean <= 39) from every measured day photo (>= 46).
    dark = modern and float(frame.mean()) < 42
    if dark:
        def _clahe(image, clip=3.0):
            lab = cv2.cvtColor(image, cv2.COLOR_BGR2LAB)
            lum, ch_a, ch_b = cv2.split(lab)
            lum = cv2.createCLAHE(clipLimit=clip, tileGridSize=(8, 8)).apply(lum)
            return cv2.cvtColor(cv2.merge((lum, ch_a, ch_b)), cv2.COLOR_LAB2BGR)
        denoised = _clahe(cv2.bilateralFilter(frame, 9, 75, 75), 4.0)
        raw_frame = frame
        frame = _clahe(frame)
        band = max(1, int(frame.shape[0] * .55))
        views = [frame[:band], denoised[:band]]
        # SALAD keeps the raw night frame (its training includes night
        # pairs); CLAHE/full and raw-band views cover the measured cases.
        salad_views = [raw_frame, frame, raw_frame[:band]]
    else:
        views = screenshot_views(frame) if modern else [frame]
        salad_views = None
    embed = _cached_model("cosplace", embedder)
    vectors = np.stack([embed(view) for view in views])
    dino_vectors = None
    if modern and any("dino_vectors" in data for _, data in loaded):
        dino_vectors = _cached_model("dino-batch", batch_dino_embedder)(views)
    mega_views = None
    if modern and any("megaloc_vectors" in data for _, data in loaded):
        mega_views = _cached_model("megaloc", batch_megaloc_embedder)(views)
    salad_query = None
    if dark and any("salad_vectors" in data for _, data in loaded):
        salad_query = _cached_model("salad", batch_salad_embedder)(salad_views)
    retrieval_limit = 100 if modern else top
    summary, candidates = [], []
    for path, data in loaded:
        files = [str(item) for item in data["files"]]
        optional = {name: data[name] for name in ("authors", "sequences", "source_urls", "license_urls", "panoramas")
                    if name in data}
        titles, coords, sources, licenses = (data[key] for key in ("titles", "coords", "sources", "licenses"))
        directory, city = str(data["directory"]), str(data["city"])
        summary.append({"path": str(path), "city": city, "label": str(data["label"]),
                        "directory": directory, "radius": float(data["radius"]), "photos": len(files)})
        indices = np.arange(len(files))
        yaws = np.where(optional.get("panoramas", np.zeros(len(files), dtype=bool)), 0, -1)
        reference_vectors = data["vectors"]
        if modern and "perspective_vectors" in data:
            reference_vectors = np.concatenate((reference_vectors, data["perspective_vectors"]))
            indices = np.concatenate((indices, data["perspective_rows"]))
            yaws = np.concatenate((yaws, data["perspective_yaws"]))
        scores = reference_vectors @ vectors.T
        best_view = scores.argmax(axis=1)
        similarities = scores.max(axis=1)
        priority = similarities
        if dino_vectors is not None and "dino_vectors" in data:
            alternate = (data["dino_vectors"] @ dino_vectors.T).max(axis=1)
            rank = np.argsort(np.argsort(-alternate))
            priority = similarities + 0.12 * (60 / (60 + rank))
        salad = None
        if salad_query is not None and "salad_vectors" in data:
            # Chunked fp32 cast: the full fp16 block is ~2.7 GB at city scale.
            reference = data["salad_vectors"]
            salad = np.full(len(reference), -2.0, dtype=np.float32)
            for offset in range(0, len(reference), 16384):
                block = reference[offset:offset + 16384].astype(np.float32)
                salad[offset:offset + 16384] = (block @ salad_query.T).max(axis=1)
            priority = priority + 0.3 * (60 / (60 + np.argsort(np.argsort(-salad))[indices]))
        if mega_views is not None and "megaloc_vectors" in data:
            projected = (mega_views - data["megaloc_mean"]) @ data["megaloc_basis"].T
            projected /= np.linalg.norm(projected, axis=1, keepdims=True)
            mega = (data["megaloc_vectors"].astype(np.float32) @ projected.T).max(axis=1)
            # MegaLoc ranked the true place far above CosPlace on a 6k-frame check, so it gets the largest rank bonus.
            priority = priority + 0.3 * (60 / (60 + np.argsort(np.argsort(-mega))[indices]))
        else:
            mega = None
        seen_rows = set()

        def append_candidate(view_index):
            number = indices[view_index]
            if number in seen_rows:
                return
            seen_rows.add(number)
            candidates.append({
                "gallery": city,
                "directory": directory,
                "file": files[number],
                "longitude": float(coords[number][0]),
                "latitude": float(coords[number][1]),
                "source": str(sources[number]),
                "title": str(titles[number]),
                "author": str(optional["authors"][number]) if "authors" in optional else "",
                "sequence": str(optional["sequences"][number]) if "sequences" in optional else "",
                "sourceUrl": str(optional["source_urls"][number]) if "source_urls" in optional else "",
                "licenseUrl": str(optional["license_urls"][number]) if "license_urls" in optional else "",
                "license": str(licenses[number]),
                "view": int(best_view[view_index]),
                "yaw": int(yaws[view_index]),
                "similarity": float(similarities[view_index]),
                "priority": float(priority[view_index]),
                "megaloc": float(mega[view_index]) if mega is not None else None,
                "salad": float(salad[number]) if salad is not None else None,
                "geometry": None,
            })

        for view_index in np.argsort(-priority):
            append_candidate(view_index)
            if len(seen_rows) >= retrieval_limit:
                break
        if mega is not None:
            # MegaLoc's own top frames can sit below the priority cutoff; keep
            # them for the warped viewpoint stage, which selects by this rank.
            # Projected MegaLoc can bury the true pano around rank ~100 on
            # pitched sidewalk queries, so keep a deeper MegaLoc shortlist.
            for view_index in np.argsort(-mega)[:320]:
                append_candidate(view_index)
        if salad is not None:
            # SALAD's own top frames, same rationale as the MegaLoc block.
            positions = {int(row): pos for pos, row in enumerate(indices)}
            for row in np.argsort(-salad)[:320]:
                pos = positions.get(int(row))
                if pos is not None:
                    append_candidate(pos)
    candidates.sort(key=lambda hit: -hit["priority"])
    retrieval = [{key: hit[key] for key in ("title", "latitude", "longitude")} for hit in candidates[:100]]
    retrieval_pool = list(candidates)
    if modern:
        chosen = gallery_pool(candidates, min(top, 25))
        taken = {(hit["source"], hit["title"]) for hit in chosen}
        chosen += [hit for hit in spatial_pool(candidates) if (hit["source"], hit["title"]) not in taken]
        candidates = chosen
    else:
        candidates = candidates[:min(top, 25)]

    if request.get("verify", True) and candidates:
        extractor, matcher = _cached_model("local1536", local_models)
        queries = [extract(view, extractor) for view in views]
        # Cap level verifies so pitched Street View misses still leave time
        # for the warped MegaLoc shortlist screen.
        level_budget = 4 if modern else len(candidates)
        for number, hit in enumerate(candidates[:level_budget]):
            path = Path(hit["directory"]) / hit["file"]
            if not path.is_file() or path.stat().st_size > MAX_BYTES:
                continue
            try:
                decoded = decode(path.read_bytes())
                reference = extract(perspective(decoded, hit["yaw"]) if hit["yaw"] >= 0 else decoded, extractor)
            except ValueError:
                continue
            query = queries[hit["view"]]
            if query is not None and reference is not None:
                hit["geometry"] = verify(query, reference, matcher)
                if modern and not hit["geometry"] and hit["view"] != 0 and number < 6 and queries[0] is not None:
                    hit["geometry"] = verify(queries[0], reference, matcher)
        if modern and not any(hit["geometry"] for hit in candidates):
            # Viewpoint stage: re-aim level Street View frames at pitched/yawed
            # virtual cameras and match against background-band query crops.
            # Gate calibrated on random-frame negatives (grid max H12/F16/pairs48)
            # vs the true pano for a pitched sidewalk query (H33/F28/pairs106).
            screen_extractor, screen_matcher = _cached_model("local768", lambda: local_models(768))
            band_queries = {
                "top40": extract(frame[:max(1, int(frame.shape[0] * .4))], screen_extractor),
                "top50": extract(frame[:max(1, int(frame.shape[0] * .5))], screen_extractor),
            }
            refs, seen_panos = [], set()

            def take_refs(ordered, limit):
                taken = 0
                for hit in ordered:
                    if hit["source"] != "google" or hit["geometry"]:
                        continue
                    pano = hit["title"].rsplit("-", 1)[0]
                    if pano in seen_panos:
                        continue
                    seen_panos.add(pano)
                    refs.append(hit)
                    taken += 1
                    if taken >= limit:
                        break

            # Keep this stage under a few minutes: MegaLoc-top first, then
            # priority fillers. Screen at one warp, confirm every survivor at
            # full resolution; keep the best gate-passing pin.
            if dark and any(h["salad"] is not None for h in retrieval_pool):
                # Night: SALAD ranks the true pano #1-#7 (subset-measured)
                # where MegaLoc ranks it #157+, so screen SALAD-top first.
                take_refs(sorted((h for h in retrieval_pool if h["salad"] is not None),
                                 key=lambda h: -h["salad"]), 200)
                take_refs(sorted((h for h in retrieval_pool if h["megaloc"] is not None),
                                 key=lambda h: -h["megaloc"]), 40)
            else:
                take_refs(sorted((h for h in retrieval_pool if h["megaloc"] is not None),
                                 key=lambda h: -h["megaloc"]), 240)
                take_refs(sorted(retrieval_pool, key=lambda h: -h["priority"]), 8)
            # Screen shortlist panos with a lighter extractor. Weak screen
            # gates can rank a false pano above the true one, so every
            # survivor is confirmed at full resolution over the whole
            # pitch/yaw/crop grid and only the best gate pass pins.
            full_queries = {
                "top40": extract(frame[:max(1, int(frame.shape[0] * .4))], extractor),
                "top50": extract(frame[:max(1, int(frame.shape[0] * .5))], extractor),
            }
            def passes(counts):
                # One gate for day and night: measured night false panos reach
                # pairs72-77/H33-35 through the full screen+grid pipeline,
                # above measured night trues (pairs54-58/H22-27), so no
                # looser night gate separates. Night queries simply abstain
                # at the warped stage unless a bright scene clears pairs>=90.
                return (counts["inliers"] >= 20 and counts["fundamental"] >= 20 and counts["pairs"] >= 90
                        and counts["ratio"] >= 0.22 and counts["coverage"] >= 0.007)

            def screen_refs(ref_subset, pitch, yaw, crop_name):
                rows = []
                for hit in ref_subset:
                    path = Path(hit["directory"]) / hit["file"]
                    if not path.is_file() or path.stat().st_size > MAX_BYTES:
                        continue
                    try:
                        decoded = decode(path.read_bytes())
                    except ValueError:
                        continue
                    reference = extract(pitch_warp(decoded, pitch, yaw), screen_extractor)
                    counts = warped_counts(band_queries[crop_name], reference, screen_matcher)
                    if counts:
                        rows.append((counts["inliers"], counts["pairs"], hit, decoded, counts))
                rows.sort(key=lambda row: (-row[0], -row[1]))
                return rows

            def confirm_survivors(scored):
                confirmed = []
                for _, _, hit, decoded, _screen in [r for r in scored if r[4]["pairs"] >= 45][:5]:
                    best = None
                    for pitch in (-25, -15, -5):
                        for yaw in (-10, 0, 10):
                            reference = extract(pitch_warp(decoded, pitch, yaw), extractor)
                            for crop_name, query in full_queries.items():
                                counts = warped_counts(query, reference, matcher)
                                if counts and (best is None or counts["inliers"] > best[0]["inliers"]):
                                    best = (counts, pitch, yaw, crop_name)
                    if best and passes(best[0]):
                        confirmed.append((best[0]["inliers"], best[0]["pairs"], hit, best))
                return confirmed

            confirmed = confirm_survivors(screen_refs(refs, -15, 10, "top40"))
            if not confirmed and not dark:
                # Escalation: some neighbours only surface at a steeper pitch
                # against the deeper band crop (screen pairs55/H25 at
                # (-25,0)/top50 vs None at (-15,10)/top40 for one held-out case).
                confirmed = confirm_survivors(screen_refs(refs[:120], -25, 0, "top50"))
            if confirmed:
                _, _, hit, (counts, pitch, yaw, crop_name) = max(
                    confirmed, key=lambda row: (row[0], row[1]))
                hit["geometry"] = {"inliers": counts["inliers"], "ratio": counts["ratio"],
                                   "coverage": counts["coverage"], "fundamental": counts["fundamental"],
                                   "warped": {"pitch": pitch, "yaw": yaw, "crop": crop_name}}
            if not confirmed and dark and refs and refs[0]["salad"] is not None:
                # Night single-hypothesis pin: refs[0] is the SALAD-top frame
                # (salad-first ordering above). One hypothesis instead of a
                # 240-pano search makes a looser ALIKED gate safe enough:
                # measured trues pass all five bounds (pairs54-59/H22-23/
                # F19-25/ratio.39-.41/cov.012-.028) while every measured
                # SALAD-top false fails at least two (pairs<=57 but H<=18,
                # ratio<=.32, cov<=.005). #2-class scenes pass nothing and
                # abstain, as before.
                hit = refs[0]
                path = Path(hit["directory"]) / hit["file"]
                best = None
                if path.is_file() and path.stat().st_size <= MAX_BYTES:
                    try:
                        decoded = decode(path.read_bytes())
                    except ValueError:
                        decoded = None
                    if decoded is not None:
                        for pitch in (-25, -15, -5):
                            for yaw in (-10, 0, 10):
                                reference = extract(pitch_warp(decoded, pitch, yaw), extractor)
                                for crop_name, query in full_queries.items():
                                    counts = warped_counts(query, reference, matcher)
                                    if counts and (best is None or counts["inliers"] > best[0]["inliers"]):
                                        best = (counts, pitch, yaw, crop_name)
                if best and (best[0]["inliers"] >= 20 and best[0]["fundamental"] >= 18
                             and best[0]["pairs"] >= 45 and best[0]["ratio"] >= 0.35
                             and best[0]["coverage"] >= 0.01):
                    counts, pitch, yaw, crop_name = best
                    hit["geometry"] = {"inliers": counts["inliers"], "ratio": counts["ratio"],
                                       "coverage": counts["coverage"], "fundamental": counts["fundamental"],
                                       "warped": {"pitch": pitch, "yaw": yaw, "crop": crop_name, "salad": True}}
            candidates += [hit for hit in refs if hit["geometry"] and hit not in candidates]
    if modern:
        candidates.sort(key=lambda hit: ((hit["geometry"] or {}).get("inliers", 0), hit["priority"]),
                        reverse=True)
    return {"galleries": summary, "hits": candidates, "retrieval": retrieval}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["index", "query", "benchmark", "verify", "gallery", "gallery-server"])
    options = parser.parse_args()
    if options.command == "index":
        build_index()
        return
    if options.command == "verify":
        print(json.dumps(verify_request()))
        return
    if options.command == "gallery":
        print(json.dumps(gallery_search(json.load(sys.stdin))))
        return
    if options.command == "gallery-server":
        for line in sys.stdin:
            if not line.strip():
                continue
            try:
                result = gallery_search(json.loads(line))
            except Exception as error:
                result = {"error": str(error)}
            print(json.dumps(result), flush=True)
        return
    pictures, version = reference_data()
    embed = embedder()
    extractor, matcher = local_models()
    with np.load(INDEX, allow_pickle=False) as index:
        if str(index["version"]) != version:
            raise ValueError("The Lublin index is outdated. Run npm run pilot:index.")
        if options.command == "query":
            content = sys.stdin.buffer.read(MAX_BYTES + 1)
            if not content or len(content) > MAX_BYTES:
                raise ValueError("The pilot requires an image up to 12 MiB.")
            print(json.dumps(search(decode(content), pictures, index, embed, extractor, matcher)))
        else:
            import time
            queries = json.loads((DATA / "queries.json").read_bytes())["images"]
            rows = []
            for entry in queries:
                start = time.perf_counter()
                frame = decode((DATA / "queries" / entry["file"]).read_bytes())
                result = search(frame, pictures, index, embed, extractor, matcher)
                rows.append(dict(file=entry["file"], expected=entry["site"],
                                 ms=round((time.perf_counter() - start) * 1000), **result))
            print(json.dumps(rows))


if __name__ == "__main__":
    main()

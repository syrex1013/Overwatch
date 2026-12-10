"""Pluggable vision embedders and a sha256 embedding cache.

Similarity scores from these vectors are similarities, not calibrated probabilities.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

import cv2
import numpy as np
import torch
from torch.nn import functional as F

ROOT = Path(__file__).resolve().parent
CACHE = ROOT.parent / ".pilot-cache"
COLOR_MEAN = torch.tensor([0.485, 0.456, 0.406]).view(1, 3, 1, 1)
COLOR_STD = torch.tensor([0.229, 0.224, 0.225]).view(1, 3, 1, 1)
SIGLIP_MEAN = torch.tensor([0.5, 0.5, 0.5]).view(1, 3, 1, 1)
SIGLIP_STD = torch.tensor([0.5, 0.5, 0.5]).view(1, 3, 1, 1)
DINO_ID = "facebook/dinov2-small"
DINO_REVISION = "ed25f3a31f01632728cabb09d1542f84ab7b0056"
SIGLIP_ID = "google/siglip-base-patch16-224"


def embedding_device():
    return torch.device("mps") if torch.backends.mps.is_available() else torch.device("cpu")


def _l2_rows(matrix):
    vectors = np.asarray(matrix, dtype=np.float32)
    norms = np.linalg.norm(vectors, axis=1, keepdims=True)
    norms = np.maximum(norms, 1e-12)
    return (vectors / norms).astype(np.float32)


def _bgr_batch(frames, size):
    tensors = []
    for frame in frames:
        rgb = cv2.cvtColor(cv2.resize(frame, size, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2RGB)
        tensors.append(torch.from_numpy(rgb).permute(2, 0, 1).float() / 255.0)
    return tensors


class CosPlaceEmbedder:
    """ResNet18 CosPlace (512-D). Loads weights from match.py cache path."""

    name = "cosplace"

    def __init__(self, download=False, batch=48, where=None):
        self.download = download
        self.batch = batch
        self.where = where
        self._embed_many = None

    def _ensure(self):
        if self._embed_many is not None:
            return
        try:
            from pilot import match
        except ModuleNotFoundError:  # run as script: pilot/encoders.py
            import sys
            sys.path.insert(0, str(ROOT.parent))
            from pilot import match

        if self.download:
            match.fetch_weights()
        if not match.WEIGHTS.is_file():
            raise FileNotFoundError(f"CosPlace weights missing: {match.WEIGHTS}")
        self._embed_many = match.batch_embedder(where=self.where or embedding_device(), batch=self.batch)

    def embed_many(self, frames):
        if not frames:
            return np.zeros((0, 512), dtype=np.float32)
        self._ensure()
        return _l2_rows(self._embed_many(frames))


class DinoEmbedder:
    """DINOv2-small CLS token. Lazy transformers load; download=False by default."""

    name = "dino"

    def __init__(self, download=False, batch=48, where=None):
        self.download = download
        self.batch = batch
        self.where = where or embedding_device()
        self._model = None

    def _ensure(self):
        if self._model is not None:
            return
        from transformers import Dinov2Model

        self._model = Dinov2Model.from_pretrained(
            DINO_ID, revision=DINO_REVISION, use_safetensors=True,
            local_files_only=not self.download, cache_dir=CACHE / "models",
        ).eval().to(self.where)

    def embed_many(self, frames):
        if not frames:
            return np.zeros((0, 384), dtype=np.float32)
        self._ensure()
        mean, std = COLOR_MEAN.to(self.where), COLOR_STD.to(self.where)
        tensors = _bgr_batch(frames, (224, 224))
        rows = []
        with torch.inference_mode():
            for offset in range(0, len(tensors), self.batch):
                images = torch.stack(tensors[offset:offset + self.batch]).to(self.where)
                features = self._model(pixel_values=(images - mean) / std).last_hidden_state[:, 0]
                rows.append(F.normalize(features, dim=1).cpu().numpy())
        return _l2_rows(np.concatenate(rows))


class SiglipEmbedder:
    """SigLIP vision tower pooled embedding. Lazy load; download=False by default."""

    name = "siglip"

    def __init__(self, download=False, batch=48, where=None):
        self.download = download
        self.batch = batch
        self.where = where or embedding_device()
        self._model = None

    def _ensure(self):
        if self._model is not None:
            return
        from transformers import SiglipVisionModel

        self._model = SiglipVisionModel.from_pretrained(
            SIGLIP_ID, use_safetensors=True,
            local_files_only=not self.download, cache_dir=CACHE / "models",
        ).eval().to(self.where)

    def embed_many(self, frames):
        if not frames:
            dim = getattr(getattr(self._model, "config", None), "hidden_size", 768)
            return np.zeros((0, dim), dtype=np.float32)
        self._ensure()
        mean, std = SIGLIP_MEAN.to(self.where), SIGLIP_STD.to(self.where)
        tensors = _bgr_batch(frames, (224, 224))
        rows = []
        with torch.inference_mode():
            for offset in range(0, len(tensors), self.batch):
                images = torch.stack(tensors[offset:offset + self.batch]).to(self.where)
                out = self._model(pixel_values=(images - mean) / std)
                if getattr(out, "pooler_output", None) is not None:
                    features = out.pooler_output
                else:
                    features = out.last_hidden_state.mean(dim=1)
                rows.append(F.normalize(features, dim=1).cpu().numpy())
        return _l2_rows(np.concatenate(rows))


_EMBEDDERS = {
    "cosplace": CosPlaceEmbedder,
    "dino": DinoEmbedder,
    "siglip": SiglipEmbedder,
}


def get_embedder(name, download=False, batch=48, where=None):
    key = str(name).lower().strip()
    if key not in _EMBEDDERS:
        raise ValueError(f"Unknown embedder: {name!r}. Choose from {sorted(_EMBEDDERS)}")
    return _EMBEDDERS[key](download=download, batch=batch, where=where)


class EmbeddingCache:
    """sha256-keyed float32 vectors stored as compressed npz."""

    def __init__(self, directory):
        self.directory = Path(directory)
        self.directory.mkdir(parents=True, exist_ok=True)

    @staticmethod
    def digest(content):
        return hashlib.sha256(content).hexdigest()

    def _path(self, digest, model):
        return self.directory / f"{digest}_{model}.npz"

    def get(self, digest, model):
        path = self._path(digest, model)
        if not path.is_file():
            return None
        with np.load(path) as data:
            return np.asarray(data["vector"], dtype=np.float32)

    def put(self, digest, model, vector):
        path = self._path(digest, model)
        np.savez_compressed(path, vector=np.asarray(vector, dtype=np.float32))
        return path


def decode_image(content):
    frame = cv2.imdecode(np.frombuffer(content, dtype=np.uint8), cv2.IMREAD_COLOR)
    if frame is None:
        raise ValueError("Could not decode image")
    return frame


def embed_paths(paths, model, cache_dir=None, download=False, batch=48):
    embedder = get_embedder(model, download=download, batch=batch)
    cache = EmbeddingCache(cache_dir) if cache_dir else None
    rows = []
    pending = []
    for path in paths:
        path = Path(path)
        content = path.read_bytes()
        digest = EmbeddingCache.digest(content)
        vector = cache.get(digest, model) if cache else None
        if vector is None:
            pending.append((len(rows), path, digest, decode_image(content)))
            rows.append(None)
        else:
            rows.append({"file": str(path), "sha256": digest, "dim": int(vector.shape[-1]), "cached": True})
    if pending:
        vectors = embedder.embed_many([item[3] for item in pending])
        for (index, path, digest, _frame), vector in zip(pending, vectors):
            if cache:
                cache.put(digest, model, vector)
            rows[index] = {"file": str(path), "sha256": digest, "dim": int(vector.shape[-1]), "cached": False}
    return rows


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    embed = sub.add_parser("embed", help="Embed image files and print JSON records")
    embed.add_argument("--model", choices=sorted(_EMBEDDERS), required=True)
    embed.add_argument("--cache", type=Path, default=None, help="npz cache directory")
    embed.add_argument("--download", action="store_true", help="Allow weight downloads")
    embed.add_argument("--batch", type=int, default=48)
    embed.add_argument("images", nargs="+", type=Path)
    options = parser.parse_args(argv)
    if options.command == "embed":
        rows = embed_paths(
            options.images, options.model, cache_dir=options.cache,
            download=options.download, batch=options.batch,
        )
        print(json.dumps(rows))


if __name__ == "__main__":
    main()

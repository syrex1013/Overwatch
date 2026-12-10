"""One-time offline build: SALAD descriptors for every lublin-google frame.

Writes .pilot-cache/cities/lublin-google-salad.npz with salad_vectors fp16
(159012 x 8448), row-aligned with lublin-google.npz files/titles order.
Streamed in chunks into a memmap; safe to re-run with --resume.
Usage: .venv/bin/python -u pilot/build_salad.py [--resume]
"""
import sys, time, types
sys.path.insert(0, "pilot")
import numpy as np, cv2, torch, torch.nn as nn
import match as M
from pathlib import Path

GALLERY = Path(".pilot-cache/cities/lublin-google.npz")
OUT = Path(".pilot-cache/cities/lublin-google-salad.npz")
SIZE = 322
BATCH = 32
TMP = Path("/tmp/salad_full.npy")
META = Path("/tmp/salad_full.meta")

data = M._gallery_arrays(GALLERY)
files = [str(f) for f in data["files"]]
directory = Path(str(data["directory"]))
N = len(files)

class _LM(nn.Module):
    def save_hyperparameters(self, *a, **k): pass
_pl = types.ModuleType("pytorch_lightning"); _pl.LightningModule = _LM
sys.modules.setdefault("pytorch_lightning", _pl)
class _AnyMod(types.ModuleType):
    def __getattr__(self, name):
        if name[:1].islower():
            return _AnyMod(name)
        return type(name, (), {"__init__": lambda s, *a, **k: None})
for _n in ("pytorch_metric_learning", "pytorch_metric_learning.losses", "pytorch_metric_learning.distances", "pytorch_metric_learning.miners", "pytorch_metric_learning.reducers"):
    sys.modules.setdefault(_n, _AnyMod(_n))

dev = "mps" if torch.backends.mps.is_available() else "cpu"
model = torch.hub.load("serizba/salad", "dinov2_salad", pretrained=True, trust_repo=True)
model = model.to(dev).eval()
MEAN = torch.tensor([0.485,0.456,0.406], device=dev).view(3,1,1)
STD = torch.tensor([0.229,0.224,0.225], device=dev).view(3,1,1)

def tensor_of(bgr):
    rgb = cv2.cvtColor(cv2.resize(bgr, (SIZE, SIZE)), cv2.COLOR_BGR2RGB)
    t = torch.from_numpy(rgb).permute(2,0,1).float()/255.0
    return (t.to(dev) - MEAN) / STD

start = 0
if "--resume" in sys.argv and TMP.exists() and META.exists():
    start = int(META.read_text())
    arr = np.lib.format.open_memmap(TMP, mode="r+")
    print(f"resuming at {start}", flush=True)
else:
    arr = np.lib.format.open_memmap(TMP, mode="w+", dtype=np.float16, shape=(N, 8448))

t0 = time.time()
for i in range(start, N, 512):
    chunk_idx = list(range(i, min(i+512, N)))
    chunk = []
    for idx in chunk_idx:
        p = directory / files[idx]
        chunk.append(M.decode(p.read_bytes()) if p.is_file() else np.zeros((64,64,3), np.uint8))
    for j in range(0, len(chunk), BATCH):
        batch = torch.stack([tensor_of(im) for im in chunk[j:j+BATCH]])
        with torch.no_grad(), torch.autocast("mps", dtype=torch.float16, enabled=(dev == "mps")):
            d = model(batch)
        desc = torch.nn.functional.normalize(d.float(), dim=-1).cpu().numpy().astype(np.float16)
        arr[i+j:i+j+len(desc)] = desc
    done = i + len(chunk_idx)
    META.write_text(str(done))
    if done % 8192 < 512:
        arr.flush()
        print(f"{done}/{N} elapsed={time.time()-t0:.0f}s rate={(done-start)/max(1,time.time()-t0):.1f} img/s", flush=True)

arr.flush()
np.savez(OUT, salad_vectors=np.asarray(arr), titles=data["titles"], files=data["files"])
print(f"DONE {OUT} {time.time()-t0:.0f}s")

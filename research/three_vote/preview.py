"""Run five independent EQUIVISION research panels on pixels. No fold or case lookup.

The optional full comparison requires a separate, authorized detector archive.
This module has no dependency on training labels, patient records, or the workbench server.
"""
import argparse
from contextlib import redirect_stdout
import hashlib
import json
import os
from pathlib import Path
import sys

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
INDEX_SHA = "29622c159ce132d1128f2185d1c1ce5b6409749876882d6939c7caeac2363797"
CORNERS = ("x1", "y1", "x2", "y2")
V2 = HERE.parents[1] / "backend" / "models" / "yolo11s-fetlock-640.onnx"
NOTICE = "Research only. Independent panel outputs. No combined clinical result."


def verify(path, sha):
    """Require exact bytes before loading any weight."""
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != sha:
            raise ValueError(f"Unexpected SHA-256 for {path.name}")
    return path


def index():
    settings = json.loads(verify(HERE / "assets.json", INDEX_SHA).read_bytes())
    if [p["panel"] for p in settings["panels"]] != list(range(5)):
        raise ValueError("Expected all five panels")
    for panel in settings["panels"]:
        if [m["seed"] for m in panel["members"]] != [42, 43, 44]:
            raise ValueError("Expected three ordered members")
    return settings


def local_detector(root, panel, member):
    # Never trust serialized paths from a training run. Require exactly one digest match.
    folder = root / f"s{member['seed']}-f{panel}-expanded"
    found = []
    for item in folder.glob("run-*/fit/weights/last.pt"):
        if not item.resolve().is_relative_to(root.resolve()):
            raise ValueError("Detector must be inside the archive")
        try:
            found.append(verify(item, member["local_detector_sha256"]))
        except ValueError:
            continue
    if len(found) != 1:
        raise ValueError(f"Missing or ambiguous external detector for panel {panel}, seed {member['seed']}")
    return found[0]


def xy(box):
    return [box[k] for k in CORNERS]


def iou(a, b):
    width = max(0., min(a[2], b[2]) - max(a[0], b[0]))
    height = max(0., min(a[3], b[3]) - max(a[1], b[1]))
    intersection = width * height
    total = (a[2]-a[0])*(a[3]-a[1]) + (b[2]-b[0])*(b[3]-b[1])
    return intersection / max(total-intersection, 1e-12)


def suppress(boxes):
    kept = []
    for b in sorted(boxes, key=lambda z: -z["score"]):
        if all(iou(xy(b), xy(a)) <= .5 for a in kept):
            kept.append(b)
    return kept


def combine(parts):
    """Seed-exclusive spatial clusters. A missing member contributes score zero."""
    if len(parts) != 3:
        raise ValueError("Cannot evaluate a partial panel")
    calls = [(j, b) for j, boxes in enumerate(parts) for b in boxes if b["score"] >= .01]
    clusters = []
    for j, b in sorted(calls, key=lambda pair: -pair[1]["score"]):
        chosen, best = None, .50
        for group in clusters:
            if j in group["members"]:
                continue
            value = iou(group["xy"], xy(b))
            if value >= best:
                best, chosen = value, group
        if chosen is None:
            clusters.append(dict(xy=xy(b), weight=b["score"], members={j}))
            continue
        new_weight = chosen["weight"] + b["score"]
        chosen["xy"] = [(v*chosen["weight"]+w*b["score"])/new_weight
                        for v, w in zip(chosen["xy"], xy(b), strict=True)]
        chosen["weight"] = new_weight
        chosen["members"].add(j)
    return suppress([dict(zip(CORNERS, c["xy"]), score=c["weight"]/3)
                     for c in clusters if c["weight"]/3 >= .01])


def supplements(v2, parts, panel):
    """Freeze new calls before any movement. A later veto never admits another call."""
    result = []
    for b in combine(parts):
        if b["score"] < panel["rad_cut"]:
            continue
        supported = all(any(other["score"] >= entry["threshold"] and iou(xy(b), xy(other)) >= .5
                            for other in boxes)
                        for entry, boxes in zip(panel["members"], parts, strict=True))
        if supported and all(iou(xy(b), xy(old)) <= .5 for old in v2):
            result.append(b)
    return result


def make_head():
    from torch import nn
    return nn.Sequential(
        nn.Conv2d(1536, 48, 1, bias=False), nn.GroupNorm(8, 48), nn.GELU(), nn.Dropout2d(.15),
        nn.Conv2d(48, 32, 3, padding=1, bias=False), nn.GroupNorm(8, 32), nn.GELU(),
        nn.Flatten(), nn.Linear(32*7*7, 96), nn.GELU(), nn.Dropout(.15), nn.Linear(96, 5),
    )


def positions(center, size):
    import torch
    return torch.cat([center-.5*size, center+.5*size], dim=-1)


def center_size(box):
    return .5*(box[..., :2]+box[..., 2:]), (box[..., 2:]-box[..., :2]).clamp_min(1e-5)


class Field:
    """One frozen tensor grid per image shared by all panel members."""

    def __init__(self, image, encoder, config):
        import torch
        from torch.nn import functional as F
        w, h = image.size
        nw, nh = (max(1, round(518*s/max(w,h))) for s in (w,h))
        x, y = (518-nw)//2, (518-nh)//2
        raw = np.asarray(image.convert("RGB").resize((nw,nh), Image.Resampling.BICUBIC), np.float32)
        canvas = np.zeros((518,518,3), np.float32)
        mean = np.asarray(config["image_mean"], np.float32)
        std = np.asarray(config["image_std"], np.float32)
        canvas[y:y+nh,x:x+nw] = (raw/255.-mean)/std
        self.scale = np.array([nw/w,nh/h]*2)
        self.offset = np.array([x,y]*2)
        self.extent = np.array([w,h]*2)
        pixels = torch.from_numpy(canvas).to("cuda:0").permute(2,0,1).unsqueeze(0)
        encoded = encoder(pixel_values=pixels, output_hidden_states=True)
        blocks = []
        for index in (6,12):
            tokens = encoded.hidden_states[index][0,1:]
            if tokens.shape != (1369,768) or not tokens.is_cuda:
                raise RuntimeError("Unexpected RAD-DINO features")
            block = F.layer_norm(tokens, (768,), eps=1e-6)
            blocks.append(block-block.mean(0))
        self.tensor = torch.cat(blocks, dim=1).T.reshape(1,1536,37,37).contiguous()
        if not torch.isfinite(self.tensor).all():
            raise ValueError("Invalid visual features")

    def grid(self, boxes):
        import torch
        array = np.asarray(boxes).reshape(-1,4)*self.scale+self.offset
        return torch.as_tensor(array, dtype=torch.float32, device="cuda:0")

    def pool(self, boxes):
        from torchvision.ops import roi_align
        center, size = center_size(boxes)
        return roi_align(self.tensor, [positions(center, 2.*size)], (7,7),
                         spatial_scale=1./14, sampling_ratio=2, aligned=True)

    def project(self, anchors, delta):
        import torch
        center, size = center_size(anchors)
        moved = positions(center+size*delta[..., :2], size*torch.exp(delta[..., 2:]))
        mapped = np.clip((moved.cpu().numpy()-self.offset)/self.scale, 0., self.extent)
        if not np.isfinite(mapped).all():
            raise ValueError("Non-finite box coordinates")
        return mapped


def clipped_deltas(raw):
    import torch
    bound = raw.new_tensor([.4,.4,.7,.7])
    return torch.clamp(raw[..., :4], min=-bound, max=bound)*.65


def rebox(b, coordinates):
    return dict(zip(CORNERS, map(float,coordinates), strict=True), score=b["score"])


def member_boxes(field, head, boxes):
    if not boxes:
        return []
    a = field.grid([xy(z) for z in boxes])
    moved = field.project(a, clipped_deltas(head(field.pool(a))))
    return suppress([rebox(b,v) for b,v in zip(boxes,moved,strict=True) if v[2]>v[0] and v[3]>v[1]])


def repair(field, heads, v2, threshold):
    import torch
    if not v2:
        return []
    a = field.grid([xy(z) for z in v2])
    original = field.pool(a)
    p = torch.stack([m(original) for m in heads])
    after = field.project(a, clipped_deltas(p).mean(0))
    moved = field.pool(field.grid(after))
    q = torch.stack([m(moved)[:,4].sigmoid() for m in heads], 1)
    if not torch.isfinite(q).all():
        raise ValueError("Invalid estimated overlap")
    result = []
    for i,(b,v,estimates) in enumerate(zip(v2,after,q.tolist(),strict=True)):
        if v[2]<=v[0] or v[3]<=v[1]:
            raise ValueError("Invalid corrected box")
        quality = float(np.mean(estimates))
        result.append(dict(v2_index=i, moved=rebox(b,v), predicted_overlap=quality, retained=quality>=threshold))
    return result


class Preview:
    """No serving registration or case-dependent selection. Always evaluate every panel."""

    def __init__(self, rad_dir, cv_root=None, v2=V2):
        os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
                          YOLO_OFFLINE="true", YOLO_AUTOINSTALL="false", ULTRALYTICS_OFFLINE="true",
                          CUBLAS_WORKSPACE_CONFIG=":4096:8")
        import torch
        import onnxruntime as ort
        from safetensors.torch import load_file
        from transformers import Dinov2Model
        if not torch.cuda.is_available():
            raise RuntimeError("CUDA is required for this research preview")
        torch.backends.cuda.matmul.allow_tf32 = False
        torch.backends.cudnn.allow_tf32 = False
        torch.backends.cudnn.benchmark = False
        torch.backends.cudnn.deterministic = True
        from backend.detector import _prepare, _decode
        self.prepare = _prepare
        self.decode = _decode
        manifest = index()
        for name, expected in manifest["rad"]["files"].items():
            verify(rad_dir/name, expected)
        verify(v2, manifest["v2_sha256"])
        self.panels = manifest["panels"]
        self.heads = []
        self.detectors = []
        self.full = cv_root is not None
        if self.full:
            requested = [[local_detector(cv_root, panel["panel"], m) for m in panel["members"]]
                         for panel in self.panels]
        ort.preload_dlls()
        provider = "CUDAExecutionProvider"
        if provider not in ort.get_available_providers():
            raise RuntimeError("The CUDA execution provider is required")
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 3
        self.v2 = ort.InferenceSession(str(v2), opts, providers=[(provider,{"device_id":0,"use_tf32":0})])
        self.v2.disable_fallback()
        if self.v2.get_providers()[0] != provider:
            raise RuntimeError("V2 CUDA session could not be initialized")
        self.config = json.loads((rad_dir/"preprocessor_config.json").read_bytes())
        net, status = Dinov2Model.from_pretrained(str(rad_dir), local_files_only=True, use_safetensors=True,
            output_loading_info=True, attn_implementation="sdpa")
        if any(status[k] for k in ("missing_keys","unexpected_keys","mismatched_keys","error_msgs")):
            raise RuntimeError("RAD-DINO encoder is incomplete")
        self.encoder = net.to("cuda:0").requires_grad_(False).eval()
        for panel in self.panels:
            heads = []
            for m in panel["members"]:
                name = f"panel{panel['panel']}-s{m['seed']}.safetensors"
                path = verify(HERE/"heads"/name, m["head_sha256"])
                head = make_head()
                head.load_state_dict(load_file(str(path), device="cpu"), strict=True)
                heads.append(head.requires_grad_(False).to("cuda:0").eval())
            self.heads.append(heads)
        if self.full:
            # These are trusted local archives pinned by SHA-256. No arbitrary checkpoint arguments.
            with redirect_stdout(sys.stderr):
                from ultralytics import YOLO
                for paths in requested:
                    self.detectors.append([YOLO(str(p)).model.float().to("cuda:0").eval() for p in paths])

    def infer(self, image):
        import torch
        with torch.inference_mode():
            return self._infer(image)

    def _infer(self, image):
        import torch
        tensor, scale, left, top = self.prepare(image)
        raw, = self.v2.run(None, {self.v2.get_inputs()[0].name:tensor})
        if raw.shape != (1,5,8400) or not np.isfinite(raw).all():
            raise RuntimeError("Invalid V2 prediction")
        v2 = self.decode(raw, scale, left, top, *image.size, threshold=.20, nms_iou=.50)
        field = Field(image, self.encoder, self.config)
        image_tensor = torch.from_numpy(tensor).to("cuda:0")
        output = []
        for j,panel in enumerate(self.panels):
            heads = self.heads[j]
            changes = repair(field, heads, v2, panel["quality_cut"])
            result = dict(panel=j, quality_cut=panel["quality_cut"], corrections=changes)
            if self.full:
                parts = []
                for model,head in zip(self.detectors[j], heads, strict=True):
                    response = model(image_tensor)
                    a = response[0] if isinstance(response,(list,tuple)) else response
                    if a.shape != (1,5,8400) or not a.is_cuda or not torch.isfinite(a).all():
                        raise RuntimeError("Invalid detector output")
                    detections = self.decode(a.cpu().numpy(), scale, left, top, *image.size,
                                              threshold=.01, nms_iou=.50)
                    parts.append(member_boxes(field, head, detections))
                extra = supplements(v2, parts, panel)
                result["supplements"] = extra
                result["strict"] = v2 + extra
                result["repaired"] = [item["moved"] for item in changes if item["retained"]] + extra
            output.append(result)
        return dict(schema=1, research_only=True, notice=NOTICE, mode="full" if self.full else "geometry",
                    v2=v2, panels=output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", type=Path, required=True, help="One local PNG/JPEG in its original orientation")
    parser.add_argument("--rad-dir", type=Path, required=True, help="Pinned local Microsoft RAD-DINO directory")
    parser.add_argument("--mode", required=True, choices=["geometry","full"])
    parser.add_argument("--cv-root", type=Path, help="Existing local, hash-matched YOLO11s cross-validation directory")
    parsed = parser.parse_args()
    if (parsed.mode=="full") != (parsed.cv_root is not None):
        parser.error("Full replay needs --cv-root. Geometry mode cannot use it.")
    with Image.open(parsed.image) as im:
        if im.format not in ("JPEG","PNG") or im.getexif().get(274,1)!=1:
            parser.error("Expected original-orientation JPEG/PNG")
        image = im.convert("RGB")
    with redirect_stdout(sys.stderr):
        result = Preview(parsed.rad_dir, parsed.cv_root).infer(image)
    print(json.dumps(result, ensure_ascii=False, allow_nan=False, indent=2))


if __name__ == "__main__":
    main()

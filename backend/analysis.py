"""Server model routing and single-transaction analysis of a visit's films."""

import io
import json
import logging
from datetime import UTC, datetime

from fastapi import HTTPException
from PIL import Image, ImageOps

from . import detector, screening
from .models.registry import DETECTORS, FETLOCK_SLOT, MODEL_SLOTS


# Historical payloads and snapshots predating slots were all fetlock studies.
LEGACY_SLOT_ID = "fetlock-fracture"
DEFAULT_SLOT_ID = FETLOCK_SLOT["id"]


def prepare(database):
    # Keep the small results separate: writing them need not rewrite multi-MB originals.
    database.execute("""CREATE TABLE IF NOT EXISTS image_analyses (
        case_number INTEGER NOT NULL, position INTEGER NOT NULL, result TEXT NOT NULL,
        PRIMARY KEY(case_number, position),
        FOREIGN KEY(case_number, position) REFERENCES case_images(case_number, position) ON DELETE CASCADE)""")


def catalog(enabled):
    return {"slots": MODEL_SLOTS, "detectors": [DETECTORS[key] for key in enabled],
            "default": FETLOCK_SLOT["detector"]}


def resolve(slot_id, key=None, *, enabled=("v2",)):
    """A catalog entry is runnable only if this server ships its exact pipeline."""
    slot = next((s for s in MODEL_SLOTS if s["id"] == slot_id), None)
    if not slot or slot["status"] != "active":
        raise HTTPException(422, "所选部位与病变尚未启用定位模型。")
    key = slot["detector"] if key is None else key
    if key == "v3" and key not in enabled:
        raise HTTPException(422, "本服务未启用实验版 V3，请明确选择 V2 或联系管理员。")
    spec = DETECTORS.get(key) if key in enabled else None
    if (not spec or spec["key"] != key or spec["slot_id"] != slot_id
            or slot["screening"] != screening.WEIGHTS.name):
        raise HTTPException(422, "所选检查项目与本机可用的分析模型不匹配。")
    return spec


def normalize(case):
    """Project old, primary-only runs into the per-image contract without rewriting evidence."""
    case.setdefault("slot_id", LEGACY_SLOT_ID)
    for image in case["images"]:
        if "analysis" in image:
            continue
        if image["id"] == "primary" and (case.get("model") or case.get("analyzed_at")):
            item = {k: case.get(k) for k in ("model", "threshold", "screening", "analyzed_at", "detections")}
            image["analysis"] = dict(item, slot_id=case["slot_id"], detector=None, sha256=None)
        else:
            image["analysis"] = None
    return case


def infer(payload, position, spec, analyzed_at):
    stage = "读取影像"
    try:
        with Image.open(io.BytesIO(payload)) as image:
            stage = "DINOv2 整片筛查"
            film = screening.classify(image)
            stage = "YOLO11s 病灶定位"
            oriented = ImageOps.exif_transpose(image)
            boxes = (detector.detect(oriented) if spec["key"] == "v2"
                     else detector.detect(oriented, key=spec["key"]))
            if not isinstance(boxes, list) or any(
                not (0 <= b["x1"] < b["x2"] <= oriented.width and 0 <= b["y1"] < b["y2"] <= oriented.height
                     and spec["threshold"] <= b["score"] <= 1) for b in boxes
            ):
                raise ValueError("候选区域与影像尺寸或模型配置不符")
        result = dict(slot_id=spec["slot_id"], detector=spec["key"], model=spec["model_id"],
                      sha256=spec["sha256"], threshold=spec["threshold"], nms_iou=spec["nms_iou"], analyzed_at=analyzed_at,
                      screening=film, detections=boxes)
        return json.dumps(result, allow_nan=False)
    except Exception as error:
        logging.getLogger(__name__).exception("第 %s 张影像%s失败", position+1, stage)
        raise HTTPException(503, f"第 {position+1} 张影像{stage}失败，原片已保留，可重试本次检查") from error


def analyze_images(case, originals, key=None, *, enabled=("v2",)):
    """Resolve one pipeline and consume one immutable original at a time."""
    if key is None and case.get("pending_detector") == "v3":
        raise HTTPException(409, "本次检查原选实验版 V3，请明确选择 V2 或 V3 后再分析。")
    spec = resolve(case["slot_id"], key, enabled=enabled)
    if not case["has_image"]:
        raise HTTPException(409, "请先上传用于分析的影像")
    if case["status"] != "uploaded":
        raise HTTPException(409, "本病例已有分析结果")
    analyzed_at = datetime.now(UTC).isoformat(timespec="seconds")
    return {position: infer(raw, position, spec, analyzed_at) for position, raw in originals}


def save(database, number, owner, results):
    """Called after re-checking the full evidence snapshot inside the write lock."""
    # Preserve the primary fields for existing clients and previous server versions.
    first = json.loads(results[0])
    changed = database.execute("""UPDATE cases SET status='analyzed', pending_detector=NULL, detections=?, model=?,
        threshold=?, screening=?, analyzed_at=?
        WHERE number=? AND owner=? AND status='uploaded' AND slot_id=?""",
        (json.dumps(first["detections"]), first["model"], first["threshold"], json.dumps(first["screening"]),
         first["analyzed_at"], number, owner, first["slot_id"]))
    if not changed.rowcount:
        raise HTTPException(409, "病例状态或检查项目已更新，请重新核对")
    database.executemany("INSERT INTO image_analyses(case_number, position, result) VALUES (?, ?, ?)",
                         ((number, pos, result) for pos, result in results.items()))

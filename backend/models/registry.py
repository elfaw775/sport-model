"""Pinned exports. This module must also work in the standard-library Pages build."""
DINO_SHA256 = "a5ab6ac7783c32d266837c1aa871e968919c874f08fa39a2fa13cb94d0835e4d"
FETLOCK_SLOT = dict(id="fetlock-fracture", site="球节", lesion="骨折", detector="v2",
                    screening="dinov2-fetlock-84.onnx", status="active")
MODEL_SLOTS = [
    FETLOCK_SLOT,
    dict(id="carpus-osteophyte", site="腕关节", lesion="新骨增生", detector=None,
         screening=None, status="planned"),
]

# V3 provenance: formal-v3-640-e12 last.pt, SHA-256
# 8e9b9cf54c68326791ed7f8d23f767b24ee9768356d24e121f1b7378c8541565
DETECTORS = {
    "v2": dict(slot_id=FETLOCK_SLOT["id"], filename="yolo11s-fetlock-640.onnx",
               sha256="61286f939c6a6c4a591d5034e33794ba0af99b5f1f29aac279bb15974c025b0a",
               threshold=0.20, nms_iou=0.50, experimental=False, label="V2", note="球节病灶定位"),
    "v3": dict(slot_id=FETLOCK_SLOT["id"], filename="yolo11s-fetlock-v3-exp-640.onnx",
               sha256="9ac2e46b90628bddae8e7542b01fa5b9828d6086e172d555446808f5633919db",
               threshold=0.20, nms_iou=0.70, experimental=True, label="实验版 V3（球节骨折）",
               note="研究实验版，未验证马匹级泛化，不替代默认 V2。未证明更准确或临床可用。"),
}
for key, spec in DETECTORS.items():
    name = spec["filename"].removesuffix(".onnx").replace("yolo", "YOLO")
    spec.update(key=key, model_id=name + "@" + spec["sha256"][:12], input_size=640,
                classes=["lesion"], output_shape=[1, 5, 8400])

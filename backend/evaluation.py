"""Model evaluation dashboard data (public /evaluation route).

The numbers are a curated view of checked-in evaluation records:

* docs/evaluation.md — published current V2 / screening / wrist numbers
* research/three_vote/benchmark.json — three-vote + RAD-DINO consensus stages
* research/three_vote/evening-consensus-audit.json — the 16 exploratory stages
* training/data/README.md — wrist stability (500 stratified five-fold repeats)
* scripts/evaluate_models.py output — V3 single-model comparison (recomputed
  with the registered ONNX weights on the same validation / historical test films)

Keep this file and docs/evaluation.md in sync when the evaluation changes.
"""

from pathlib import Path
import json

ROOT = Path(__file__).resolve().parents[1]


def _load(relative):
    return json.loads((ROOT / relative).read_text(encoding="utf-8"))


# docs/evaluation.md — 2026-12-12 released metrics
SCREENING = {
    "historical": {
        "films": 84, "positive": 68, "detected": 66, "negative": 16, "falseAlarm": 0,
        "byView": [["正位", 38, 39], ["侧位", 17, 18], ["组合片", 11, 11]],
        "heightOnly": "81/84",
    },
    "new": {"films": 69, "detected": 67, "missed": 2},
}

# scripts/evaluate_models.py reproduced 2026-12-22 (V2 nms 0.50, V3 nms 0.70)
V3_SINGLE = {
    "val": {
        "films": 13, "targets": 12,
        "v2": {"hits": 5, "wrong": 3, "missed": 7},
        "v3": {"hits": 4, "wrong": 9, "missed": 8},
    },
    "test": {
        "films": 12, "targets": 12,
        "v2": {"hits": 3, "wrong": 1, "missed": 9},
        "v3": {"hits": 3, "wrong": 2, "missed": 9},
    },
}

# docs/evaluation.md — V2 NMS 0.70 -> 0.50, also reproduced with --compare-nms
NMS = {
    "before": 0.70, "after": 0.50,
    "totals": {"films": 94, "before": 25, "after": 17, "duplicatesBefore": 4,
               "duplicatesAfter": 1, "hitsBefore": 15, "hitsAfter": 15, "missed": 85},
    "splits": [
        {"name": "验证集", "films": 13, "targets": 12, "hits": 5,
         "wrongBefore": 6, "wrongAfter": 3, "duplicatesBefore": 1, "duplicatesAfter": 0},
        {"name": "历史留出集", "films": 12, "targets": 12, "hits": 3,
         "wrongBefore": 2, "wrongAfter": 1, "duplicatesBefore": 0, "duplicatesAfter": 0},
        {"name": "新增 69 张阳性片", "films": 69, "targets": 76, "hits": 7,
         "wrongBefore": 17, "wrongAfter": 13, "duplicatesBefore": 3, "duplicatesAfter": 1},
    ],
}

# research/three_vote/evening-consensus-audit.json stage 2/14/16 — see readme
EXPERIMENTS = [
    {"n": 1, "title": "未报警片的上限分析",
     "detail": "80 张 / 87 处病灶中严格漏检 71 处；先看未报警的片。这是知道答案后的上限，不是模型成绩。",
     "status": "info"},
    {"n": 2, "title": "共识方法内部比较",
     "detail": "80 张共同留出片（命中/错框）：V2 10/14，三票严格 16/14，A 14/6，静音残差共识 17/8。",
     "status": "info"},
    {"n": 3, "title": "真实像素复现",
     "detail": "真实像素复现一致，但仍依赖每折专用权重与阈值。",
     "status": "info"},
    {"n": 4, "title": "固定推理入口测量",
     "detail": "固定推理入口可运行；与 V2 命中和错框数持平。",
     "status": "info"},
    {"n": 5, "title": "640→768 双尺度复核",
     "detail": "三个种子（42/43/44）都丢失受保护小灶，未进入留出评估。",
     "status": "stop"},
    {"n": 6, "title": "训练期局部裁切增强",
     "detail": "候选覆盖增加，但错框也增加 → 终止。",
     "status": "stop"},
    {"n": 7, "title": "阴性片难例加权",
     "detail": "共同验证片少 1 个错框，也少命中 1 处小灶；完整验证折错框不降 → 终止。",
     "status": "stop"},
    {"n": 8, "title": "YOLO11s 加 P2 小目标头（单折）",
     "detail": "17 张共同验证片：命中 1→3，错框 0→0 → 要求独立验证折复现。",
     "status": "watch"},
    {"n": 9, "title": "P2 再跑两折复现",
     "detail": "61 张：命中 14→9，错框 12→6，受保护 V2 历史命中 9→5 → 拒绝。",
     "status": "reject"},
    {"n": 10, "title": "冻结 RAD-DINO 局部 / 上下文对比打分",
     "detail": "A 15/5，置信稳定 15/8，视觉融合 15/7 → 没有优于 A。",
     "status": "reject"},
    {"n": 11, "title": "内外折 group 候选 + 外层分类器",
     "detail": "strict 池已达几何上限（A 5/0，上限 5，小灶上限 0）→ 不再重打分这个池。",
     "status": "reject"},
    {"n": 12, "title": "YOLO 漏检拆解 + 固定模板",
     "detail": "157 个内部病灶中 YOLO 命中 34，其中 34 个其实已框到位置但分数太低；固定模板 36/157 → 拒绝模板。",
     "status": "info"},
    {"n": 13, "title": "Faster R-CNN 细长锚框",
     "detail": "初始覆盖改善（0→1）没有在推理中保留：细长小灶实际命中 0→0 → 拒绝。",
     "status": "reject"},
    {"n": 14, "title": "Faster R-CNN 打分链路追踪",
     "detail": "30 张验证 / 32 处病灶：RPN 覆盖 27 → 分数>0.01 18 → NMS 17 → 最终门槛 0.90 只剩 4。打分排序是主要瓶颈。",
     "status": "info"},
    {"n": 15, "title": "Faster R-CNN 硬 / 软 ROI 打分头",
     "detail": "hard 5/12，soft 2/2，A 2/1，V2 2/2 → 拒绝机制试点。",
     "status": "reject"},
    {"n": 16, "title": "5 折 × 3 种子扩充训练",
     "detail": "80 张共同验证片：V2 10/14；扩充种子 42/43/44 命中 14/8/19、错框 8/7/13；每个种子丢 1–2 处原历史命中 → 不替换 V2。",
     "status": "reject"},
]

SOURCES = [
    {"path": "docs/evaluation.md", "label": "当前已公布指标",
     "note": "DINOv2 筛查、V2 定位、NMS 0.70→0.50 对照、腕关节。"},
    {"path": "research/three_vote/README.md", "label": "三票共识 + RAD-DINO 修框汇总",
     "note": "80 张共同留出片、框精确率、逐折门槛与结论。"},
    {"path": "research/three_vote/benchmark.json", "label": "逐折评测数据",
     "note": "四个阶段的观察值、逐折门槛、配对重抽样。"},
    {"path": "research/three_vote/evening-consensus-audit.json", "label": "16 轮专项实验原始审计",
     "note": "阶段 1–16 的假设、覆盖计数、决策记录。"},
    {"path": "training/retrain/README.md", "label": "重训规范与分组",
     "note": "5 折 × 种子 42/43/44、134 个保守分组、验证规则。"},
    {"path": "training/data/README.md", "label": "腕关节 500 次五折稳定性",
     "note": "AUC 0.619 / 0.623、逐折范围 0.308–0.917。"},
    {"path": "scripts/evaluate_models.py", "label": "复算脚本",
     "note": "V2 / V3 定位复算；加 --compare-nms 复算去重前后。"},
]


def report():
    benchmark = _load("research/three_vote/benchmark.json")
    audit = _load("research/three_vote/evening-consensus-audit.json")

    observed = benchmark["observed"]["stages"]
    labels = {
        "v2": "V2（现役）",
        "strict": "三票一致补框",
        "moved": "RAD-DINO 修框（过滤前）",
        "repaired": "修框 + 质量过滤",
    }
    consensus = []
    for key in ("v2", "strict", "moved", "repaired"):
        stage = observed[key]
        denom = stage["tp"] + stage["fp"]
        consensus.append({
            "key": key, "label": labels[key],
            "hits": stage["tp"], "missed": stage["fn"], "wrong": stage["fp"],
            "duplicates": stage["duplicates"], "smallHits": stage["small_tp"],
            "historicalHits": stage["historical_tp"],
            "precision": (stage["tp"] / denom) if denom else None,
            "negativeAlerts": stage["negative_alerts"],
        })

    residual = audit["stages"]["2"]["models"]["residual"]
    gates = benchmark["gates"]
    gate_labels = {
        "validation_budget": "验证集错框预算", "point": "点估计提升",
        "interval": "配对区间下界 > 0", "protected": "原历史命中全部保留",
        "internal_gate": "内部验收",
    }
    stage16 = audit["stages"]["16"]
    common = stage16["common_validation"]

    return {
        "updated": "2026-12-22",
        "disclaimer": "研究复评数据：样本被反复使用，没有独立外部盲测；不能当作临床性能或对新病例的预期。",
        "screening": SCREENING,
        "nms": NMS,
        "v3": {
            "single": {
                "val": V3_SINGLE["val"], "test": V3_SINGLE["test"],
                "note": "V3 仍用旧去重门槛 IoU 0.70，现役 V2 已收紧到 0.50。错框数含重复框；匹配 IoU ≥ 0.50。",
            },
            "retrain": {
                "commonImages": common["images"], "commonTargets": common["targets"],
                "folds": 5, "seeds": [42, 43, 44],
                "v2": {"hits": common["v2"][0], "wrong": common["v2"][1], "protected": common["v2"][2]},
                "runs": [
                    {"seed": 42, "hits": common["expanded_seed42"][0], "wrong": common["expanded_seed42"][1],
                     "protected": common["expanded_seed42"][2]},
                    {"seed": 43, "hits": common["expanded_seed43"][0], "wrong": common["expanded_seed43"][1],
                     "protected": common["expanded_seed43"][2]},
                    {"seed": 44, "hits": common["expanded_seed44"][0], "wrong": common["expanded_seed44"][1],
                     "protected": common["expanded_seed44"][2]},
                ],
                "oldRecallPct": stage16["expanded_old_recall_pct"],
                "newRecallPct": stage16["expanded_new_recall_pct"],
                "standardizedNewRecallPct": stage16["expanded_new_recall_standardized_to_old_size_mix_pct"],
                "gapPp": stage16["unexplained_gap_after_size_standardization_pp"],
                "medianAreaOldPct": audit["stages"]["12"]["historical"]["median_box_area_percent"],
                "medianAreaNewPct": audit["stages"]["12"]["new"]["median_box_area_percent"],
                "note": "5 折 × 3 种子，仅验证折（30 张训练记录）；同一批片不算三倍样本。",
            },
        },
        "threeVote": {
            "cohort": {"images": benchmark["images"], "groups": benchmark["proxy_groups"],
                       "targets": benchmark["targets"], "small": benchmark["small"],
                       "negatives": benchmark["negative_images"],
                       "newSourceNegatives": benchmark["new_source_negative_images"]},
            "stages": consensus,
            "residual": {"hits": residual["tp"], "wrong": residual["fp"],
                         "smallHits": residual["small_tp"],
                         "historicalHits": residual["V2_historical_preserved"]},
            "gates": [{"key": k, "label": gate_labels[k], "pass": bool(v)} for k, v in gates.items()],
            "folds": benchmark["folds"],
            "paired": benchmark["paired_95pct"],
            "status": benchmark["status"],
        },
        "experiments": EXPERIMENTS,
        "wrist": {
            "films": 69, "positive": 5, "negative": 63, "other": 1, "evaluable": 68,
            "aucDino": 0.619, "aucProjection": 0.623, "aucMin": 0.308, "aucMax": 0.917,
            "repeats": 500,
        },
        "sources": SOURCES,
        "verification": {
            "nms": "scripts/evaluate_models.py --compare-nms 复算：94 张，误报 25→17，重复 4→1，命中 15→15。",
            "v3": "scripts/evaluate_models.py 复算：V3 验证 4 命中 / 9 错框；历史留出 3 命中 / 2 错框。",
        },
    }

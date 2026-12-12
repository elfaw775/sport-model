# 运动马 X 线训练数据 · 2026-12-12

本轮球节骨折检测请用 [sporthorse_v3.zip](sporthorse_v3.zip)。[carpus_v1.zip](carpus_v1.zip) 单独用于腕关节新骨生成。两个任务的类别 0 含义不同，请分别加载。[逐片索引](index_20261212.tsv) 可直接查找全部 236 条记录，含 225 张公开影像和 11 条仅保留索引的记录。

## 准备数据

在仓库根目录执行，只需 Python 标准库。原有 v1、v2 和模型权重均保留。

```bash
python3 training/data/prepare_20261212.py
```

- 默认输出到 `work/datasets/20261212/`。只准备骨折集可加 `--dataset sporthorse_v3`。指定其他目录可加 `--out /path/to/datasets`。
- 脚本检查压缩包和逐片 SHA-256、重复文件、图像与标签配对、类别、框边界及各组数量。再次执行会核对已有文件，发现改动会停止并保留改动。
- 每个包都包含 `data.yaml`、`images/`、`labels/`、`review/`、原始 COCO 标注 `annotations/`、来源表 `source_manifest.tsv` 和划分表 `split_manifest.tsv`。训练只读取 YAML 指定的目录。原始文件名有空格，按清单精确匹配。

## 球节骨折 · sporthorse_v3

| 分组 | 图像 | 阳性 | 阴性 | 骨折框 |
| --- | ---: | ---: | ---: | ---: |
| train | 128 | 117 | 11 | 133 |
| val | 13 | 10 | 3 | 12 |
| test | 12 | 10 | 2 | 12 |
| 合计 | 153 | 137 | 16 | 157 |

- 沿用 v2 全部 84 张的原划分。骨折 1（CVAT 2692865）有 68 张阳性、81 个框，另有 16 张历史健康片，配空 TXT。根据原始 COCO 重新计算旋转框。
- 骨折 2（CVAT 2709606）的 83 张新片中，69 张复核明确、共 76 个框，全部追加到 train。项目方确认与旧版验证和测试组无同马重叠。数量按图像统计，存在同一编号的不同体位。调参用 val，test 留到方案确定后评估。
- 编号 140、143、150 的 3 张疑似片共 5 个框，仅放在 `review/uncertain/` 和 COCO 中。另 11 张在 CVAT 导出中找不到，部分带有病例文字，公开版只留索引（`withheld`）。两组均不作阴性样本。
- YOLO 检测标签每行是 `0 cx cy w h`，坐标按图像宽高归一化。类别 0 为 `lesion`，仅指明确骨折。按 [coco2yolo.py](../scripts/coco2yolo.py) 的几何规则绕中心旋转四角、取轴对齐外接矩形并裁至图像内。过滤两次任务共 43 个部位标记。

### 启动骨折训练

下面是一个独立训练示例。已用 Python 3.12 和 Ultralytics 8.4.215 逐片验证数据加载。第一次运行需能下载官方 YOLO11s 权重，离线时把 `model` 改为本地 COCO 预训练权重路径。

```bash
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install ultralytics==8.4.215 numpy==1.26.4 opencv-python==4.11.0.86 PyYAML==6.0.3
yolo detect train model=yolo11s.pt data=work/datasets/20261212/sporthorse_v3/data.yaml \
  imgsz=960 epochs=12 batch=4 seed=42 workers=0 freeze=10 \
  mosaic=0 fliplr=0 flipud=0 hsv_h=0 hsv_s=0 hsv_v=0 \
  project="$PWD/work/runs" name=sporthorse_v3
```

沿用仓库的 [对照实验脚本](../scripts/train_yolo_comparison.py) 时，显式传入 `--data work/datasets/20261212/sporthorse_v3/data.yaml`、`--weights` 和新的 `--output`。该脚本会在训练后导出验证和测试预测。旧的 `prepare_comparison.py` 只生成 84 张历史数据。

## 腕关节新骨生成 · carpus_v1

选用 CVAT 2815800 对应的无病例报告版 69 张原片。类别 0 为 `new_bone_formation`。目前只有 5 张明确新骨生成片，5 个框，均在 train。`review/other/` 收纳 1 张「其他」，`review/unlabeled/` 收纳 63 张无框片。两者均未生成训练标签。

当前可检查数据加载和框位置。尚无独立验证集、测试集和已确认阴性片，`val` 留空。正式训练前先补标、复核阴性，按马匹划分出独立验证和测试组，再更新 YAML。请勿用这 5 张训练片评估泛化表现。

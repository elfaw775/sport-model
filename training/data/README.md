# 运动马 X 线训练数据 · 2026-12-12

**当前 CUDA 实验**　请按 [YOLO 与 DINO 重训指南](../retrain/README.md) 加载 [五折分组](../retrain/folds.tsv)。下表记录压缩包原始划分，保留用于历史复现。

球节骨折检测请用 [sporthorse_v3.zip](sporthorse_v3.zip)。[carpus_v1.zip](carpus_v1.zip) 单独用于腕关节新骨生成。两个任务的类别 0 含义不同，请分别加载。[逐片索引](index_20261212.tsv) 可直接查找全部 236 条记录，含 225 张公开影像和 11 条仅保留索引的记录。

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
- 骨折 2（CVAT 2709606）的 83 张新片中，69 张复核明确、共 76 个框，全部追加到 train。原记录称与旧版验证和测试组无同马重叠，但复核发现疑似同源片，当前实验已合组。数量按图像统计，存在同一编号的不同体位。调参用 val，test 留到方案确定后评估。
- 编号 140、143、150 的 3 张疑似片共 5 个框，仅放在 `review/uncertain/` 和 COCO 中。另 11 张在 CVAT 导出中找不到，部分带有病例文字，公开版只留索引（`withheld`）。两组均不作阴性样本。
- YOLO 检测标签每行是 `0 cx cy w h`，坐标按图像宽高归一化。类别 0 为 `lesion`，仅指明确骨折。按 [coco2yolo.py](../scripts/coco2yolo.py) 的几何规则绕中心旋转四角、取轴对齐外接矩形并裁至图像内。过滤两次任务共 43 个部位标记。

### 启动骨折训练

下列单次实验仅用于复现原划分。新增片的效果请用 [成对五折](../retrain/README.md) 核对。

下面是 960 像素输入的独立对照示例。工作台的 V2 与实验版 V3 定位器均使用 640 像素输入。为避免与后端依赖冲突，训练使用独立环境。已用 Python 3.12 和 Ultralytics 8.4.215 逐片验证数据加载。第一次运行需能下载官方 YOLO11s 权重，离线时把 `model` 改为本地 COCO 预训练权重路径。

```bash
python3.12 -m venv work/venvs/yolo
source work/venvs/yolo/bin/activate
python -m pip install ultralytics==8.4.215 numpy==1.26.4 opencv-python==4.11.0.86 PyYAML==6.0.3
yolo detect train model=yolo11s.pt data=work/datasets/20261212/sporthorse_v3/data.yaml \
  imgsz=960 epochs=12 batch=4 seed=42 workers=0 freeze=10 \
  mosaic=0 fliplr=0 flipud=0 hsv_h=0 hsv_s=0 hsv_v=0 \
  project="$PWD/work/runs" name=sporthorse_v3
```

在 Apple Silicon 上可为训练命令加 `device=mps`，在已安装 CUDA 版 PyTorch 的 RTX 4070 上用 `device=0`。在训练环境执行 `python -c "import torch; print(torch.backends.mps.is_available(), torch.cuda.is_available())"` 可查看两种后端是否可用。

沿用仓库的 [对照实验脚本](../scripts/train_yolo_comparison.py) 时，显式传入 `--data work/datasets/20261212/sporthorse_v3/data.yaml`、`--weights` 和新的 `--output`。该脚本会在训练后导出验证和测试预测。旧的 `prepare_comparison.py` 只生成 84 张历史数据。

## 腕关节新骨生成 · carpus_v1

CVAT 任务 2815800 共导出 69 张。5 张明确新骨生成，共 5 个框。项目方于 2026-12-12 确认这批片中原先无框的 63 张均为无病变。17-LF-DP 标为「其他」，单独保存在 `review/other/`，不参加二分类。确认仅适用于此归档中的 63 个文件，其他任务仍按各自的复核记录处理。

运行 `python3 training/data/prepare_20261212.py --dataset carpus_v1`，读取原始压缩包并核对任务号、图像 ID、逐片索引和哈希。输出到 `work/datasets/20261212/carpus_v1_confirmed/`，旧目录和压缩包原样保留。逐片索引列出的是准备后的相对路径。原包中的 `review/unlabeled/` 只记录导出时的文件分组。脚本将这 63 张放入 `images/train/`，逐一生成空的 YOLO 标签文件并更新两份清单。请使用新目录里的 `data.yaml` 和清单。

| 投照方向（按片名） | 新骨生成 | 无病变 |
| --- | ---: | ---: |
| 正位 DP | 3 | 12 |
| 侧位 LM 或 ML | 1 | 24 |
| 斜位 | 1 | 27 |
| 合计 | 5 | 63 |

`train` 是 68 张可用于建模的影像池，尚无独立验证及测试集。未提供马匹 ID，无法保证按马分组。7、12、15 号文件名含 RH，保留已确认的阴性结果，肢别和检查部位仍需核对。

### 腕关节整片筛查试验

在安装了 [后端依赖](../../backend/requirements.txt) 的 Python 3.12 环境中执行以下命令。默认结果为 `work/carpus-probe/summary.json` 和两份逐片 CSV，追加的稳定性分析单独写入 `stability.json`。

```bash
python -m pip install onnx==1.23.2
python training/scripts/evaluate_carpus_probe.py
python training/scripts/evaluate_carpus_probe.py --stability
python -m unittest training.tests.test_carpus_data training.tests.test_carpus_probe
```

脚本移除球节分类头，使用冻结的 DINOv2 Small 特征，每折只在训练片上拟合分类器。投照方向对照组只根据训练片中各方向的阳性比例排序。两者使用相同的五折划分，每折仅有 1 张阳性留出。

| 影像范围 | DINOv2 平均折内 AUC | 仅投照方向平均折内 AUC |
| --- | ---: | ---: |
| 68 张 | 0.628 | 0.597 |
| 排除 3 张 RH 后的 65 张 | 0.620 | 0.600 |

五折中 DINOv2 的 AUC 从 0.308 到 0.917，波动很大。该试验仅比较整片排序，无法证明病灶定位效果或对新马的泛化能力。目前保持腕关节临床入口关闭。

### 结果会随划分改变多少？

同一批 5 张阳性、63 张阴性，即使把所有片都判为阴性，准确率也有 63/68（92.6%），阳性召回率却是 0。这里主要比较阳性片能否排在阴性片之前。

| [稳定性分析](../scripts/evaluate_carpus_probe.py) | 冻结 DINOv2 特征 | 仅用投照方向 |
| --- | ---: | ---: |
| 种子 0–499，各做一次分层五折，平均折内 AUC | 0.619 | 0.623 |
| 排除 3 张 RH，按同样方法复测 | 0.624 | 0.619 |

DINOv2 在 500 次划分中有 229 次严格胜过方向对照。再逐对留出 1 张阳性和 1 张阴性，每次用其余影像重新拟合，315 对中排对 195 对。只比较相同投照方向，87 对中排对 49 对。排除 3 张 RH 后，分别为 187/300 和 47/84。重复划分和配对都复用了同一批片，不能当作新增独立样本。这些结果仍不足以为腕部筛查选择可靠门槛，也没有验证病灶框。

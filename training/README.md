# 马球节病变检测 · 训练归档

> **2026-12-12 更新**　[本轮训练数据与启动命令](data/README.md) · [逐片索引](data/index_20261212.tsv)
>
> 在仓库根目录运行 `python3 training/data/prepare_20261212.py`。球节骨折 v3 共 153 张，训练、验证、测试分别为 128、13、12 张。腕关节原片 69 张，5 张新骨生成，63 张经项目方确认为无病变，1 张其他病变单列。请使用脚本生成的 `carpus_v1_confirmed`，原始压缩包保持不变。下文保留历史实验与指标。

## 从哪里开始

| 目标 | 入口 |
| --- | --- |
| 校验输入、分别准备两个关节的数据 | [十二月数据说明](data/README.md) · [逐片索引](data/index_20261212.tsv) |
| 比较球节定位器与整片筛查 | 启用后端环境，在仓库根运行 `python scripts/evaluate_models.py`。[评测口径与结果](../docs/evaluation.md) |
| 复核投照建议 | [训练脚本](scripts/train-projection.mjs) 文件头给出依赖和 `--check` 命令。只按文件名生成弱标签，测试时分别报告自动覆盖数和一致数。 |
| 检查腕部结果稳定性 | [整片排序实验](data/README.md#腕关节整片筛查试验) |
| 对照工作台实际运行的版本 | [推理说明](docs/使用说明.md) · [部署模型注册表](../backend/models/registry.py) · [共用界面](../frontend/static/) |

本目录中的 `models/*.pt` 属于早期训练存档。工作台加载 [backend/models/](../backend/models/) 中校验过的 ONNX。旧版 Next.js 工具保留在 [legacy/](https://elfaw775.github.io/sport-model/legacy/)。训练、离线实验和工作台服务各用独立环境，尤其要分开训练依赖的 NumPy 1.x 与服务依赖的 NumPy 2.x。

## 历史研究

[84 张马片的整片判断与交叉验证](../image-study/README.md)记录了七种 Hugging Face 视觉模型与 YOLO 的逐片对照、原训练片复测，以及哪些影像线索可能影响判断。

RTX 4070 Laptop 的 [RF-DETR Small 对照实验](docs/rfdetr-cuda.md)复用修正后的框和历史病例划分，同时评估归档 YOLO11s 与重训的 YOLO11s。它是训练侧实验，不更换网页推理权重。

[Qwen3-VL-2B 对照实验](results/qwen3-vl-2b-2026-11-18/README.md)比较了直接读片、59 张训练片上的 QLoRA 微调和冻结视觉特征训练，包含两个数据分组的整片判断、病灶定位、尺寸对照以及全部留出片的框叠图。

[多款视觉模型的马片实测](results/vision-model-scale-2026-11-18/README.md)在相同划分上比较 Qwen 2B 至 9B、MiMo 和 DeepSeek，记录每款模型框中的病灶、误报、人工标注样本上的微调结果及本机资源用量。

从一张片的两个候选框入手，了解标签修正、数据划分、腕片迁移训练、阈值选择，以及本期保留 YOLO11s 的原因。[从 84 张马片到工作台中的病灶框](results/yolo-family-2026-11-19/README.md)

## 标签转换版本（2026-11-18）

历史 v1/v2 的转换器忽略了 CVAT 的 `attributes.rotation`。当前转换器将四个顶点绕矩形中心旋转，取轴对齐外接矩形，最后裁剪到图像边界。已发布的 v1/v2 标签、模型和下文历史指标按原版本保留。修正标签后的实验分别记录在 [640 像素 YOLO 与 Faster R-CNN 对照](results/comparison-2026-11-18/README.md) 和 [960 像素 YOLO 重训](results/yolo11s-960-2026-11-18/README.md)。

从仓库根目录运行下面的命令，在独立目录生成待核对的标签（只需 Python 标准库）：

```bash
python3 training/scripts/coco2yolo.py training/source/coco/instances_default.json \
  --out work/labels-qa/rotation-aware --keep 病变
```

当前原始 COCO 生成 68 份标签、81 个病变框（66 个带非零角度），过滤 29 个部位标记，1 个外接矩形需要裁剪，未丢弃病变框。例：`45-正位.txt` 输出 `0 0.365307 0.569137 0.198325 0.441708`，对应像素坐标（左、上、右、下）约为（43.38、117.02、75.71、265.44）。复核原图上的框后，再沿用既有病例划分在新目录准备训练集。

---

## 归档目录与十二月入口

| 路径 | 内容 |
| --- | --- |
| [data/](data/) | `sporthorse/` 为早期 68 张，`sporthorse_v2/` 为 84 张。十二月新增两份独立压缩包与校验脚本，解压到仓库根目录下的 `work/datasets/20261212/`。 |
| [source/coco/](source/coco/) | 最早的 CVAT 骨折 1 原始标注。旧 `cvat_yolo_export/` 标注不全，保留作历史对照。 |
| [scripts/](scripts/) | 转换、划分、训练、评估与实验代码。 |
| [models/](models/) · [results/](results/) | 历史权重、训练曲线、评估与实验报告。 |
| [docs/](docs/) | 推理指南、初版训练记录、模型选型与 GPU 对照。 |

## 早期骨折数据

- CVAT 骨折 1 共 68 张阳性片、81 个病变框和 29 个部位标记。训练只保留病变框。早期 v1 按图分为 48 / 10 / 10 张。其测试目录中的 `24-LH-侧位_副本.jpg` 与同名原图完全重复，计数以 [v1 划分清单](data/sporthorse/split_manifest.tsv) 为准。
- 早期 v2 加入 16 张阴性，分为 59 / 13 / 12 张。团队曾说明病例相互独立，仓库内缺少足以复核的完整马匹 ID。十二月同一编号可含多个体位，统计单位统一为影像。

## v1 三组实验对比

同数据同拆分，只改「预训练模型 + 是否冻结骨干」：

| 实验 | 权重文件 | 最佳 epoch | val mAP50 | test mAP50 | test P | test R |
|---|---|---|---|---|---|---|
| yolo11n 全量微调（基线） | `yolo11n_baseline_best.pt` | 49 | 0.162 | 0.0077 | 0.0015 | 0.333 |
| yolo11n + `freeze=10` | `yolo11n_freeze10_best.pt` | 71 | 0.199 | 0.0214 | 0.092 | 0.083 |
| **yolo11s + `freeze=10`** | `yolo11s_freeze10_best.pt` | 93 | **0.211** | **0.089** | 0.138 | 0.25 |


---

## v2：加入健康马负样本（2026-11-04）

在 v1 的 68 张骨折片基础上，加入 **16 张健康马 X 光片**（全部无标注 → 空 label 作背景），
重新拆分为 train 59 / val 13 / test 12，训练 4 组模型：

| 实验 | 初始化 | val mAP50 | test mAP50 | test mAP50-95 | 权重 |
|---|---|---|---|---|---|
| yolo11s warm | v1 最佳模型 | 0.176 | 0.105 | 0.0335 | `runs/horse/lesion_v2_yolo11s_warm` |
| **yolo11s fresh** | COCO | 0.149 | **0.121** | **0.0545** | `models/yolo11s_fresh_v2_best.pt` |
| yolo11n warm | v1 最佳模型 | 0.176 | 0.026 | 0.0083 | — |
| yolo11n fresh | COCO | 0.230 | 0.0536 | 0.0275 | `models/yolo11n_fresh_v2_best.pt` |

这次比较中，COCO 初始化的 YOLO11s 在 12 张测试片上的 mAP50 高于从 v1 微调的版本。分数门槛 0.15 时前者有 9 个误报框。少量测试片不足以判断不同初始化策略在新马匹上的效果。

旧版 Next.js 查看器据此提供两个模型，位于 [public/models/](../frontend/legacy/public/models/) 下。
`model-fast.onnx`（yolo11n，10MB，默认）和 `model-accurate.onnx`（yolo11s，36MB）。

> int8 量化试过：动态量化检测数从 4 掉到 1，静态量化（`quantize_onnx.py`，带校准）mAP 直接归零，
> 因此旧版使用 fp32。

## 复核与重放

- 早期 v1 的 `yolo11s + freeze=10` 在 10 张历史测试片的 12 处病灶上，分数 ≥ 0.10 时命中 2 处，误报 12 框，漏 10 处。详见[历史参数和复核步骤](docs/训练指南.md)。
- 当年的数据清单含原机器绝对路径，重放时复制到 `work/` 并重新生成本机路径，保留原始数据及快照。已导出的 ONNX 和训练时 PT 可能有轻微分数差，发布验证使用实际运行的 ONNX。
- 每次实验保留阈值、划分、预处理、随机种子和设备记录。Apple MPS 即使指定种子也可能产生微小数值差异。历史测试集已多次用于比较，后续调参使用验证集。

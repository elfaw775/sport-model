# 球节骨折 · Windows CUDA 重训

**目标**　分别验证加进 69 张阳性片后，YOLO11s 能否在相同误报预算下多命中病灶，DINOv2 能否多提示阳性片并减少阴性片误报。线上继续使用 V2。下列命令只写入本机 `work/`。

[固定分组](folds.tsv) · [原始数据](../data/sporthorse_v3.zip) · [来源与排除规则](../data/README.md) · [评估代码](metrics.py) · [工作台指标](../../docs/evaluation.md)

## 1. 在枪神 7 上准备

从 `elfaw775/sport-model` 的最新 `main` 开始。已有仓库先确认本地改动并安全更新。首次下载可在 Windows PowerShell 中使用短路径，按需检出训练依赖。

```powershell
git clone --filter=blob:none --sparse https://github.com/elfaw775/sport-model.git
Set-Location sport-model
git sparse-checkout set backend training/data training/scripts training/retrain training/tests
```

以下都在仓库根目录执行。使用 64 位 Python 3.12 的独立环境。先检查 NVIDIA 驱动是否可用。每条命令成功后再执行下一条。

```powershell
nvidia-smi
py -3.12 -m venv work/venvs/fetlock-cuda
$py = ".\work\venvs\fetlock-cuda\Scripts\python.exe"
& $py -m pip install --upgrade pip
& $py -m pip install torch==2.9.1 torchvision==0.24.1 --index-url https://download.pytorch.org/whl/cu128
& $py -m pip install --only-binary=:all: -r training/retrain/requirements.txt
& $py -m pip check
& $py -m training.retrain prepare --fetch
& $py -m unittest training.tests.test_retrain
```

- `prepare` 校验压缩包、图片、标签、分组、DINOv2 权重，不训练。应读到 **153 张、134 组、157 个框**。原始数据包中的 `v3` 是数据快照名，训练不会读取 V3 检测器。
- `--fetch` 仅在缺少初始权重时下载 [YOLO11s COCO](https://github.com/ultralytics/assets/releases/download/v8.3.0/yolo11s.pt)，路径为 `work/model-comparison/pretrained/yolo11s.pt`。SHA-256 必须是 `85a76fe86dd8afe384648546b56a7a78580c7cb7b404fc595f97969322d502d5`。离线时可复用同哈希文件。
- 不要混装后端依赖。此环境使用 `onnxruntime-gpu`，并从 PyTorch 加载 CUDA 与 cuDNN。启动训练会检查显卡，YOLO 检查 torchvision 的 CUDA 算子，DINOv2 检查实际启用的推理后端。参见 [PyTorch 安装表](https://pytorch.org/get-started/previous-versions/) 和 [ONNX Runtime CUDA 说明](https://onnxruntime.ai/docs/execution-providers/CUDA-ExecutionProvider.html)。

## 2. 先试跑，再做成对比较

```powershell
& $py -m training.retrain smoke
& $py -m training.retrain cv
```

**试跑**　在第 0 折的扩充组跑一次分类头拟合和一轮 YOLO，使用验证片检验 ONNX 导出一致性，不读该折的测试预测。失败先定位问题，成功后再运行 `cv`。试跑不计入成绩。

**正式对照**　两个方案只改变参与拟合的影像范围。用相同的验证、测试分组与初始化，比较每个种子下的差值。两组均有相同的历史阴性片。固定轮数时扩充组训练步数更多，结果反映这套训练方案的整体变化。

| 项目 | 配置 |
| --- | --- |
| baseline | 仅历史训练组，来源为 68 张阳性、16 张阴性 |
| expanded | 同一批历史训练片加本折允许使用的新增阳性片 |
| 外层五折 | 第 i 组测试，下一组验证（4 后回到 0），其余三组拟合。每张片每个种子仅测试一次 |
| YOLO11s | 两组 × 五折 × 种子 42、43、44。每次从同一 COCO 权重训练 12 轮，640 输入，冻结前 10 层，AdamW，取最后一轮 |
| DINOv2 Small | 两组 × 五折。校验原 ONNX，移除旧分类头与标准化参数，冻结编码器，在 CUDA 上提取 768 维特征。每折仅用训练片重新标准化，以类别平衡的逻辑回归拟合新分类头。零初始化和确定性求解无需重复随机种子 |

原包保留 128/13/12 的历史划分。**本次五折重分组**依照 [folds.tsv](folds.tsv)，原片路径中的 train、val、test 仅用于定位文件。同编号跨来源保守合并，疑似同源的 32/48、29/148 号以及可能同次采集的 1/2 号分别合组。生成清单时兼顾来源、体位、框数和每组阴性片数量。每折 30–31 张，含 3–4 张阴性片。没有完整马匹 ID，134 个分组不代表 134 匹已确认独立的马。排除 3 张疑似、11 条仅索引记录和全部腕关节数据。

## 3. 看结果与恢复

每个模型的 `work/retrain/fetlock-153/<yolo 或 dino>/` 下有 `summary.md`、`summary.json` 和分折目录。每个 `complete.json` 记录训练、验证、测试影像的 SHA 前缀、环境、程序版本摘要与产物哈希。它指向实际的 `result.json`、权重与逐片预测。用 [folds.tsv](folds.tsv) 的 SHA-256 前 16 位查回原片。

- **YOLO** 按 IoU ≥ 0.50 一对一匹配。报告当前固定分数 0.20 与验证集校准两种结果，去重 IoU 均为 0.50。校准仅在验证集平均每片误报框 ≤ 0.5 的候选中最大化命中数，平局优先更少误报。测试集实际误报仍须单列。小病灶指映射到 640 输入后短边小于 32 像素的参考框。重复误报指未再匹配到新病灶但与已命中标注 IoU ≥ 0.50 的候选。
- **DINOv2** 按片计数，仅按验证集平衡准确率选门槛。先看阴性片误报数，再看漏掉了多少阳性片。全部 16 张阴性片均来自历史来源，新增 69 张全为阳性，不能由此估算新来源误报率。注意图像尺寸或设备差异带来的偏差。
- **中断后** 重跑同一命令，校验通过的完整折会跳过，未完成的折从头另开目录。仅跑单项可追加 `--family yolo` 或 `--family dino`。若 YOLO 显存不足，给 smoke、cv 和 refit 都加 `--family yolo --batch 2 --tag fetlock-b2`，两组保持一致。改配方或代码后用新的 `--tag`，保留原结果。
- 正式报告只能使用成对的折外结果。同一批片不能因使用三个种子而算成三倍样本。对照组使用当前折划分重新训练，不能当作已上线 V2 的实测表现。

## 4. 生成本地候选

完成对应模型的完整对照后，可分别执行下列命令。若效果退步，保留实验结论，不应以全量拟合成绩宣传改进。

```powershell
& $py -m training.retrain refit --family yolo
& $py -m training.retrain refit --family dino
```

按固定方案在 153 张片上拟合。YOLO 固定种子 42，分数门槛 0.20。DINO 取扩充组五个验证门槛的中位数作为待核对的初值。脚本在 `refit/` 的运行目录写出 YOLO 的 `last.pt` 与 `locator.onnx`，或 DINO 的 `head.npz` 与 `screening.onnx`，并做三个来源的导出一致性检查。全量权重还没有独立测试成绩。所有候选留在 `work/`，不改模型注册表，不触发部署。

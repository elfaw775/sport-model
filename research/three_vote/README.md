# EQUIVISION · 球节定位研究预览

[English](README.en.md) · [汇总与逐折结果](benchmark.json) · [权重指纹与门槛](assets.json)

**仅供研究复现。现役 V2、整片筛查、工作台、部署均未改变。** 三票补框和后续修框都没有通过全部验收。这里没有可替换 V2 的单一权重，也没有临床诊断功能。

## 下载后能做什么

| 入口 | 功能 | 必需资产 |
|---|---|---|
| `geometry` | 对输入图运行 V2，展示五组独立的坐标修正、重叠估计和筛选结果 | 原仓库的 V2 ONNX、本目录的 15 个修框头、从微软获取的编码器 |
| `full` | 另跑三票补框与修框后的完整对照，五组分别输出 | 还需要原始实验中 15 个逐折 YOLO11s 检测器的本地权重，未随本分支分发 |
| `evaluate` | 在原数据上核对留出计数，仅输出汇总 | 完整对照资产及原仓库的训练数据和分组清单 |

本分支新增的模型资产只有从随机初始化训练的 15 个局部回归头。它们由冻结的 RAD-DINO 特征训练，按五折和 42、43、44 三个种子保存。每个头仅包含 10 个参数张量，已转换为无元数据的 Safetensors。没有新增影像、标注、逐片记录、预训练编码器或 YOLO 权重。公开入口不把训练片的结果当作新片推理。

同一张像素图会进入全部五组，不能输入折号、片号或来源来指定某个模型。五组各有自己的修框头与门槛，不合并成推荐答案。折外评估是在模型输出全部返回之后，单独取该片未参与训练和选门槛的那一组。不能用五组在已见过的影像上投票来声明提升。

## 内部证据

下表仅描述反复用于研究的 80 张共同留出片，含 87 处病灶、21 处小灶、77 个代理组。各行使用同一批片。采用原图 IoU ≥ 0.50 的一对一匹配，重复框计错。

| 阶段 | 命中 | 漏检 | 错框 | 框精确率 | 保住原历史病灶 | 小灶命中 |
|---|---:|---:|---:|---:|---:|---:|
| V2 | 10 | 77 | 14 | 41.7% | 3/3 | 1/21 |
| 保留 V2，三票一致再补框 | 16 | 71 | 14 | 53.3% | 3/3 | 4/21 |
| 移动 V2 框，过滤前的中间状态 | 17 | 70 | 13 | 56.7% | 2/3 | 4/21 |
| 移动并按验证门槛过滤 | 16 | 71 | 9 | 64.0% | 2/3 | 4/21 |

三票补框在第 0 折验证时有 7 个错框，预算为 3。修框路线在全部验证折守住了预算。原 12 个偏位框中，有 2 个新增命中、3 个被过滤，另有 7 个仍算错框。修框同时丢失 2 处原命中，其中一处历史病灶因框移偏而丢失，另一处因质量门槛而丢失。修框相对三票补框的净命中增量为 0。相对 V2 的配对重抽样结果为命中差 +6［0，12］、错框差 −5［−10，0］。命中差区间下界未大于 0，且原历史命中未全部保住。

三个输出在仅有的两张共同阴性片上都未报警。新增的 69 张全是阳性片，新增来源阴性误报率无法估计。定位框的精确率不能用作整片筛查正确率。详情见 [benchmark.json](benchmark.json)。这些数字不表示本下载包对新病例的预期表现。

## 运行

以下 PowerShell 命令从仓库根目录执行，使用独立 Python 3.12 环境和 NVIDIA GPU。需要完整签出的 `backend/models/yolo11s-fetlock-640.onnx`。几何检查不需要训练数据。运行前仅 `fetch_encoder` 需要访问指定的公开模型，后续推理离线进行。

```powershell
py -3.12 -m venv work/three-vote-env
$py = ".\work\three-vote-env\Scripts\python.exe"
& $py -m pip install torch==2.9.1 torchvision==0.24.1 --index-url https://download.pytorch.org/whl/cu128
& $py -m pip install -r research/three_vote/requirements.txt
& $py -m unittest -v research.three_vote.test_preview
$rad = ".\work\rad-dino"
& $py -m research.three_vote.fetch_encoder --rad-dir $rad
& $py -m research.three_vote.preview --mode geometry --rad-dir $rad --image ".\example.png"
```

将 `example.png` 换成自己的本地原方向 PNG 或 JPEG。输出是以原图像素为单位的 JSON。`score` 仍是原检测器分数，`predicted_overlap` 是几何重叠估计，两者都不能解释为骨折概率。已有编码器可用 `--verify-only` 离线核验。缺少 CUDA、权重或校验失败时直接报错。

如果持有原配套检测器档案，可执行完整复现。每个成员必须与 [assets.json](assets.json) 中的 SHA-256 完全相同。重新训练的文件不能随意替换。缺少档案时不会降级为几何检查或读取历史预测。

```powershell
& $py -m pip install -r training/retrain/requirements.txt
$cv = ".\work\retrain\fetlock-153\yolo\cv"
& $py -m research.three_vote.preview --mode full --rad-dir $rad --cv-root $cv --image ".\example.png"
& $py -m research.three_vote.evaluate --rad-dir $rad --cv-root $cv
```

## 规则与限制

1. 保留 V2 的 0.20 置信门槛和 0.50 NMS。每组有三个独立检测器。各成员先用局部特征修正自己的候选框，再按空间重合融合。新增框需通过组合门槛，且三份成员结果均在该位置过各自门槛。与 V2 框重合超过 0.50 的补框去掉。
2. 固定补框列表后，三个头分别估计 V2 框的中心位移及宽高对数变化。位移截断到 ±0.4，宽高截断到 ±0.7，统一乘 0.65 后求均值。只移动 V2 原框，保留其顺序。移动后不再做第二次去重，新增重复照计错框。
3. 在移动后的区域重新估计重叠质量，按三个头的均值过滤。仅用对应验证折选择质量门槛，要求 `13 × 错框数 ≤ 3 × 验证片数`。五折门槛依次为 0.70、0.50、0.60、0.20、0.50。评估不重设门槛。
4. 这批图已被多次研究。只有 2 张共同阴性，代理分组不等同于真实马匹编号。还需要按马匹隔离、同来源且包含复核阴性的新样本。

[微软 RAD-DINO 模型卡](https://huggingface.co/microsoft/rad-dino) 列出 MIT 许可并限定研究用途，不用于临床。编码器固定到 `110cbc18d5133582e320b43d53bf5c44e410c936`。本分支不重新分发该编码器或配套 YOLO 训练权重。使用外部模型前请核对 [Ultralytics 许可说明](https://www.ultralytics.com/blog/yolo-training-data-dataset-license)。本目录不修改[原仓库的许可状态](../../docs/development.md#许可)。

退出预览只需停止命令。未新增服务、路由、默认槽位、数据迁移或自动部署。

<h1><a href="https://elfaw775.github.io/sport-model/#new"><img src="docs/images/equivision-cover.png" alt="EQUIVISION · 运动马球节 X 线影像工作台，18 号正位片与 16 号侧位片" width="100%"></a></h1>

<a href="https://elfaw775.github.io/sport-model/#new"><img src="docs/images/open-workbench.svg" alt="在线试用 · Open the live workbench" width="148" height="46"></a> <a href="https://elfaw775.github.io/sport-model/static/examples.html"><img src="docs/images/open-reports.svg" alt="免登录示例报告 · Browse public case reports" width="148" height="46"></a>

[English](README.en.md) · [十二月数据](training/data/README.md) · [模型登记](backend/models/registry.py) · [团队试用](#团队试用) · [开发入口](#开发入口)

**EQUIVISION 是运动马 X 线阅片与复核工作台。** 一次检查可以上传多个体位。DINOv2 逐张提示整片是否可疑，YOLO11s 在每张片上标出候选区域。阅片人对照原片、补画标注并签署报告。模型用于研究与辅助阅片，结论由人工复核。

**先看一个容易误读的例子。** [75 号片](https://elfaw775.github.io/sport-model/static/examples.html#75)的整片筛查提示可疑，定位框却是 0 个。打开参考图层，可以看到两处人工标注。**零候选框、未分析、已确认无病变是三种不同状态。**

## 十二月工作台

| 项目 | 当前可用 | 数据与边界 |
| --- | --- | --- |
| 球节 × 骨折 | [默认 V2](https://elfaw775.github.io/sport-model/#new) · [试用研究版 V3](https://elfaw775.github.io/sport-model/?detector=v3#new) | V3 在原 84 张基础上增加 69 张明确骨折片，合计 153 张。切换版本仅改变定位器，整片筛查相同。 |
| 球节投照方向 | 上传时自动建议正位或侧位，可逐张修改 | 方向冲突或缺少可靠线索时手选。斜位与组合片只读取明确的文件名提示。 |
| 腕关节 × 新骨生成 | [离线研究](training/data/README.md#腕关节整片筛查试验)，未开放工作台诊断 | 5 张明确阳性、63 张确认无病变、1 张其他病变。缺少独立验证，球节模型不用于腕片。 |

**实时推理**　使用演示账号 `wangyiyi` 和密码 `wangyiyisportsHorse` 登录。进入「新建检查」，点击「选择体验样片」展开横向胶片条，选中 **16 号侧位片**，核对方向和质量，点击「用此样片新建检查」→「开始分析」。默认 V2 给出两个候选框。工作台会逐张运行模型，覆盖全部 84 张体验样片、随机抽片和自行上传的影像。登录页的雪场和新建检查页的冰晶可通过顶部开关暂停。

**下载慢时**　保留原浏览器的站点数据，从「待分析」打开原病例。模型清单随网页程序发布，分析时无需再单独下载清单。首次本机推理仍需约 141 MB 的模型和运行时。单个分片连续 15 秒没有收到数据会重试，最多尝试 3 次。准备阶段收到浏览器超时报错、连续 90 秒无响应或满 3 分钟仍未就绪时，工作台会重启线程并自动重试一次，优先复用已缓存的分片和断点。第二轮再超时会停止，保留原病例。手动停止和已开始的影像推理不会触发自动重试。也可在新建检查页或待分析病例中点「导入离线模型包」，选择团队提供的 `EQUIVISION-V2-V3.zip` 原文件，无需解压。工作台网页仍需联网。包内只有模型、推理运行时和许可文件，不含病例。

**[快速展示](https://elfaw775.github.io/sport-model/static/examples.html)**　独立只读页仅保留 [18 号](https://elfaw775.github.io/sport-model/static/examples.html#18) 和 [75 号](https://elfaw775.github.io/sport-model/static/examples.html#75) 的预计算报告。可对照参考框、切换 V2/V3 或在浏览器实测，不会创建或改写病例。在工作台分析这两张片仍会实时推理。旧病例保留原结果与来源。运行 `python scripts/build-example-reports.py --check` 可[复算展示报告](scripts/build-example-reports.py)。含 V3 的 Pages 构建会在 `work/` 生成离线模型包，ZIP 不随网站重复发布。

<details>
<summary><strong>逐片对照、签署与导出</strong></summary>

- 从 84 张历史样片中抽取体验片，或上传同次检查的 JPEG、PNG、WebP。每张最多 10 MiB。分析前上传的影像逐张处理，整组成功后一起保存。补片若在分析完成后加入，只作对照。
- 切换影像时同步查看对应的筛查分数、定位框和模型版本。支持并排阅片、调节亮度与对比度、缩放、距离和角度测量、矩形及四点标注。未标定距离显示像素值。
- 按整片提示和有无定位框筛选待复核病例，同一病例可符合多项条件。签署时保存当时的影像结果、报告、复核人和时间。签署后补片不改变已签报告。
- 下载可打印的 HTML 报告。每张片可按已有标注分别导出 AI、人工及合并图层，支持 PNG 和 CVAT COCO 1.0 数据包。

</details>

<details>
<summary><strong>查看 18 号正位片的原片、AI 框和参考框</strong></summary>

<a href="https://elfaw775.github.io/sport-model/static/examples.html#18">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/case-report-18.png">
    <img src="docs/images/case-18-layers.gif" alt="18 号正位 X 线片的图层演示：原片、AI 候选框和数据集参考框。" width="100%">
  </picture>
</a>

[打开 18 号报告 V2](https://elfaw775.github.io/sport-model/static/examples.html#18) · [对照 18 号 V3](https://elfaw775.github.io/sport-model/static/examples.html?detector=v3#18) · [查看静态截图](docs/images/case-report-18.png) · [对照 75 号报告](https://elfaw775.github.io/sport-model/static/examples.html#75)

</details>

## 如何读评测结果

| 评测对象 | 样本与方法 | 结果 |
| --- | --- | --- |
| 球节整片筛查 | 84 张历史片，五折，每张只计一次折外预测 | 68 张阳性检出 66，16 张阴性误报 0。按片名分组，正位检出 38/39、侧位 17/18、组合片 11/11。组合片无阴性。仅用图像高度也能判对 81/84，需防范采集条件造成的偏差。 |
| 球节整片筛查 | 12 月新增 69 张明确骨折片，直接运行原 DINOv2 | 提示 67 张，漏 2 张。全部为阳性，无法估计误报率。 |
| 球节定位 | 验证集 13 张、12 处病灶 | V2 命中 5 处、误报 6 框。V3 命中 4 处、误报 9 框。V2 继续作为默认版本。 |
| 球节定位 | 同一批历史留出片，12 张、12 处病灶 | V2、V3 均命中 3 处，误报 2 框，漏 9 处。框精确率 60%，病灶召回率 25%。 |
| 球节定位 | 12 月新增 69 张、76 处病灶 | V2 命中 7 处，误报 17 框，漏 69 处。V3 已用这些片训练，不能据此评估泛化。 |
| 腕部整片排序 | 在 5 张阳性、63 张阴性的同一组片上重复五折 500 次 | DINOv2 平均折内 AUC 0.619，单用投照方向 0.623。未显示稳定优势。 |
| 投照方向 | 按文件名弱标注，分别检查验证集和测试集 | 13 张验证片自动建议 10 张，12 张测试片建议 7 张。17 个建议均与文件名一致，另 8 张留待核对。 |

两个定位器统一采用分数 ≥ 0.20，候选框与标注框按 IoU ≥ 0.50 一对一匹配。**误报框数**按框计，**整片误报率**只在阴性片中计算。历史留出集已反复用于版本比较。部署版 DINOv2 用全部 84 张重新拟合，五折结果来自逐折独立拟合。以上均不能证明对新马匹或新设备的效果。

[评测脚本](scripts/evaluate_models.py) · [片高对照与分组](scripts/study-audit.mjs) · [逐片折外结果](image-study/published/cv84/three-model-oof.csv) · [整片研究](image-study/README.zh-CN.md) · [投照验证](training/scripts/train-projection.mjs) · [历史定位实验](training/results/yolo-family-2026-11-19/README.md)

### 下载、运行和定位的边界

2026-12-12 在同一台 Apple Silicon Mac 上分段测量。两条路径的计时范围不同，不能把耗时相除作为用户提速倍数。

| 测量范围 | 本次观察 | 复现方式 |
| --- | --- | --- |
| 原站冷下载与校验，两轮 | 23 号样片 91,722 字节，均约 1.07 秒。DINOv2、WASM、V2 定位器合计 141,164,061 字节，分别用时 27.09 和 23.53 秒。 | 完成下方含 V3 的 Pages 构建后执行 `node scripts/benchmark_pages.mjs`。会从原站下载约 141 MB，不计推理。 |
| 团队版上传至分析完成，含 SQLite 写入 | 临时病例库，6 张样片各 5 次。两轮热运行的中位数分别为 189 和 122 毫秒，P95 为 244 和 130 毫秒。仅本机 HTTP，不含登录、外网与渲染。 | 安装下方测试依赖后执行 `python scripts/benchmark_team.py`。用 `python scripts/benchmark_inference.py --threads 2 4 --rounds 6` 单测模型加载和推理。 |

**筛查压力测试**　`python scripts/probe_screening.py` 在部署版输入张量上用各标注框的均值覆盖对应区域，新增 69 张的二元判断均未改变。左右镜像位置对照改变了 1 张。打乱有效区域像素后，参与拟合的 16 张历史阴性全部触发提示。人工扰动不能估算真实误报率，也不能证明模型完全忽略病灶。整片分数不能用于跳过复核。

**定位瓶颈**　`python scripts/probe_localization.py` 在验证集设每片最多 0.5 个误报框的平均预算，两种方案都选到 0.20。对新增 76 处病灶，V2 原始候选在已知答案、忽略分数、去重前最多可一对一匹配 56 处。缩放后短边小于 32 像素的 20 处里仅 4 处有匹配候选。加入四个重叠切片后，理论上限升至 67 处，实际命中从 7 增至 8，误报框从 17 增至 43。该方案未上线。后续比较应在验证集固定每片误报框预算，同时报告留出集的实际误报框数与召回率。

## 开发入口

| 要改什么 | 从这里开始 |
| --- | --- |
| 工作台与动效 | [共用界面](backend/static/app.js) · [阅片器](backend/static/viewer.js) · [逐片结果](backend/static/study-results.js) · [步态](backend/static/winter-gait.js) · [页顶冰晶](backend/static/frost.js) |
| 模型版本与检查项目 | [注册表](backend/models/registry.py) · [筛查参数](backend/models/dinov2-fetlock-84.json) · [选择器](backend/static/model-picker.js) |
| Pages 浏览器版 | [启动](backend/pages/boot.js) · [病例与 IndexedDB](backend/pages/cases.js) · [批量分析](backend/pages/analysis.js) · [推理线程](backend/pages/inference.js) |
| FastAPI 服务版 | [接口与 SQLite](backend/app.py) · [批量分析](backend/analysis.py) · [后端测试](backend/tests/) |
| 数据、训练和复现 | [数据清单](training/data/index_20261212.tsv) · [校验及训练命令](training/data/README.md) · [训练归档](training/README.md) |
| 打包与发布 | [打包脚本](scripts/build-pages.py) · [GitHub Actions](.github/workflows/deploy.yml) · [旧版 Next.js 查看器](https://elfaw775.github.io/sport-model/legacy/) |

**存储范围**　Pages 版的原片、结果和病例只保存在当前浏览器的 IndexedDB。演示账号在同一浏览器内共享记录。FastAPI 版用 CPU 运行默认 V2，演示库默认位于 `var/cases.sqlite3`。多台设备须连接同一服务才能共享病例，浏览器记录不会自动同步过去。

**本地运行**　使用 Python 3.12。已有仓库可跳过克隆和切换目录两行。启动后打开[本地工作台](http://127.0.0.1:8765/#new)即可使用演示账号。

```bash
git clone https://github.com/elfaw775/sport-model.git
cd sport-model
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r backend/requirements.txt
python -m uvicorn backend.app:app --host 127.0.0.1 --port 8765
```

Windows PowerShell 建环境用 `py -3.12 -m venv .venv`，激活用 `.\.venv\Scripts\Activate.ps1`。上面的服务只监听本机。演示账号和 `SPORT_MODEL_DATA_DIR` 仅用于本地演示。

### 团队试用

一台主机运行 FastAPI，成员通过同一服务使用独立账号。原片、分析、标注、报告和账号都保存在该主机的 `team.sqlite3`。团队成员可以查看、修改和删除共享病例。报告分别记录草稿作者和签署人。遇到编辑冲突先复制未保存的内容，再刷新核对。

在已安装依赖的环境里执行以下命令。若演示服务正在运行，先结束它以释放端口。首次创建账号时按提示输入密码，至少 12 个字符。账号与签署姓名均需唯一。

```bash
export SPORT_MODEL_TEAM_DIR="$HOME/equivision-private"
python -m backend.team add reader01 "阅片人甲"
python -m backend.team add reviewer02 "复核人乙"
export SPORT_MODEL_ENABLE_V3=1
python -m uvicorn backend.app:app --host 127.0.0.1 --port 8765
```

- 每次启动都保留 `SPORT_MODEL_TEAM_DIR`，缺失该变量会启动独立的演示版。Windows PowerShell 用 `$env:SPORT_MODEL_TEAM_DIR = "$HOME/equivision-private"`。不需要实验版时省略 V3 开关。开启后仍默认 V2，每次检查可主动选用 V3。
- 使用 [成员命令](backend/team.py) 管理账号。例如 `python -m backend.team disable reader01` 会撤销登录并保留病例。另有 `enable` 和 `passwd`。公开 Pages 的演示密码在私有库中无效。
- 命令默认仅监听本机。跨设备访问时通过受限网络和 HTTPS 反向代理连接同一服务，保留外部主机名与协议，设置 `SPORT_MODEL_SECURE_COOKIE=1`。数据库放在服务器的持久化本地磁盘，避免网盘共享数据库文件。
- 服务完成首次启动后，可在相同环境执行 `python scripts/backup_cases.py "$HOME/equivision-private/snapshot-01.sqlite3"`。[在线备份](scripts/backup_cases.py) 校验完整性，保留原片和账号密码哈希，剔除会话，拒绝覆盖。将副本另存至受保护的独立介质。恢复时停服，在新建的私有目录中将备份命名为 `team.sqlite3`，切换目录变量后重启。成员须重新登录。

<details>
<summary><strong>测试、评测、训练与 Pages 构建</strong></summary>

启用后端虚拟环境，使用 Node.js 22.15+ 和 pnpm 11.7。日常开发运行 `pnpm dev:workbench`。直接运行 `pnpm dev` 会打开历史 Next.js 查看器。

```bash
python -m pip install pytest==9.2.0 httpx==0.29.0
pnpm install --frozen-lockfile
pnpm test
pnpm test:backend
python -m unittest scripts.test_probe_screening scripts.test_probe_localization scripts.test_sample_results
python -m unittest scripts.test_backup_cases scripts.test_evaluate_models training.tests.test_carpus_data training.tests.test_carpus_probe
python scripts/build-example-reports.py --check
python scripts/evaluate_models.py
node scripts/study-audit.mjs
```

- `pnpm test:visits` 使用 Chrome 和临时病例库跑完整流程。可通过 `CHROME_BIN` 和 `PYTHON` 指定可执行文件。[浏览器验收脚本](scripts/smoke-visits.mjs)
- `python training/data/prepare_20261212.py` 校验两份数据包并解到 `work/datasets/20261212/`。腕片请读 `carpus_v1_confirmed`。YOLO 训练和整片研究分别建独立环境，保留现有数据划分。
- 修改逐片结果结构时，同步检查两条分析路径、签署快照和导出。旧病例的顶层字段只代表主图，禁止用它们填充附图。

```bash
NEXT_PUBLIC_BASE_PATH=/sport-model/legacy SPORT_MODEL_ENABLE_V3=1 pnpm build:pages
python -m http.server 8766 --bind 127.0.0.1 --directory work/pages-build
```

打开 [Pages 本地预览](http://127.0.0.1:8766/sport-model/)。构建产物位于 `work/pages-build/sport-model/`，修改源码后重新生成。提交到面向 `main` 的 PR 时执行测试和构建，发布由 `main` 的工作流完成。

</details>

<details>
<summary><strong>项目沿革与许可</strong></summary>

[初版浏览器检测](https://github.com/elfaw775/sport-model/commit/ba251ab0eba0664cdbcc22a9ff1c14ff0f533b4b) → [FastAPI 病例与复核](https://github.com/elfaw775/sport-model/commit/56f4e4fb4d1f60b9f49498b463934b94b0226a61) → [双模型工作台上线](https://github.com/elfaw775/sport-model/commit/058f2b53426af3671766c8e64c06e4e8f2ffdafb) → [十二月数据](https://github.com/elfaw775/sport-model/commit/dcb1803c502165a142ff2da1fa8de7422e558f53) → [逐片分析与签署](https://github.com/elfaw775/sport-model/commit/0f1250eab5835612e4afc7e859b9be2692841219)

仓库尚未声明统一的项目许可证。第三方许可随组件提供，复用代码、权重或影像前请核对对应授权。[DINOv2 许可](backend/models/DINOv2-LICENSE.txt) · [ONNX Runtime 许可](backend/pages/ONNXRuntime-LICENSE.txt)

</details>

[反馈问题](https://github.com/elfaw775/sport-model/issues) · [English documentation](README.en.md)

# 工作台开发与部署

[项目主页](../README.md) · [本地运行](#本地运行) · [团队试用](#团队试用) · [测试与复现](#测试与复现) · [构建与发布](#构建与发布) · [模型下载](#模型下载)

## 运行架构

两种部署共用阅片、标注和报告界面。GitHub Pages 在浏览器里完成推理与存储，FastAPI 把同一套操作交给服务器。

```mermaid
flowchart TD
    UI["frontend/static · 阅片、标注、报告"]
    UI --> Web["frontend/pages · Pages 适配层"]
    UI --> API["backend · FastAPI"]
    Web --> Worker["Web Worker · ONNX Runtime Web"]
    Web --> BrowserDB[("IndexedDB · 当前浏览器")]
    API --> CPU["ONNX Runtime · CPU"]
    API --> ServerDB[("SQLite · 服务主机")]
    Registry["backend/models · 模型登记与权重"] --> CPU
    Registry --> Build["scripts/build-pages.py · 校验与分片"]
    Build --> Worker
```

### 代码入口

| 要改什么 | 从这里开始 |
| --- | --- |
| 工作台与动效 | [共用界面](../frontend/static/app.js) · [阅片器](../frontend/static/viewer.js) · [逐片结果](../frontend/static/study-results.js) · [步态](../frontend/static/winter-gait.js) · [页顶冰晶](../frontend/static/frost.js) · [登录雪坡开场](../frontend/static/snowrun.js) · [开场样式](../frontend/static/snowrun.css) |
| 马匹与复查 | [马匹联想](../frontend/static/horse-picker.js) · [马匹档案与历史](../backend/horses.py) · [浏览器病例与 IndexedDB](../frontend/pages/cases.js) |
| 标注、签署与导出 | [人工标注](../backend/annotations.py) · [报告导出](../backend/report_export.py) · [浏览器端复核与导出](../frontend/pages/review.js) |
| 模型版本与检查项目 | [注册表](../backend/models/registry.py) · [筛查参数](../backend/models/dinov2-fetlock-84.json) · [选择器](../frontend/static/model-picker.js) |
| Pages 浏览器版 | [启动](../frontend/pages/boot.js) · [批量分析](../frontend/pages/analysis.js) · [推理线程](../frontend/pages/inference.js) |
| FastAPI 服务版 | [接口与 SQLite](../backend/app.py) · [批量分析](../backend/analysis.py) · [后端测试](../backend/tests/) |
| 模型评测看板 | [评测数据与接口](../backend/evaluation.py) · [访问统计](../backend/usage.py) · [看板页面](../frontend/evaluation.html) · [训练上报钩子](../training/eval_hook.py) · [测试](../backend/tests/test_evaluation_dashboard.py) |
| 数据、训练和复现 | [发版评测标准](model-eval-standard.md) · [数据清单](../training/data/index_20261212.tsv) · [校验及训练命令](../training/data/README.md) · [训练归档](../training/README.md) |
| 打包与发布 | [打包脚本](../scripts/build-pages.py) · [GitHub Actions](../.github/workflows/deploy.yml) · [旧版 Next.js 源码](../frontend/legacy/) |

**存储范围**

- Pages 版的原片、结果和病例只保存在当前浏览器的 IndexedDB。成员演示账号共享记录，免密访客使用独立工作区（病例号前缀 `GV-`）。成员库和访客库分别沿用 `equivision-pages-cases-v1:` 和 `equivision-pages-guest-cases-v1:` 前缀，后接 Service Worker 的作用域路径。数据库版本升至 **v2**，新增 `horses` 对象仓库和 `cases.horse_id` 索引。升级不重写旧病例，也不按马名自动合并。
- FastAPI 版用 CPU 运行默认 V2，演示库默认位于 `var/cases.sqlite3`。多台设备须连接同一服务才能共享病例，浏览器记录不会自动同步过去。

## 本地运行

使用 Python 3.12。已有仓库可跳过克隆和切换目录两行。启动后打开[本地工作台](http://127.0.0.1:8765/#new)，用演示账号 `wangyiyi` 和密码 `wangyiyisportsHorse` 登录。

```bash
git clone https://github.com/elfaw775/sport-model.git
cd sport-model
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r backend/requirements.txt
python -m uvicorn backend.app:app --host 127.0.0.1 --port 8765
```

Windows PowerShell 建环境用 `py -3.12 -m venv .venv`，激活用 `.\.venv\Scripts\Activate.ps1`。上面的服务只监听本机。演示账号和 `SPORT_MODEL_DATA_DIR` 仅用于本地演示。

## 团队试用

一台主机运行 FastAPI，成员通过同一服务使用独立账号。原片、分析、标注、报告和账号都保存在该主机的 `team.sqlite3`。团队成员可以查看、修改和删除共享病例。报告分别记录草稿作者和签署人。

**报告冲突（HTTP 409）**　报告页点「核对最新报告」重新载入影像证据。草稿版本未变时，表单会恢复本次未提交的文字和判定。已有新版草稿时，展开「查看本次未提交的文字与判定」对照后再保存。分析前的「先写人工草稿」窗口遇到冲突时，先复制文字，再返回阅片并刷新。

在已安装依赖的环境里执行以下命令。若演示服务正在运行，先结束它以释放端口。首次创建账号时按提示输入密码，至少 12 个字符。账号与签署姓名均需唯一。

```bash
export SPORT_MODEL_TEAM_DIR="$HOME/equivision-private"
python -m backend.team add reader01 "阅片人甲"
python -m backend.team add reviewer02 "复核人乙"
python -m uvicorn backend.app:app --host 127.0.0.1 --port 8765
```

- 每次启动都保留 `SPORT_MODEL_TEAM_DIR`，缺失该变量会启动独立的演示版。Windows PowerShell 用 `$env:SPORT_MODEL_TEAM_DIR = "$HOME/equivision-private"`。团队与公开版均固定使用 V2 定位和 DINOv2 筛查。
- 使用 [成员命令](../backend/team.py) 管理账号。例如 `python -m backend.team disable reader01` 会撤销登录并保留病例。另有 `enable` 和 `passwd`。公开 Pages 的演示密码在私有库中无效。
- 命令默认仅监听本机。跨设备访问时通过受限网络和 HTTPS 反向代理连接同一服务，保留外部主机名与协议，设置 `SPORT_MODEL_SECURE_COOKIE=1`。数据库放在服务器的持久化本地磁盘，避免网盘共享数据库文件。
- 服务完成首次启动后，可在相同环境执行 `python scripts/backup_cases.py "$HOME/equivision-private/snapshot-01.sqlite3"`。[在线备份](../scripts/backup_cases.py) 校验完整性，保留原片和账号密码哈希，剔除会话，拒绝覆盖。将副本另存至受保护的独立介质。恢复时停服，在新建的私有目录中将备份命名为 `team.sqlite3`，切换目录变量后重启。成员须重新登录。

### 模型评测看板

FastAPI 服务版另有一个不公开的评测地址 `/evaluation`（JSON：`GET /api/model-evals`），只给内部调试用，**没有侧栏入口，README 也不放链接**。它只显示最新一条训练记录的四个数字：判断是否病变正确率、框选部位正确率、训练集图片数量、测试集数量；下面保留最近 30 条记录。免登录，Pages 版没有这个路由。数据存在同一个 SQLite 的 `model_evals` 表（[backend/evaluation.py](../backend/evaluation.py)），每次训练后 POST 一条，页面每 30 秒自动刷新：

```bash
python -m training.eval_hook --model V3-640 \
  --screen-accuracy 0.92 --box-accuracy 0.64 --train-images 128 --test-images 12
```

上报地址默认 `http://47.111.117.31:8765/api/model-evals`，可用 `SPORT_MODEL_EVAL_URL` 或 `--url` 覆盖；POST 失败只打警告，不会让训练失败。也可以直接 POST JSON：`{"model": "...", "screen_accuracy": 0.92, "box_accuracy": 0.64, "train_images": 128, "test_images": 12, "note": "..."}`（两个 accuracy 是 0–1 的小数）。运行 `python scripts/evaluate_models.py --report` 可用当前线上现役模型（DINOv2 84 片严格五折折外筛查 + YOLO11s-V2 测试集定位）刷新看板。[training/scripts/train_yolo_comparison.py](../training/scripts/train_yolo_comparison.py) 训练完自动调用该 hook（`--no-report` 可关，`--eval-name` 可改显示名）：整片筛查优先按工作台 DINOv2 口径计算（历史 84 片取严格五折折外、新片跑实时推理），`框选部位正确率 = 命中框 /（命中框 + 错框）`，备注同时附单模型召回。页面在 [frontend/evaluation.html](../frontend/evaluation.html)。测试：`python -m pytest -q backend/tests/test_evaluation_dashboard.py`。

同一页顶端还有「访问统计」：今天的页面访问量、独立 IP、请求数、错误数，以及最近 7 天、今日路径 / 来源 IP 和最近 20 条请求。数据来自 [backend/usage.py](../backend/usage.py) 的 `access_log` 表：中间件记录非静态请求（时间、方法、路径、状态码、耗时、IP、登录用户名），保留 90 天；`GET /api/usage` 只读，看板自己的轮询与静态资源不计入，也不保存请求体或病例内容。测试：`python -m pytest -q backend/tests/test_evaluation_dashboard.py backend/tests/test_usage.py`。

## 测试与复现

启用后端虚拟环境，使用 Node.js 22.15+ 和 pnpm 11.7。日常开发运行 `pnpm dev:workbench`。直接运行 `pnpm dev` 会打开历史 Next.js 查看器。

```bash
python -m pip install pytest==9.2.0 httpx==0.29.0
pnpm install --frozen-lockfile
pnpm test
pnpm test:backend
python -m unittest discover -s scripts/tests
python -m unittest training.tests.test_carpus_data training.tests.test_carpus_probe
python scripts/build-example-reports.py --check
python scripts/evaluate_models.py
node scripts/study-audit.mjs
```

- `pnpm test` 和 `pnpm test:backend` 分别包含 [Pages](../frontend/tests/follow-up.test.mjs) 和 [FastAPI](../backend/tests/test_follow_up.py) 的同马复查、签署判定与 AI 辅助起稿测试。
- CI 还会执行 `python -m unittest training.tests.test_retrain`。本地复现该项测试需检出 `training/retrain/`。
- `pnpm test:visits` 使用 Chrome 和临时病例库跑完整流程。可通过 `CHROME_BIN` 和 `PYTHON` 指定可执行文件。[浏览器验收脚本](../frontend/tests/smoke-visits.mjs)
- `python training/data/prepare_20261212.py` 校验两份数据包并解到 `work/datasets/20261212/`。腕片请读 `carpus_v1_confirmed`。YOLO 训练和整片研究分别建独立环境，保留现有数据划分。
- 修改逐片结果结构时，同步检查两条分析路径、签署快照和导出。旧病例的顶层字段只代表主图，禁止用它们填充附图。

## 构建与发布

在已激活的虚拟环境中，从仓库根目录构建。工作台、模型分片和样片会与只读历史页一起打包。发布检查会重组并校验分片，检测多余模型和旧版可执行入口。

```bash
pnpm build:pages
python -m http.server 8766 --bind 127.0.0.1 --directory work/pages-build
```

打开 [Pages 本地预览](http://127.0.0.1:8766/sport-model/)。构建产物位于 `work/pages-build/sport-model/`，修改源码后重新生成。提交到面向 `main` 的 PR 时执行测试和构建，发布由 `main` 的工作流完成。

预览站点运行时，另开终端分别验证 Pages 成员流程和访客专项。第二条命令检查访客与成员数据隔离，并模拟第二张片推理中断后恢复。

```bash
PAGES_SMOKE_URL=http://127.0.0.1:8766/sport-model/ pnpm test:visits
PAGES_GUEST_DEMO=1 PAGES_SMOKE_URL=http://127.0.0.1:8766/sport-model/ pnpm test:visits
```

[旧版记录](https://elfaw775.github.io/sport-model/legacy/)只读本浏览器历史，可下载旧预览图。离线对照可单独运行 `python scripts/build-pages.py --with-v3`，正式发布固定使用 `pnpm build:pages`。

## 模型下载

首次在浏览器里运行 V2 需要下载约 141 MB 的模型和运行时。演示前可在「新建检查」页点「提前准备模型」。中途退出后，保留原浏览器的站点数据，从「待分析」打开原病例即可继续。模型清单随网页程序发布。

单个分片连续 15 秒没有收到数据会重试，最多尝试 3 次。准备阶段收到浏览器超时报错、连续 90 秒无响应或满 3 分钟仍未就绪时，工作台会重启线程并自动重试一次，优先复用已缓存的分片和断点。第二轮再超时会停止，保留原病例。手动停止和已开始的影像推理不会触发自动重试。

也可在新建检查页或待分析病例中点「导入离线模型包」，选择团队提供的 `EQUIVISION-V2.zip` 原文件，无需解压。工作台网页仍需联网。包内只有模型、推理运行时和许可文件，不含病例。正式构建生成 `work/EQUIVISION-V2.zip`，网站不会重复托管这个文件。

## 许可

仓库尚未声明统一的项目许可证。第三方许可随组件提供，复用代码、权重或影像前请核对对应授权。[DINOv2 许可](../backend/models/DINOv2-LICENSE.txt) · [ONNX Runtime 许可](../frontend/pages/ONNXRuntime-LICENSE.txt)

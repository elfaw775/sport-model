<h1 align="center">
  <a href="https://elfaw775.github.io/sport-model/#new">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/equivision-cover.png">
      <img src="docs/images/equivision-cover.webp" width="100%" alt="EQUIVISION · 运动马球节 X 线影像工作台，雪场中一匹戴红围巾的马跃过障碍">
    </picture>
  </a>
</h1>

<p align="center">
  <a href="https://elfaw775.github.io/sport-model/#new"><img src="docs/images/open-workbench.svg" alt="在线试用" width="140"></a>
  <a href="https://elfaw775.github.io/sport-model/static/examples.html"><img src="docs/images/open-reports.svg" alt="免登录查看示例报告" width="140"></a>
</p>
<p align="center">
  <a href="README.en.md">English</a> · <a href="#亲自阅片">试用指南</a> · <a href="docs/evaluation.md">模型评测</a> · <a href="docs/development.md">开发部署</a>
</p>

**EQUIVISION** 把运动马球节 X 线片、AI 提示和人工复核放在同一个阅片界面。**DINOv2** 判断整张片是否值得关注，**YOLO11s** 标出疑似骨折区域。阅片人可以逐张核对、补画标注，最后签署报告。

## 两张原片，试试对照阅片

点击胶片即可打开只读报告，无需登录或下载模型。

**AI 候选框**　琥珀黄实线 `#ffbd58`　·　**数据集参考框**　青蓝虚线 `#61e0ec`　·　**工作台人工标注**　薄荷绿实线 `#54efac`

<p align="center">
  <a href="https://elfaw775.github.io/sport-model/static/examples.html#18"><img width="48%" src="docs/images/case-18-v2.png" alt="18 号正位片，默认 V2 给出 1 个候选框"></a>
  <a href="https://elfaw775.github.io/sport-model/static/examples.html#75"><img width="48%" src="docs/images/case-75-ref.png" alt="75 号正位片，打开数据集参考框可见 2 处人工标注"></a>
</p>

**18 号 · 模型框准了吗？** [打开这张片](https://elfaw775.github.io/sport-model/static/examples.html#18)，勾选「数据集参考框」，对照 V2 提示与人工标注的位置和范围。

**75 号 · 没画框就能跳过吗？** [打开这张片](https://elfaw775.github.io/sport-model/static/examples.html#75)，整片筛查提示可疑，V2 没有画框。打开参考图层，会看到两处标注。**零候选框仍需人工复核。**

<details>
<summary><strong>播放 18 号片的图层切换演示</strong></summary>

<a href="https://elfaw775.github.io/sport-model/static/examples.html#18">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/case-report-18.png">
    <img src="docs/images/case-18-layers.gif" width="100%" alt="18 号原片、V2 候选框、人工参考框与两层叠加效果">
  </picture>
</a>

报告先展示预计算结果。点击「在本机浏览器实测推理」可用原片重新运行，并自动核对输出。这个操作不会新增病例。

</details>

## 亲自阅片

[打开工作台](https://elfaw775.github.io/sport-model/#new)，点「**一键进入本机演示**」即可免密试用。访客记录（`GV-`）仅保存在当前浏览器，与成员演示记录分开。请使用样片，勿上传真实病例。

也可选择「成员登录」，账号 `wangyiyi`，密码 `wangyiyisportsHorse`。

1. **选片**　进入「新建检查」，在上传区下方的胶片条里直接选 **16 号侧位片**。也可以从 84 张样片中随机抽取，或上传同次检查的多张影像。
2. **分析**　核对投照方向和质量，点「用此样片新建检查」→「开始分析」。V2 会在 16 号片上标出两个候选区域。首次运行约需下载 141 MB，可[提前准备模型](docs/development.md#模型下载)。
3. **核对候选框**　右侧展示每个候选区的局部影像。点「用此框标注」生成矩形草稿，核对区域、按需改名，再点「保存标注」。保存后可追溯到起稿用的 AI 候选框。
4. **复核与归档**　选择目标判定（见骨折 / 未见骨折 / 不确定）即可签署，也可填写影像所见与复核结论。仅当三项全空时，系统才会再次确认。签署后可归档。

<a href="https://elfaw775.github.io/sport-model/#new"><img width="100%" src="docs/images/workbench-review.png" alt="松风的双片复查。中央显示候选框、人工标注和 50.0 px 测量，右侧可从候选区裁剪图起稿，顶部可展开同马历史"></a>

<details>
<summary><strong>展开查看阅片工具、历史病例和导出格式</strong></summary>

- **同马复查**　新建或编辑时，从联想列表点选已有马匹才会关联，输入同名不会自动合并。载入体验样片会解除关联。病例页可展开「同马历史」，查看上次同项目的已签判定、缩略图和原报告，点「新建复查」带入马匹信息。
- **逐片阅读**　分析前可点「先写人工草稿」。分析时逐张处理已有影像，之后补片仅供对照。点选影像后，滚轮围绕指针缩放，按住空格看原片，按 `?` 查看快捷键。支持并排对照、旋转和四档调色预设。
- **测量与标注**　量距离、测角度，画矩形或四点四边形。未标定的距离用像素表示。AI 框与人工标注可独立显示。
- **历史记录**　点击马匹短码查看该马的全部检查，或按已签判定筛选。支持手动登记、搜索、编辑和批量删除。
- **导出**　可打印的 HTML 报告保留签署时的判定、影像结果、复核人及时间，后续补片不改变已签报告。签署后可逐片导出已有的 AI、人工及合并图层，支持 PNG 和 CVAT COCO 1.0 数据包。

</details>

<details>
<summary><strong>雪坡开场和专注阅片</strong></summary>

登录页会先播放约 2.4 秒的雪坡开场：戴红围巾的黑马迎向白马，骨影扫过前肢球节，再从雪幕落回雪道。之后黑马继续在雪坡奔跑；按空格或点「空格跳跃」让它跃过雪栏。右上角的动效设置可以暂停、重播开场、调速或进入沉浸模式（`Esc` 退出）。新建检查时，窄屏可左右滑动浏览四张体验样片。

</details>

## 模型能做到哪一步

| 任务 | 样本 | 实测结果 |
| --- | --- | --- |
| DINOv2 整片筛查 | 84 张历史片，五折交叉验证 | 提示 **66 / 68** 张阳性片，16 张阴性片中误报 0 张 |
| YOLO11s 病灶定位 | 12 张历史留出片，共 12 处病灶 | V2 命中 **3 / 12** 处，误报 1 框，漏检 9 处 |

筛查按片计，定位按病灶计。仅用图像高度也能判对 81 / 84 张历史片，采集条件可能影响筛查结果。**本项目用于研究与教学，尚未验证对新马匹的泛化能力，不能作为临床诊断依据。**

[查看评测方法与局限](docs/evaluation.md) · [训练与发版标准](docs/model-eval-standard.md) · [核对模型版本](backend/models/registry.py)

部署在 FastAPI 服务版时，还可以直接打开免登录的[模型评测看板](docs/development.md#模型评测看板)（`/evaluation`）：训练脚本会自动上报最近一次的关键指标。

## 项目导航

**在线试用**通过 ONNX Runtime Web 在浏览器里推理，病例保存在当前浏览器的 IndexedDB。**[团队部署](docs/development.md#团队试用)**使用 FastAPI 和 SQLite，多台设备连接同一服务即可共享病例。两边的数据不会自动同步。

| 入口 | 在这里可以找到 |
| --- | --- |
| [前端](frontend/) | [共用阅片界面](frontend/static/) · [浏览器推理与存储](frontend/pages/) · [交互测试](frontend/tests/) |
| [后端](backend/) | [病例接口](backend/app.py) · [逐片分析](backend/analysis.py) · [模型与权重](backend/models/) |
| [模型研究](training/) | [YOLO 与 DINO · CUDA 重训](training/retrain/) · [数据与划分](training/data/) · [整片筛查研究](image-study/) |
| [工具](scripts/) | [站点打包](scripts/build-pages.py) · [报告复算](scripts/build-example-reports.py) · [病例备份](scripts/backup_cases.py) |

[本地启动](docs/development.md#本地运行) · [架构图](docs/development.md#运行架构) · [测试与构建](docs/development.md#测试与复现) · [许可说明](docs/development.md#许可) · [反馈问题](https://github.com/elfaw775/sport-model/issues)

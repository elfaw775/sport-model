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
  <a href="README.en.md">English</a> · <a href="#亲自阅片">试用账号</a> · <a href="docs/evaluation.md">模型评测</a> · <a href="docs/development.md">开发部署</a>
</p>

**EQUIVISION** 把运动马球节 X 线片、AI 提示和人工复核放在同一个阅片界面。**DINOv2** 判断整张片是否值得关注，**YOLO11s** 标出疑似骨折区域。阅片人可以逐张核对、补画标注，最后签署报告。

## 两张原片，三种视图

点击胶片即可打开只读报告，无需登录或下载模型。黄绿色实线是 AI 候选框，青色虚线是数据集参考框。

<p align="center">
  <a href="https://elfaw775.github.io/sport-model/static/examples.html#18"><img width="32%" src="docs/images/case-18-v2.png" alt="18 号正位片，默认 V2 给出 1 个候选框"></a>
  <a href="https://elfaw775.github.io/sport-model/static/examples.html?detector=v3#18"><img width="32%" src="docs/images/case-18-v3.png" alt="同一张 18 号片，实验版 V3 给出 2 个重叠候选框"></a>
  <a href="https://elfaw775.github.io/sport-model/static/examples.html#75"><img width="32%" src="docs/images/case-75-ref.png" alt="75 号正位片，打开数据集参考框可见 2 处人工标注"></a>
</p>

**18 号 · 两个框就是两处病灶吗？** [V2](https://elfaw775.github.io/sport-model/static/examples.html#18) 画了一个大框，[V3](https://elfaw775.github.io/sport-model/static/examples.html?detector=v3#18) 画了两个重叠的小框。勾选「数据集参考框」，可以看到这张片只有一处参考标注。

**75 号 · 没画框就能跳过吗？** [打开这张片](https://elfaw775.github.io/sport-model/static/examples.html#75)，整片筛查提示可疑，两个定位器却都没有画框。打开参考图层，会看到两处标注。**零候选框仍需人工复核。**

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

[打开工作台](https://elfaw775.github.io/sport-model/#new)　演示账号 `wangyiyi`　密码 `wangyiyisportsHorse`

1. **选片**　进入「新建检查」，在上传区下方的胶片条里直接选 **16 号侧位片**。也可以从 84 张样片中随机抽取，或上传同次检查的多张影像。
2. **分析**　核对投照方向和质量，点「用此样片新建检查」→「开始分析」。默认 V2 会在 16 号片上标出两个候选区域。首次运行约需下载 141 MB，可[提前准备模型](docs/development.md#模型下载)。
3. **复核与归档**　对照原片，按需测量或补画标注。填写所见与结论，签署后归档。两项都留空时，系统会再请你确认。

<a href="https://elfaw775.github.io/sport-model/#new"><img width="100%" src="docs/images/workbench-review.png" alt="工作台实拍。左侧切换同次检查的影像，中央叠加模型框和人工标注，右侧管理标注、测量和报告"></a>

<details>
<summary><strong>展开查看阅片工具、历史病例和导出格式</strong></summary>

- **逐片阅读**　分析前加入的影像逐张推理。分析完成后补充的影像只用于对照。支持并排阅片、缩放、旋转、调亮度与对比度。
- **测量与标注**　量距离、测角度，画矩形或四点四边形。未标定的距离用像素表示。AI 框与人工标注可独立显示。
- **病例管理**　支持手动登记、补片、搜索、筛选、编辑和批量删除。签署时保留影像结果、复核人和时间，后续补片不改变已签报告。
- **导出**　下载可打印的 HTML 报告。已签署影像可按已有图层分别导出 AI、人工及合并结果，支持 PNG 和 CVAT COCO 1.0 数据包。

</details>

<details>
<summary><strong>雪场彩蛋和专注阅片</strong></summary>

登录页点「跃过雪栏」，可以让封面里的马起跳。新建检查时，胶片条直接展示四张体验样片，窄屏可左右滑动。进入阅片区，深色底板衬托灰阶影像，标注和测量用不同颜色区分。顶部开关可以暂停飘雪与冰晶动效。

</details>

## 模型能做到哪一步

| 任务 | 样本 | 实测结果 |
| --- | --- | --- |
| DINOv2 整片筛查 | 84 张历史片，五折交叉验证 | 提示 **66 / 68** 张阳性片，16 张阴性片中误报 0 张 |
| YOLO11s 病灶定位 | 12 张历史留出片，共 12 处病灶 | V2、V3 各命中 **3 / 12** 处，各误报 2 框 |

筛查按片计，定位按病灶计。仅用图像高度也能判对 81 / 84 张历史片，采集条件可能影响筛查结果。**本项目用于研究与教学，尚未验证对新马匹的泛化能力，不能作为临床诊断依据。**

[查看评测方法与局限](docs/evaluation.md) · [试用实验版 V3](https://elfaw775.github.io/sport-model/?detector=v3#new) · [核对模型版本](backend/models/registry.py)

## 项目导航

**在线试用**通过 ONNX Runtime Web 在浏览器里推理，病例保存在当前浏览器的 IndexedDB。**[团队部署](docs/development.md#团队试用)**使用 FastAPI 和 SQLite，多台设备连接同一服务即可共享病例。两边的数据不会自动同步。

| 入口 | 在这里可以找到 |
| --- | --- |
| [前端](frontend/) | [共用阅片界面](frontend/static/) · [浏览器推理与存储](frontend/pages/) · [交互测试](frontend/tests/) |
| [后端](backend/) | [病例接口](backend/app.py) · [逐片分析](backend/analysis.py) · [模型与权重](backend/models/) |
| [模型研究](training/) | [数据与划分](training/data/) · [定位训练](training/scripts/) · [整片筛查研究](image-study/) |
| [工具](scripts/) | [站点打包](scripts/build-pages.py) · [报告复算](scripts/build-example-reports.py) · [病例备份](scripts/backup_cases.py) |

[本地启动](docs/development.md#本地运行) · [架构图](docs/development.md#运行架构) · [测试与构建](docs/development.md#测试与复现) · [许可说明](docs/development.md#许可) · [反馈问题](https://github.com/elfaw775/sport-model/issues)

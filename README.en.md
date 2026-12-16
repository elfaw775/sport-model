<h1 align="center">
  <a href="https://elfaw775.github.io/sport-model/#new">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/equivision-cover.png">
      <img src="docs/images/equivision-cover.webp" width="100%" alt="EQUIVISION · Equine fetlock radiography workbench. A horse in a red scarf clears a snowy fence.">
    </picture>
  </a>
</h1>

<p align="center">
  <a href="https://elfaw775.github.io/sport-model/#new"><img src="docs/images/open-workbench.svg" alt="Open the workbench" width="140"></a>
  <a href="https://elfaw775.github.io/sport-model/static/examples.html"><img src="docs/images/open-reports.svg" alt="Browse public case reports" width="140"></a>
</p>
<p align="center">
  <a href="README.md">简体中文</a> · <a href="#try-a-study">Demo</a> · <a href="#model-performance">Results</a> · <a href="#run-locally">Local setup</a>
</p>

**EQUIVISION** brings equine fetlock radiographs, AI findings and human review into one viewer. **DINOv2** flags suspicious films. **YOLO11s** draws boxes around possible fractures. Reviewers can compare views, draw their own annotations and sign a report.

## Pick a film

Open any frame to inspect a read-only report. No login or model download is required. Solid lime outlines show AI candidates. Dashed cyan outlines show dataset references.

<p align="center">
  <a href="https://elfaw775.github.io/sport-model/static/examples.html#18"><img width="32%" src="docs/images/case-18-v2.png" alt="Film 18, one V2 candidate box"></a>
  <a href="https://elfaw775.github.io/sport-model/static/examples.html?detector=v3#18"><img width="32%" src="docs/images/case-18-v3.png" alt="Film 18, two overlapping V3 candidate boxes"></a>
  <a href="https://elfaw775.github.io/sport-model/static/examples.html#75"><img width="32%" src="docs/images/case-75-ref.png" alt="Film 75, two manual annotations visible with the reference layer enabled"></a>
</p>

**Film 18 · Do two boxes mean two lesions?** [V2](https://elfaw775.github.io/sport-model/static/examples.html#18) draws one large box. [V3](https://elfaw775.github.io/sport-model/static/examples.html?detector=v3#18) draws two smaller, overlapping boxes. Turn on **数据集参考框** to see the single reference annotation.

**Film 75 · Can you skip a film with no boxes?** [Open the report](https://elfaw775.github.io/sport-model/static/examples.html#75). Screening flags this film, yet neither detector draws a box. The reference layer shows two annotations. **Films with zero detections still need review.**

<details>
<summary><strong>Watch the layers change on film 18</strong></summary>

<a href="https://elfaw775.github.io/sport-model/static/examples.html#18">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/case-report-18.png">
    <img src="docs/images/case-18-layers.gif" width="100%" alt="Original radiograph, V2 candidate, reference annotation and combined view on film 18">
  </picture>
</a>

Public reports open with precomputed findings. Select **在本机浏览器实测推理** to run the models in your browser and compare the result with the published output. This leaves the case list unchanged.

</details>

## Try a study

[Open the workbench](https://elfaw775.github.io/sport-model/#new) · Username `wangyiyi` · Password `wangyiyisportsHorse`

1. **Choose a film.** On the **新建检查** screen, select the lateral view of **film 16** directly from the filmstrip below the upload area. You can also draw a random film from 84 samples or upload multiple views.
2. **Analyze.** Check the projection and quality, then select **用此样片新建检查** followed by **开始分析**. The default V2 detector draws two boxes on film 16. The first run downloads about 141 MB.
3. **Review and sign.** Compare the original views, measure or annotate as needed, then sign and archive. Leaving both report fields blank requires a second confirmation.

<a href="https://elfaw775.github.io/sport-model/#new"><img width="100%" src="docs/images/workbench-review.png" alt="A two-film study in the live viewer. The left panel switches films, the center shows AI and manual overlays, and the right panel lists measurements and annotations."></a>

<details>
<summary><strong>Explore the viewer, case history and exports</strong></summary>

- **Review each view.** All films attached before analysis run through both models. Later additions are for comparison only. Compare films side by side, zoom, rotate and adjust brightness or contrast.
- **Measure and annotate.** Measure distances and angles, draw rectangles or four-point outlines, and toggle AI and manual layers independently. Uncalibrated distances use pixels.
- **Manage cases.** Register a visit, add images, search, filter, edit or delete records in batches. The signed report preserves the findings, reviewer and signing time even when more images are added.
- **Export.** Download printable HTML reports. Export available AI, manual and combined layers from signed studies as PNG images or CVAT COCO 1.0 packages.

</details>

<details>
<summary><strong>Try the winter scene</strong></summary>

Select **跃过雪栏** on the sign-in screen to make the horse jump. The filmstrip shows four samples during intake. Swipe to browse them on narrow screens. The viewer uses a dark background and distinct colors for findings and measurements. The top control pauses the snow and frost effects.

</details>

## Model performance

| Task | Evaluation set | Findings |
| --- | --- | --- |
| DINOv2 screening | Five-fold cross-validation on 84 historical films | Flagged **66 of 68** positive films and 0 of 16 negative films |
| YOLO11s localization | 12 historical holdout films with 12 annotated lesions | V2 and V3 each matched **3 of 12** lesions and returned 2 false boxes |

Screening counts films. Localization counts lesions. Image height alone classified 81 of the 84 historical films correctly, suggesting possible acquisition bias. **For research and teaching only. Performance on unseen horses remains unverified. Do not use these outputs for clinical diagnosis.**

[Evaluation methods and limitations](docs/evaluation.md) · [Try experimental V3](https://elfaw775.github.io/sport-model/?detector=v3#new) · [Model registry](backend/models/registry.py)

## Run locally

The public site runs ONNX Runtime Web and stores cases in the current browser's IndexedDB. For a shared case library, use [one FastAPI service with SQLite](docs/development.md#团队试用). Browser records do not sync to the server.

<details>
<summary><strong>Start a local demo with Python 3.12</strong></summary>

```bash
git clone https://github.com/elfaw775/sport-model.git
cd sport-model
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r backend/requirements.txt
python -m uvicorn backend.app:app --host 127.0.0.1 --port 8765
```

[Open the local workbench](http://127.0.0.1:8765/#new) with the demo credentials above. This instance uses `var/cases.sqlite3`. Keep demo credentials on localhost.

</details>

| Area | Entry points |
| --- | --- |
| [Frontend](frontend/) | [Shared viewer](frontend/static/) · [In-browser inference and storage](frontend/pages/) · [Tests](frontend/tests/) |
| [Backend](backend/) | [Case API](backend/app.py) · [Study analysis](backend/analysis.py) · [Model weights](backend/models/) |
| [Research](training/) | [Datasets and splits](training/data/) · [Detector training](training/scripts/) · [Screening experiments](image-study/) |
| [Tools](scripts/) | [Site packaging](scripts/build-pages.py) · [Report verification](scripts/build-example-reports.py) · [Backups](scripts/backup_cases.py) |

[Architecture](docs/development.md#运行架构) · [Tests and builds](docs/development.md#测试与复现) · [Licensing](docs/development.md#许可) · [Report an issue](https://github.com/elfaw775/sport-model/issues)

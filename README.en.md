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

Open either film to view a read-only report. No login or model download is required.

**AI candidates** solid amber `#ffbd58` · **Dataset references** dashed cyan `#61e0ec` · **Manual marks** solid mint green `#54efac`

<p align="center">
  <a href="https://elfaw775.github.io/sport-model/static/examples.html#18"><img width="48%" src="docs/images/case-18-v2.png" alt="Film 18, one V2 candidate box"></a>
  <a href="https://elfaw775.github.io/sport-model/static/examples.html#75"><img width="48%" src="docs/images/case-75-ref.png" alt="Film 75, two manual annotations visible with the reference layer enabled"></a>
</p>

**Film 18 · How well does the box fit?** [Open the report](https://elfaw775.github.io/sport-model/static/examples.html#18) and toggle **数据集参考框** to compare the V2 candidate with the reference annotation.

**Film 75 · Can you skip a film with no boxes?** [Open the report](https://elfaw775.github.io/sport-model/static/examples.html#75). Screening flags this film, yet V2 draws no box. The reference layer shows two annotations. **Films with zero detections still need review.**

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

[Open the workbench](https://elfaw775.github.io/sport-model/#new) and select **一键进入本机演示** to try it without a password. Guest records (`GV-`) stay in this browser, separate from member demo records. Use sample films and keep real patient data off the public demo.

For the member demo, sign in under **成员登录** with username `wangyiyi` and password `wangyiyisportsHorse`.

1. **Choose a film.** On the **新建检查** screen, select the lateral view of **film 16** directly from the filmstrip below the upload area. You can also draw a random film from 84 samples or upload multiple views.
2. **Analyze.** Check the projection and quality, then select **用此样片新建检查** followed by **开始分析**. The default V2 detector draws two boxes on film 16. The first run downloads about 141 MB.
3. **Check a candidate.** Under a cropped preview on the right, select **用此框标注** to draft a rectangular annotation. Check the region, edit the label if needed and select **保存标注**. The saved annotation records the source model and candidate number.
4. **Review and sign.** A verdict alone is enough to sign the report. Choose **见骨折** (fracture seen), **未见骨折** (no fracture seen) or **不确定** (uncertain). A second confirmation appears only when the verdict, findings and conclusion are all blank. You can archive the study after signing.

<a href="https://elfaw775.github.io/sport-model/#new"><img width="100%" src="docs/images/workbench-review.png" alt="Two-film follow-up with AI candidates, a manual annotation and a 50.0 px measurement. The right panel shows candidate crops and the header links to this horse’s history."></a>

<details>
<summary><strong>Explore the viewer, case history and exports</strong></summary>

- **Follow-up visits.** When creating or editing a visit, select a horse from the suggestions to link its record. Matching names alone never merge records. Loading a sample clears the link. Expand **同马历史** to see the latest signed verdict for the same type of exam, a thumbnail and the original report. Select **新建复查** to start a follow-up with the horse already selected.
- **Review each view.** Select **先写人工草稿** to draft findings before AI analysis. Both models run on each attached film. Later additions are for comparison only. Click a film, then scroll to zoom around the pointer, hold Space to see the original or press `?` for shortcuts. Compare views side by side, rotate or try four display presets.
- **Measure and annotate.** Measure distances and angles, draw rectangles or four-point outlines, and toggle AI and manual layers independently. Uncalibrated distances use pixels.
- **Find past visits.** Click a horse’s short code to filter its visits or filter by signed verdict. Register visits, search, edit individual records or delete them in batches.
- **Export.** Printable HTML reports preserve the verdict, image findings, reviewer and signing time even if you add more films later. Export available AI, manual and combined layers for individual films in signed studies as PNG images or CVAT COCO 1.0 packages.

</details>

<details>
<summary><strong>Try the winter scene</strong></summary>

The sign-in screen opens with a 2.4-second snow-slope sequence: the red-scarfed black horse runs toward its pale shadow, an X-ray overlay settles over the fetlock, then the scene falls back to the snow track. The horse keeps galloping afterwards — press Space or select **空格跳跃** to make it jump the rail. The motion settings at the top right can pause, replay the opening, change speed, or enter immersive mode (`Esc` exits). On narrow screens, swipe through the four sample films when starting a study.

</details>

## Model performance

| Task | Evaluation set | Findings |
| --- | --- | --- |
| DINOv2 screening | Five-fold cross-validation on 84 historical films | Flagged **66 of 68** positive films and 0 of 16 negative films |
| YOLO11s localization | 12 historical holdout films with 12 annotated lesions | V2 matched **3 of 12** lesions, missed 9 and returned 1 false box |

Screening counts films. Localization counts lesions. Image height alone classified 81 of the 84 historical films correctly, suggesting possible acquisition bias. **For research and teaching only. Performance on unseen horses remains unverified. Do not use these outputs for clinical diagnosis.**

[Evaluation methods and limitations](docs/evaluation.md) · [Release eval standard (zh)](docs/model-eval-standard.md) · [Model registry](backend/models/registry.py)

On the FastAPI deployment, the model evaluation summary is at `/evaluation` and needs no login; training scripts report the latest key metrics automatically (the static Pages site does not include this route).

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
| [Research](training/) | [YOLO and DINO CUDA experiments](training/retrain/) · [Datasets and splits](training/data/) · [Screening experiments](image-study/) |
| [Tools](scripts/) | [Site packaging](scripts/build-pages.py) · [Report verification](scripts/build-example-reports.py) · [Backups](scripts/backup_cases.py) |

[Architecture](docs/development.md#运行架构) · [Tests and builds](docs/development.md#测试与复现) · [Licensing](docs/development.md#许可) · [Report an issue](https://github.com/elfaw775/sport-model/issues)

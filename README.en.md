<h1><a href="https://elfaw775.github.io/sport-model/#new"><img src="docs/images/equivision-cover.png" alt="EQUIVISION · Equine fetlock X-ray workbench, with frontal film 18 and lateral film 16" width="100%"></a></h1>

<a href="https://elfaw775.github.io/sport-model/#new"><img src="docs/images/open-workbench.svg" alt="在线试用 · Open the live workbench" width="148" height="46"></a> <a href="https://elfaw775.github.io/sport-model/static/examples.html"><img src="docs/images/open-reports.svg" alt="免登录示例报告 · Browse public case reports" width="148" height="46"></a>

[简体中文](README.md) · [December datasets](training/data/README.md) · [Model registry](backend/models/registry.py) · [Development](#development)

**EQUIVISION is a research workbench for equine radiographs.** Upload several views from one examination. DINOv2 screens each film, and YOLO11s proposes candidate regions on that film. A reviewer compares the originals, adds annotations and signs the report.

[Open case 75 without signing in](https://elfaw775.github.io/sport-model/static/examples.html#75). The screener flags the film, the detector draws no boxes, and the reference layer shows two annotated lesions. **Zero boxes, no analysis and a confirmed negative are three different states.**

## December release

| Task | Availability | Scope |
| --- | --- | --- |
| Fetlock fracture | [Default V2](https://elfaw775.github.io/sport-model/#new) · [Experimental V3](https://elfaw775.github.io/sport-model/?detector=v3#new) | V3 adds 69 confirmed fracture films to the original 84. Switching to V3 changes the locator only. |
| Fetlock projection | Editable frontal or lateral suggestion per upload | Review conflicts and uncertain views manually. Oblique and combined views use explicit filename cues only. |
| Carpal new bone formation | [Offline research](training/data/README.md), unavailable for clinical review | Five positives, 63 confirmed negatives and one other finding. Independent validation is missing. Fetlock models do not process carpal studies. |

**Live inference.** Sign in with `wangyiyi` and `wangyiyisportsHorse`. In **新建检查**, click **选择体验样片** to open the scrolling filmstrip. Select lateral film **16**, check the projection and image quality, then click **用此样片新建检查** and **开始分析**. V2 returns two candidate boxes. The workbench runs the models on every film, including all 84 practice images, random selections and uploads. The header control pauses winter animations.

**Slow connection**  Keep the original site data and reopen the case under **待分析**. The workbench bundles the model catalog with its code, saving a separate request at analysis time. A first live run still downloads about 141 MB of weights and runtime. A chunk retries after 15 seconds without data, up to three attempts. If the browser reports a timeout during preparation, the worker is silent for 90 seconds or preparation reaches three minutes, the workbench restarts the worker once and reuses available cached chunks and checkpoints. A second timeout leaves the case available for manual retry. Manual stops and inference never trigger automatic restarts. Alternatively, choose **导入离线模型包** on the intake or pending case screen and select the original `EQUIVISION-V2-V3.zip` without extracting it. Loading the workbench itself still requires a connection. The pack contains only the models, inference runtime and licenses.

**[Quick demo](https://elfaw775.github.io/sport-model/static/examples.html)**  The separate, read-only demo shows precomputed reports for [film 18](https://elfaw775.github.io/sport-model/static/examples.html#18) and [film 75](https://elfaw775.github.io/sport-model/static/examples.html#75) only. Compare reference boxes, switch V2/V3 or run live inference without writing a case. The workbench always runs live on these same films. Existing cases retain their original results and source labels. Run `python scripts/build-example-reports.py --check` to [verify both reports](scripts/build-example-reports.py). A V3-enabled Pages build produces the portable ZIP under `work/` outside the published site.

<details>
<summary><strong>Compare, review and export</strong></summary>

- Choose a practice film from the historical library of 84 or upload JPEG, PNG or WebP files up to 10 MiB each. Run both models on every view in the examination. Results are saved together when the batch succeeds. Later attachments are for comparison only.
- Switch between images to see the matching scores, boxes and model versions. Compare views side by side, zoom, adjust brightness and contrast, measure distances or angles, and draw rectangles or quadrilaterals. Uncalibrated distances use pixels.
- Filter the review queue by screening and localization results. One examination may match several filters. A signed snapshot preserves the results, report, reviewer and time even if more films are attached.
- Export printable HTML. Download AI, manual or combined overlays for each annotated image as PNG or CVAT COCO 1.0 archives.

</details>

<details>
<summary><strong>Explore the original, model and reference layers on frontal film 18</strong></summary>

<a href="https://elfaw775.github.io/sport-model/static/examples.html#18">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/case-report-18.png">
    <img src="docs/images/case-18-layers.gif" alt="Case 18 in the real viewer, moving from the original X-ray to the AI and reference overlays." width="100%">
  </picture>
</a>

[Open case 18 with V2](https://elfaw775.github.io/sport-model/static/examples.html#18) · [Compare case 18 with V3](https://elfaw775.github.io/sport-model/static/examples.html?detector=v3#18) · [View the still image](docs/images/case-report-18.png) · [Compare with case 75](https://elfaw775.github.io/sport-model/static/examples.html#75)

</details>

## Interpreting the results

| Task | Evaluation set | Findings |
| --- | --- | --- |
| Whole-film screening | Five folds on the original 84 films, one out-of-fold decision per film | 66/68 positives flagged, 0/16 negatives flagged. By filename, 38/39 frontal, 17/18 lateral and 11/11 combined positives were flagged. Combined views had no negatives. Image height alone classified 81/84 correctly, suggesting acquisition bias. |
| Whole-film screening | Original DINOv2 on the 69 additional confirmed positives | 67 flagged, two missed. A positive-only set cannot estimate false-positive rate. |
| Localization | 13 validation films, 12 lesions | V2 found five lesions with six false boxes. V3 found four with nine false boxes. V2 remains the default. |
| Localization | Same historical holdout of 12 films and 12 lesions | V2 and V3 each found three lesions, generated two false boxes and missed nine lesions. Box precision was 60% and lesion recall was 25%. |
| Localization | 76 lesions on the 69 additional films | V2 found seven lesions, generated 17 false boxes and missed 69 lesions. These films were used to train V3. |
| Carpal ranking | Five-fold splits repeated 500 times on the same five positive and 63 negative films | Mean within-fold AUC was 0.619 for DINOv2 and 0.623 for projection alone. No consistent advantage. |
| Projection | Validation and test views with weak labels from filenames | The model suggested views for 10/13 validation and 7/12 test films. All 17 matched filenames, leaving eight undecided. |

Both locators use a score threshold of 0.20 and one-to-one matching at IoU ≥ 0.50. False boxes count individual regions. The film-level false-positive rate uses only negative films as its denominator. The historical holdout has been reused across comparisons. The deployed DINOv2 classifier was fitted on all 84 films after cross-validation. Generalization to new horses and devices remains unverified.

[Evaluation code](scripts/evaluate_models.py) · [Height baseline and views](scripts/study-audit.mjs) · [Out-of-fold predictions](image-study/published/cv84/three-model-oof.csv) · [Whole-film study](image-study/README.md) · [Projection checks](training/scripts/train-projection.mjs) · [Historical detector experiments](training/results/yolo-family-2026-11-19/README.md)

### Transfer, inference and localization limits

Measurements on one Apple Silicon Mac on 2026-12-12 cover different stages. Their ratio cannot establish an end-to-end speedup.

| Scope | Observations | Reproduction |
| --- | --- | --- |
| Two cold transfers with integrity checks | Sample 23 was 91,722 bytes and took about 1.07 s both times. DINOv2, WASM and the V2 locator totaled 141,164,061 bytes and took 27.09 and 23.53 s. | After the V3-enabled Pages build below, run `node scripts/benchmark_pages.mjs`. This downloads about 141 MB from the public site and excludes inference. |
| Team upload through analysis, including SQLite writes | Six films, five repetitions each in a temporary database. Two warm runs had medians of 189 and 122 ms and P95s of 244 and 130 ms. Loopback HTTP excludes login, WAN and rendering. | With the test dependencies below, run `python scripts/benchmark_team.py`. For model loading and inference alone use `python scripts/benchmark_inference.py --threads 2 4 --rounds 6`. |

**Screening stress test.** `python scripts/probe_screening.py` replaces each annotated rectangle in the deployed model input with its mean. None of the 69 new decisions changed. The mirrored control changed one. Shuffling pixels inside the unpadded area triggered all 16 historical negatives used for fitting. These synthetic inputs cannot estimate real-world false positives or prove that lesions are ignored. Keep manual review regardless of the film score.

**Localization limits.** `python scripts/probe_localization.py` selects 0.20 for both approaches under a validation budget of 0.5 false boxes per film on average. With ground truth available and no score filtering or suppression, raw V2 proposals could match at most 56 of 76 new lesions one-to-one. Just 4 of 20 lesions with a short side below 32 pixels after resizing had a matching proposal. Adding four overlapping crops raised the ceiling to 67 but actual hits went from 7 to 8 and false boxes from 17 to 43. This experiment is offline only. For future comparisons, fix the false-box budget on validation and report both realized false boxes per film and recall on held-out data.

## Development

| Task | Entry points |
| --- | --- |
| Workbench and animation | [Shared UI](backend/static/app.js) · [Viewer](backend/static/viewer.js) · [Film results](backend/static/study-results.js) · [Gait](backend/static/winter-gait.js) · [Snow crystals](backend/static/frost.js) |
| Models and examinations | [Registry](backend/models/registry.py) · [Screening manifest](backend/models/dinov2-fetlock-84.json) · [Model picker](backend/static/model-picker.js) |
| Browser deployment | [Boot](backend/pages/boot.js) · [Cases and IndexedDB](backend/pages/cases.js) · [Analysis](backend/pages/analysis.js) · [Inference worker](backend/pages/inference.js) |
| FastAPI service | [API and SQLite](backend/app.py) · [Analysis](backend/analysis.py) · [Tests](backend/tests/) |
| Research and training | [Film index](training/data/index_20261212.tsv) · [Data checks and training](training/data/README.md) · [Experiment archive](training/README.md) |
| Release | [Build script](scripts/build-pages.py) · [GitHub Actions](.github/workflows/deploy.yml) · [Legacy Next.js viewer](https://elfaw775.github.io/sport-model/legacy/) |

**Storage.** Pages keeps images, results and cases in IndexedDB in the current browser profile. Demo accounts share that profile's records. The FastAPI service runs the default V2 pipeline on CPU and stores demo cases in `var/cases.sqlite3`. Connect devices to the same service to share cases. Existing browser records do not sync automatically.

### Local workbench

Clone the repository and enter its directory.

```sh
git clone https://github.com/elfaw775/sport-model.git
cd sport-model
```

**macOS or Linux, Python 3.12**

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
.venv/bin/python -m uvicorn backend.app:app --host 127.0.0.1 --port 8765
```

**Windows, PowerShell and Python 3.12**

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
.\.venv\Scripts\python.exe -m uvicorn backend.app:app --host 127.0.0.1 --port 8765
```

[Open the local workbench](http://127.0.0.1:8765/#new) using the demo account. These commands bind to loopback. Use demo credentials for local testing only.

### Private team pilot

Run one FastAPI service with local persistent storage. Each member signs in separately. Members share read, edit and delete access to the same case library. The report retains the draft author and signing reviewer. Copy unsaved edits before refreshing after a conflict.

Stop the demo server first if it occupies port 8765. Activate the Python environment above. Choose unique usernames and signing names. The CLI prompts for passwords of at least 12 characters.

```bash
export SPORT_MODEL_TEAM_DIR="$HOME/equivision-private"
python -m backend.team add reader01 "Reader A"
python -m backend.team add reviewer02 "Reviewer B"
export SPORT_MODEL_ENABLE_V3=1
python -m uvicorn backend.app:app --host 127.0.0.1 --port 8765
```

- Keep `SPORT_MODEL_TEAM_DIR` set on every launch. Omitting it starts the separate demo by default. In PowerShell use `$env:SPORT_MODEL_TEAM_DIR = "$HOME/equivision-private"`. The optional V3 flag enables an experimental choice alongside the default V2.
- [Account commands](backend/team.py) include `passwd`, `enable` and `disable`. For example, `python -m backend.team disable reader01` revokes sessions and preserves cases.
- For remote access, use a restricted network and an HTTPS reverse proxy that preserves the external host and scheme. Set `SPORT_MODEL_SECURE_COOKIE=1`. Keep the SQLite file on a persistent local disk.
- After the first server startup, run `python scripts/backup_cases.py "$HOME/equivision-private/snapshot-01.sqlite3"` in the same environment. The [online backup](scripts/backup_cases.py) verifies integrity, keeps original films and account hashes, removes sessions and refuses to overwrite files. Keep a protected copy on separate media. To restore, stop the server, put the snapshot in a new private directory as `team.sqlite3`, point the directory variable there and restart. Members must log in again.

<details>
<summary><strong>Tests, evaluation, training and Pages build</strong></summary>

Activate the backend environment and use Node.js 22.15+ and pnpm 11.7. Run `pnpm dev:workbench` for workbench development. The separate `pnpm dev` command starts the legacy Next.js viewer.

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

- `pnpm test:visits` uses Chrome and a temporary database. Set `CHROME_BIN` and `PYTHON` when needed. [Browser workflow](scripts/smoke-visits.mjs)
- `python training/data/prepare_20261212.py` verifies both archives and extracts them into `work/datasets/20261212/`. Use `carpus_v1_confirmed` for carpal studies. Keep YOLO training and whole-film experiments in separate environments and retain the existing splits.
- When changing the result schema, check both analysis implementations, signed snapshots and exports. Top-level fields in historical cases describe the primary film only. Never assign them to attachments.

```bash
NEXT_PUBLIC_BASE_PATH=/sport-model/legacy SPORT_MODEL_ENABLE_V3=1 pnpm build:pages
python -m http.server 8766 --bind 127.0.0.1 --directory work/pages-build
```

[Preview Pages locally](http://127.0.0.1:8766/sport-model/). Rebuild from source to regenerate `work/pages-build/sport-model/`. Pull requests to `main` run tests and builds. The release workflow deploys from `main`.

</details>

<details>
<summary><strong>History and licensing</strong></summary>

[First browser viewer](https://github.com/elfaw775/sport-model/commit/ba251ab0eba0664cdbcc22a9ff1c14ff0f533b4b) → [Case review in FastAPI](https://github.com/elfaw775/sport-model/commit/56f4e4fb4d1f60b9f49498b463934b94b0226a61) → [Both models on Pages](https://github.com/elfaw775/sport-model/commit/058f2b53426af3671766c8e64c06e4e8f2ffdafb) → [December datasets](https://github.com/elfaw775/sport-model/commit/dcb1803c502165a142ff2da1fa8de7422e558f53) → [Per-film results and signed snapshots](https://github.com/elfaw775/sport-model/commit/0f1250eab5835612e4afc7e859b9be2692841219)

The repository has no project-wide license. Check permissions before reusing code, weights or radiographs. Third-party terms ship with the corresponding components. [DINOv2 license](backend/models/DINOv2-LICENSE.txt) · [ONNX Runtime license](backend/pages/ONNXRuntime-LICENSE.txt)

</details>

[Report an issue](https://github.com/elfaw775/sport-model/issues) · [简体中文](README.md)

# Whole-film lesion classification on 84 equine radiographs

[简体中文](README.zh-CN.md) · **English**

The image classifier answers “does this film contain an annotated lesion?” A positive film has at least one lesion annotation. The public archive contains 68 positive films, 16 negative films and 81 lesion boxes. The downloadable research head returns one score per JPG or PNG. A separate YOLO detector produces locations.

## Can different training targets reduce errors?

Using the same test films and calibration budget, we fitted a DINO patch classifier on lesion boxes and independently tuned the existing whole-film head on a class-balanced reward for a correct decision. The studies report missed positive films, false alarms and which decisions changed. The box study also checks where the highest-scoring point falls. [Box supervision](published/cv84/box-token/README.md#english) · [One-step reward and source notes](published/cv84/one-step-reward/README.md#english)

## Padding sensitivity

On ten fixed canvas conditions, the existing DINOv2 method correctly classified 82/84 films on its normal centered black canvas. Training a candidate with four mild padding variants per fitting film raised that particular score to 83/84. Both methods correctly classified the same 81/84 films under every condition. Each decision used a model and threshold fitted outside that film's test fold. These repeated decisions test sensitivity to padding in the same 84 films. The workbench uses the previously verified model. [Bilingual results, figures by condition and reproduction command](published/cv84/canvas-round2/README.md) · [Per-film scores](published/cv84/canvas-round2/scores.csv)

## What the experiments measured

| Model or control | Correct / 84 | False positives | Missed positive films |
| --- | ---: | ---: | ---: |
| Nested choice among seven frozen encoders | 83 | 0 | 1 |
| Frozen COCO YOLO11s backbone with the same probe | 80 | 2 | 2 |
| Pixel height alone | 81 | 1 | 2 |
| YOLO11s lesion detector retrained per fold | 62 | 2 | 20 |

These are internal out-of-fold predictions, one per film for seed 42. Each of five outer training sets supplied four inner folds for encoder selection and the decision threshold. The classifier's repeat totals were 83, 82 and 84 correct for seeds 42, 73 and 101, using the same 84 films each time. The downloadable research head uses DINOv2 Small with a threshold of 0.1788344393. A separate four-fold pass chose this encoder and cutoff, then fitted the head on all 84. Its fitted score on these images cannot estimate performance on future cases. [Plan](cv84/plan.md) · [Results for every model](published/cv84/summary.json) · [Fold memberships](published/cv84/folds.json) · [Primary decisions per film](published/cv84/primary-predictions.csv)

The retrained detector used the same five outer holdouts. Within each fold 50 or 51 films fitted detector weights and 17 selected a confidence threshold. The classifier probes could refit on all 67 or 68 outer-training films after inner selection. At box confidence 0.15 and intersection-over-union 0.50 the detector matched 16 of 81 annotated lesions, produced 26 false boxes and missed 65 lesions. In a post hoc check using the detector's exact fitting and calibration IDs, fixed DINOv2 Small classified 82/84 correctly. DINO alone was correct on 21 films and YOLO alone on one. The classifier supplies no coordinates. [Detector summary](published/cv84/detector-report.json) · [Detector decisions per film](published/cv84/detector-oof.csv)

The height-only rule was correct on 81 films. On 58 positives with an available disjoint, same-size comparison region, blurring the annotated region or the comparison region left every binary decision unchanged. Ten positives lacked a matching region. Image acquisition and export differences are plausible shortcuts. The dataset has no verified horse-level ID or independent external cohort. Grouping equal leading filename numbers placed 84 images in 70 candidate groups, including 14 pairs each containing one positive and one negative. This check cannot confirm horse identity. [Per-film audits and model provenance](published/evidence.zip)

An earlier experiment fitted on 59 films, chose thresholds on 13 and scored 12 historical holdout films. Its DINOv2 Small head made 0 false positives and 0 false negatives on those 12. Earlier project work had already examined this split. The later 84-film study reused all three partitions. Each published head has its own threshold. [Historical test report](published/holdout/test.json) · [Earlier experiment plan](evaluation-plan.md)

The repository also records Qwen3-VL-8B on the historical 12-film holdout. Direct reading classified 4 of 12 films correctly, and tuning on the 59 training films brought that to 6 of 12. Both variants located 2 of the 12 marked lesions. Qwen has a historical result only in this comparison. [Archived Qwen evaluation](../training/results/vision-model-scale-2026-11-18/README.md)

## Score a single image

From the repository root, use Python 3.13. The recorded NVIDIA environment used PyTorch 2.9.1, torchvision 0.24.1 and CUDA 12.8.

```powershell
py -3.13 -m venv work/venvs/image-study
$py = '.\work\venvs\image-study\Scripts\python.exe'
& $py -m pip install torch==2.9.1 torchvision==0.24.1 --index-url https://download.pytorch.org/whl/cu128
& $py -m pip install -r image-study/requirements.txt
$film = (Get-ChildItem training/data/sporthorse_v2/images/test -File | Select-Object -First 1).FullName
& $py image-study/cv84/predict84.py $film --device cuda
```

Replace `$film` with your JPG or PNG path. Single-film inference supports `--device cpu` with a compatible PyTorch installation. The first run fetches the encoder at its pinned Hugging Face revision and verifies downloaded files and the bundled head. The score crosses the included cutoff when `predicted_positive` is true. It is an experimental model score whose calibration on new horses is unknown. To run the earlier 59-film head, use `image-study/predict_image.py` with the same arguments.

## Reproduce the 84-film analysis

These commands use PowerShell from the repository root. Point each new run at a fresh directory. Published artifacts are read from `image-study/published` and fresh outputs go into the chosen work directory. Model caches can be shared across runs.

```powershell
$env:PYTHONUTF8 = '1'
$env:SPORT_XRAY_RUN = Join-Path $PWD ('work/image-study-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
$env:SPORT_XRAY_CACHE = Join-Path $env:LOCALAPPDATA 'sports-horse-xray'
$env:SPORT_XRAY_YOLO = Join-Path $env:SPORT_XRAY_CACHE 'weights/yolo11s.pt'
New-Item -ItemType Directory -Force (Split-Path $env:SPORT_XRAY_YOLO) | Out-Null
if (!(Test-Path $env:SPORT_XRAY_YOLO)) {
    curl.exe --fail --location https://github.com/ultralytics/assets/releases/download/v8.3.0/yolo11s.pt --output $env:SPORT_XRAY_YOLO
}
& $py image-study/cv84/folds.py
& $py image-study/hf_features.py --models dinov2 resnet18 --splits train val test --batch-size 6
& $py image-study/hf_features.py --models rad-dino --splits train val test --batch-size 3
& $py image-study/cv84/medical_features.py --batch-size 6
& $py image-study/cv84/vision_backbones.py --batch-size 2
& $py image-study/cv84/stability.py embed
& $py image-study/cv84/nested.py
& $py image-study/cv84/verify.py
& $py image-study/cv84/predict84.py $film --results (Join-Path $env:SPORT_XRAY_RUN 'cv84/results')
```

The frozen encoder pass uses image pixels and one unit-normalized embedding per film, including separately normalized CLS and mean patch components for the two general-purpose DINO models. Every head fits its scaler and class-balanced logistic regression on the fitting fold only. The inner loop ranks encoders by ROC-AUC, average precision and a fixed tie order, then selects an operating threshold by balanced accuracy. The frozen YOLO comparison uses a pooled COCO backbone feature. GPU batch size and software versions can affect near-tie scores. `verify.py` checks 2,772 prediction rows, 15 outer folds, thresholds and the five seed-42 saved heads.

### Localization, perturbations and grouping

```powershell
& $py image-study/with_film_data.py -- $py image-study/cv84/detection_folds.py
& $py image-study/cv84/detector_pairing.py
& $py image-study/cv84/matched_budget.py
& $py image-study/with_film_data.py -- $py image-study/cv84/selected_stability.py
& $py image-study/with_film_data.py -- $py image-study/cv84/prefix_groups.py
& $py image-study/cv84/historical59.py
& $py image-study/with_film_data.py -- $py image-study/cv84/stability.py dino
```

The five-fold detector regenerates the rotation-corrected labels from the repository's original COCO annotations. It stages the corrected dataset and each fold's training copies in temporary directories. Exiting the run or raising a Python exception cleans those directories. The work directory retains the checkpoints, logs and per-film results. You can also pass `--labels PATH_TO_PREPARED_DATASET` to reuse an existing corrected dataset that you manage. The detector and frozen-embedding routes check the SHA-256 of the official COCO weights.

The optional historical audits can reuse an existing detector benchmark. Set `SPORT_XRAY_DETECTOR_RUN` to its run directory. Run `image-study/cv84/oof_occlusion.py` with the corrected labels available under `dataset/labels`. The extra fitted-detector check `image-study/cv84/stability.py detector` also uses the historical checkpoint and corrected dataset. Both commands can use the temporary film helper above. [Historical detector recipe](../training/docs/rfdetr-cuda.md)

The dataset defaults to `training/data/sporthorse_v2`. Both the classifiers and the five-fold detector accept `SPORT_XRAY_DATA` for a byte-equivalent local copy or the temporary dataset supplied by the helper. The annotation converter reads `training/source/coco/instances_default.json` from the checkout. Cache paths default to the current user's local app data on Windows or home cache on Linux. All Hugging Face encoders are identified by revision and file digests in the three asset loaders.

The evidence ZIP contains the full outer prediction table, inner scores and thresholds, five seed-42 heads, detector boxes, paired comparisons, perturbation and occlusion audits, historical per-film predictions, feature provenance and original hash-bearing source files. The runnable copies adapt file locations for a checkout. Source hashes in the frozen experiment reports refer to the original files. Public encoder weights are fetched on demand.

## Run with temporary images

The helper fetches the selected image splits and manifest from the pinned GitHub dataset, verifies every Git blob, and removes its temporary directory when the command exits. Point the training output to a separate run directory. The detector uses its own temporary preparation of the corrected boxes.

```powershell
& $py image-study/with_film_data.py --splits train -- $py image-study/hf_features.py --models dinov2 --splits train
```

## Original YOLO11s on the same five folds

The first YOLO11s checkpoint came from a single split of 59 training, 13 validation and 12 test films. Its 12-film score answers a different question from cross-validation. To reproduce the historical method on all 84 films, start five fresh detectors from the public COCO YOLO11s weights and use the archived v2 box labels. Each detector fits 50 or 51 films, uses 17 for checkpoint and threshold selection, and predicts the remaining 16 or 17. Each film contributes exactly one held-out prediction. Model code and settings follow Ultralytics 8.4.200. The new run uses CUDA on the RTX 4070 Laptop GPU. The original run used Apple MPS.

Use the archived Ultralytics version for the original detector. Keep the run output separate from the temporary film data. Then run the independent audit against the published detector and DINOv2 Small results.

```powershell
& $py image-study/with_film_data.py --legacy-labels -- $py image-study/cv84/original_yolo.py --work $out
& $py image-study/cv84/compare_original.py --original "$out/original-yolo-report.json" --output $out
```

The original Ultralytics version disables mixed precision on MPS even when the saved configuration requests it. A CUDA mixed-precision pilot produced nonfinite validation losses and was stopped before any outer-fold predictions. All five official refits started from COCO using FP32 with AMP and TF32 disabled. They ran for 101, 79, 110, 130 and 196 epochs. All five selected checkpoints and all official training and validation curves were finite.

The three-way comparison uses a threshold chosen on each model's calibration films to balance sensitivity and specificity. Each YOLO film score is its most confident retained detection, with zero assigned when it returns no boxes. The DINOv2 Small classifier outputs a whole-film score.

| Model | Correct films | Missed positive films (of 68) | False alarms (of 16) |
|---|---:|---:|---:|
| Original YOLO11s recipe | 64/84 (76.2%) | 15 | 5 |
| Retrained YOLO11s with rotation-corrected labels | 62/84 (73.8%) | 20 | 2 |
| DINOv2 Small | 82/84 (97.6%) | 2 | 0 |

At its historical fixed evaluation threshold of 0.15, the original YOLO11s recipe also classified 64/84 correctly, with 12 misses and 8 false alarms. DINOv2 Small was selected after experiments on these data. A separate image-height control classified 81/84 correctly. Generalization across horses and acquisition sources still needs independent testing.

[Training settings from the original checkpoint](published/cv84/original-yolo-recipe.json) · [Three-model summary](published/cv84/three-model-summary.json) · [Paired film predictions](published/cv84/three-model-oof.csv) · [Individual original-recipe folds](published/cv84/original-yolo-report.json)

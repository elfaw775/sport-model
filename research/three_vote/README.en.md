# EQUIVISION fetlock localization research preview

[中文](README.md) · [Aggregate counts and folds](benchmark.json) · [Asset hashes and thresholds](assets.json)

**Research replay only.** The default V2 detector, whole-film screening, workbench and deployments are unchanged. Neither experimental output passed all gates. This branch provides no clinical diagnostic or single replacement checkpoint.

## Available modes

| Entry point | What runs | Required inputs |
|---|---|---|
| `geometry` | V2, then proposed offsets and quality filtering in five separate panels | Existing V2 ONNX, the included heads, and the pinned Microsoft encoder |
| `full` | Geometry plus the frozen three-member supplements and final corrected output | Also requires the original 15 local YOLO checkpoints, excluded from distribution |
| `evaluate` | Aggregate out-of-fold audit | Full inputs plus the original repository dataset and grouping manifest |

This branch adds 15 project-trained regression heads. Each head started from random initialization and learned from frozen image features. The five panels have three seeds each, 42, 43 and 44. The Safetensors files each contain ten tensors and no metadata. No new images, labels, per-film outputs, pretrained encoder or YOLO weights are bundled.

Every input image runs through the same five panels. Inference accepts no panel choice, film identity or source label. Each panel keeps its own heads and thresholds. There is no cross-panel recommendation. The separate evaluator selects the held-out panel **after** inference. Combining all panels on these images would mix training exposure into the estimate.

## Evidence and decision

These are retrospective out-of-fold counts on a reused comparison set of 80 films, 77 proxy groups, 87 lesions and 21 small lesions. Greedy one-to-one matching uses IoU ≥ 0.50 on the original image. Duplicates count as false boxes.

| Stage | Hits | Misses | False boxes | Precision | Original historical hits kept | Small hits |
|---|---:|---:|---:|---:|---:|---:|
| V2 | 10 | 77 | 14 | 41.7% | 3/3 | 1/21 |
| V2 plus unanimous suggestions | 16 | 71 | 14 | 53.3% | 3/3 | 4/21 |
| V2 moved, before filtering, intermediate only | 17 | 70 | 13 | 56.7% | 2/3 | 4/21 |
| Moved and filtered | 16 | 71 | 9 | 64.0% | 2/3 | 4/21 |

The unanimous route exceeded its fold 0 validation budget with seven false boxes against three allowed. The correction route met all validation budgets. Among the 12 original near misses it gained two true matches, filtered three boxes and left seven false boxes. It also lost two previous hits, one historical lesion after movement and another lesion after filtering. Net gain over the unanimous route was zero. Against V2 the paired 95% intervals were [0, 12] for the six-hit increase and [−10, 0] for the five-box reduction. The lower hit bound was not positive and historical retention failed.

All three outputs had zero alerts on the only two shared negative films. The new source contributed 69 positives and no negatives. Its negative-film false positive rate is unknown. Box precision cannot quantify whole-film accuracy. These counts do not estimate the downloadable preview's performance on new cases.

## Run from the repository root

Use Windows PowerShell, Python 3.12, a CUDA GPU and the checked-out `backend/models/yolo11s-fetlock-640.onnx`. Geometry mode needs no training images. The encoder fetch is the only model download. Existing files can be checked offline with `--verify-only`.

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

Use an original-orientation PNG or JPEG. Output uses pixel coordinates. The original detector score and estimated geometric overlap are distinct. Neither measures fracture probability. The CLI fails on missing CUDA, missing assets, or a hash mismatch.

Full replay requires separately authorized, original per-fold checkpoints with the exact digests in [assets.json](assets.json). No archive means full replay is unavailable. The program never substitutes another panel, recorded predictions or a newly refitted detector.

```powershell
& $py -m pip install -r training/retrain/requirements.txt
$cv = ".\work\retrain\fetlock-153\yolo\cv"
& $py -m research.three_vote.preview --mode full --rad-dir $rad --cv-root $cv --image ".\example.png"
& $py -m research.three_vote.evaluate --rad-dir $rad --cv-root $cv
```

## Frozen rules

1. V2 uses confidence 0.20 and NMS 0.50. Each of the three detectors per panel has its own box refinement head. An addition requires an above-threshold fused proposal plus spatial agreement at IoU ≥ 0.50 with each member's above-threshold proposal. V2 has priority when overlap exceeds 0.50.
2. Freeze those additions before moving any V2 box. Average the three heads' normalized center displacements and log-size changes after bounding them to ±0.4 and ±0.7 respectively and multiplying by 0.65. Preserve ordering. New duplicates still count as errors.
3. Re-estimate mean quality at the moved box. Only validation images calibrated the gate, with `13 × false boxes ≤ 3 × validation images`. The five thresholds are 0.70, 0.50, 0.60, 0.20 and 0.50. Test scores do not alter them.
4. These repeatedly examined proxy groups may not correspond to unique horses. A new horse-separated evaluation with independently reviewed negatives from matching sources is still needed.

[Microsoft's model card](https://huggingface.co/microsoft/rad-dino) lists MIT and describes research use only, excluding clinical use. The encoder revision is `110cbc18d5133582e320b43d53bf5c44e410c936`. Review [Ultralytics licensing](https://www.ultralytics.com/blog/yolo-training-data-dataset-license) before using external detectors. This directory leaves the [repository's licensing status](../../docs/development.md#许可) unchanged.

Stop the command to leave the preview. No services, routes, model registration, migrations or deployment changes are involved.

"""Assemble the public workbench and the previous YOLO viewer into the Pages artifact."""
import argparse
import os
import re
from pathlib import Path
import hashlib
import json
import shutil
import subprocess
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.demo_library import demo_library
from scripts.build_sample_results import header, public_images, OUTPUTS
from backend.models.registry import DETECTORS, DINO_SHA256, FETLOCK_SLOT, MODEL_SLOTS


def write_model_chunks(models_dir, models):
    chunks = models_dir / "chunks"
    chunks.mkdir()
    manifests = []
    for model, expected in models:
        digest = hashlib.sha256()
        parts = []
        with model.open("rb") as stream:
            while part := stream.read(4 * 1024 * 1024):
                digest.update(part)
                part_hash = hashlib.sha256(part).hexdigest()
                (chunks / f"{part_hash}.bin").write_bytes(part)
                parts.append({"sha256": part_hash, "bytes": len(part)})
        sha256 = digest.hexdigest()
        if sha256 != expected:
            raise SystemExit(f"Unverified ONNX export: {model.name}")
        manifest = {"file": model.name, "sha256": sha256, "bytes": model.stat().st_size, "parts": parts}
        (chunks / f"{sha256}.json").write_text(json.dumps(manifest), encoding="utf-8")
        manifests.append(manifest)
    return manifests


def model_pack(weights, manifests, enabled):
    # A reproducible, uncompressed ZIP lets browsers read fixed 4 MiB slices.
    # Only the offsets and hashes in our pinned catalog are ever trusted.
    # The portable copy stays outside the Pages artifact.
    name = "EQUIVISION-" + "-".join(key.upper() for key in enabled) + ".zip"
    target = ROOT / "work" / name
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_STORED) as package:
        for (file, _), manifest in zip(weights, manifests, strict=True):
            package.writestr(zipfile.ZipInfo(file.name), file.read_bytes())
            info = package.getinfo(file.name)
            manifest["offset"] = info.header_offset + 30 + len(file.name.encode("ascii"))
        for file in [ROOT / "backend/models/DINOv2-LICENSE.txt", ROOT / "backend/pages/ONNXRuntime-LICENSE.txt"]:
            package.writestr(zipfile.ZipInfo(file.name), file.read_bytes())
    return dict(name=name, bytes=target.stat().st_size, files=manifests)


def package_samples(output, catalog):
    originals = {digest:len(raw) for digest, raw in public_images()}
    for spec in catalog["detectors"]:
        key = spec["key"]
        data = OUTPUTS[key].read_bytes()
        table = json.loads(data)
        rows = table.pop("images")
        if (table != header(key) or rows.keys() != originals.keys() or
            any(row["screening"]["model"] != catalog["screening"]["model_id"] or
                row["screening"]["threshold"] != catalog["screening"]["threshold"] for row in rows.values())):
            raise SystemExit(f"Stale sample results for {key}, rerun scripts/build_sample_results.py")
        (output / OUTPUTS[key].name).write_bytes(data)
        spec.update(sample_sha256=hashlib.sha256(data).hexdigest(), sample_sizes=sorted(set(originals.values())))


def package_models(output, enabled, runtime_bytes):
    source = ROOT / "backend/models"
    models = output / "models"
    models.mkdir()
    specs = [DETECTORS[key] for key in enabled]
    dino = json.loads((source / "dinov2-fetlock-84.json").read_text())
    if dino["file"] != FETLOCK_SLOT["screening"] or dino["sha256"] != DINO_SHA256:
        raise SystemExit("Unexpected screening model")
    for slot in MODEL_SLOTS:
        if slot["status"] == "active" and not any(
                spec["key"] == slot["detector"] and spec["slot_id"] == slot["id"] for spec in specs):
            raise SystemExit(f'No matching detector packaged for {slot["id"]}')
    weights = [(dino["file"], DINO_SHA256)] + [(d["filename"], d["sha256"]) for d in specs]
    for name in ("dinov2-fetlock-84.json", "DINOv2-LICENSE.txt"):
        shutil.copy2(source / name, models / name)
    # The browser verifies and reassembles the chunks. Do not ship a second
    # copy of each ONNX file alongside its content-addressed parts.
    runtime = output / "ort" / "ort-wasm-simd-threaded.wasm"
    wasm_sha = hashlib.sha256(runtime.read_bytes()).hexdigest()
    exports = [(source / name, sha) for name, sha in weights] + [(runtime, wasm_sha)]
    manifests = write_model_chunks(models, exports)
    pack = model_pack(exports, manifests, enabled)
    # Retain the monolithic WASM URL for tabs still running an older loader.
    catalog = dict(pack=pack, wasm_sha256=wasm_sha, default=FETLOCK_SLOT["detector"], runtime_bytes=runtime_bytes, screening_sha256=DINO_SHA256,
                   screening_bytes=(source / dino["file"]).stat().st_size,
                   screening={k: dino[k] for k in ("file", "sha256", "model_id", "threshold")},
                   slots=MODEL_SLOTS,
                   detectors=[dict(spec, bytes=(source / spec["filename"]).stat().st_size) for spec in specs])
    for spec in catalog["detectors"]:
        key = spec["key"]
        name = "example-reports.json" if key == "v2" else f"example-reports-{key}.json"
        payload = (output / "static" / name).read_bytes()
        spec["report_sha256"] = hashlib.sha256(payload).hexdigest()
        rows = json.loads(payload)
        if [r["id"] for r in rows] != ["18", "75"] or any(
                r["model"] != spec["model_id"] or r["threshold"] != spec["threshold"] for r in rows):
            raise SystemExit(f"Unexpected example report metadata: {name}")
    package_samples(output, catalog)
    data = json.dumps(catalog, ensure_ascii=False, separators=(",", ":")).encode()
    (models / "detectors.json").write_bytes(data)
    # Pin the generated allowlist in the JS module graph (including the service worker).
    (output / "model-pins.js").write_text(
        f'export const catalogHash = "{hashlib.sha256(data).hexdigest()}";\n', encoding="utf-8")


# A version on boot.js alone does not propagate to imported modules. Keep the
# entire Pages graph together, including service workers and the pinned catalog.
ASSET_URL = re.compile(r"""(?P<quote>["'])(?P<path>(?:\.\.?/[^"'\s?]+\.(?:m?js|css|json)|samples/catalog\.json))(?P=quote)""")


def version_assets(output, version):
    def rewrite(match):
        url, quote = match["path"], match["quote"]
        if not (page.parent / url).is_file():
            raise ValueError(f"Missing Pages dependency: {page.name} -> {url}")
        return f"{quote}{url}?v={version}{quote}"

    # Leave the legacy app, binary weights and content-addressed chunks untouched.
    for directory in (output, output / "static"):
        for page in directory.iterdir():
            if page.suffix in {".html", ".js"}:
                page.write_text(ASSET_URL.sub(rewrite, page.read_text()))


def build(enable_v3=False):
    output = ROOT / "work/pages-build/sport-model"
    legacy = ROOT / "out"
    if not (legacy / "index.html").is_file():
        raise SystemExit("Build the legacy Next.js export first (see README.md).")
    if output.exists():
        if not (output / ".nojekyll").is_file():
            raise SystemExit(f"Previous output directory cannot be identified: {output}")
        shutil.rmtree(output)
    output.mkdir(parents=True)
    (output / ".nojekyll").touch()
    shutil.copytree(legacy, output / "legacy")
    static = ROOT / "backend/static"
    exclude = ["index.html"] if enable_v3 else ["index.html", "example-reports-v3.json"]
    shutil.copytree(static, output / "static", ignore=shutil.ignore_patterns(*exclude))
    for name in ("boot.js", "detectors.js", "service-worker.js", "cases.js", "analysis.js", "review.js", "inference.js", "model-client.js",
                 "model-download.js", "model-pack.js", "sample-lookup.js", "layer-export.js"):
        shutil.copy2(ROOT / "backend/pages" / name, output)
    version = subprocess.check_output(["git", "rev-parse", "--short=12", "HEAD"], cwd=ROOT, text=True).strip()
    if enable_v3:
        version += '-v3'
    index = (static / "index.html").read_text().replace('./static/app.js', './boot.js')
    (output / "index.html").write_text(index.replace('<meta charset="utf-8">', f'<meta charset="utf-8">\n  <meta name="workbench-version" content="{version}">'))
    examples = output / "static/examples.html"
    examples.write_text(examples.read_text().replace('<html lang="zh-CN">', '<html lang="zh-CN" data-storage="browser">'))
    runtime = ROOT / "node_modules/onnxruntime-web/dist"
    ort = output / "ort"
    ort.mkdir()
    for name in ("ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"):
        shutil.copy2(runtime / name, ort)
    package_models(output, ["v2", "v3"] if enable_v3 else ["v2"], sum(p.stat().st_size for p in ort.iterdir()))
    shutil.copy2(ROOT / "backend/pages/ONNXRuntime-LICENSE.txt", ort / "LICENSE.txt")
    vendor = output / "vendor"
    vendor.mkdir()
    fflate = ROOT / "node_modules/fflate"
    shutil.copy2(fflate / "esm/browser.js", vendor / "fflate.js")
    shutil.copy2(fflate / "LICENSE", vendor / "fflate-LICENSE.txt")
    catalog, files = demo_library(ROOT / "training/data/sporthorse_v2")
    if len(catalog) != 84:
        raise SystemExit(f"Pages requires 84 study films, found {len(catalog)}")
    samples = output / "samples"
    samples.mkdir()
    names = {}
    for item in catalog:
        file = item["filename"]
        names[files[file]] = file
        shutil.copy2(files[file], samples / file)
        del item["url"]
    aliases = {alias: names[source] for alias, source in files.items() if alias != names[source]}
    (samples / "catalog.json").write_text(json.dumps({"catalog":catalog,"aliases":aliases}, ensure_ascii=False))
    version_assets(output, version)
    print(f"Built {output} with {len(catalog)} radiographs ({version})")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--with-v3", action="store_true", help="Also package the experimental V3 locator")
    parser.add_argument("--without-v3", action="store_true", help="Package only the active V2 locator (default)")
    args = parser.parse_args()
    enable_v3 = (args.with_v3 or os.environ.get("SPORT_MODEL_ENABLE_V3") == "1") and not args.without_v3
    build(enable_v3)

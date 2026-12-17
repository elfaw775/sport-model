"""Fetch only three pinned public model files, or verify a local copy. No image input."""
import argparse
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen

from .preview import index, verify


def prepare(destination: Path, offline=False):
    spec = index()["rad"]
    destination.mkdir(parents=True, exist_ok=True)
    for name, expected in spec["files"].items():
        path = destination / name
        if not path.exists() and not offline:
            address = f"https://huggingface.co/{spec['repo']}/resolve/{spec['revision']}/{name}"
            with TemporaryDirectory(dir=destination) as folder:
                temporary = Path(folder) / name
                with urlopen(address, timeout=120) as response, temporary.open("xb") as output:
                    shutil.copyfileobj(response, output)
                verify(temporary, expected)
                if not path.exists():
                    temporary.rename(path)
        verify(path, expected)
        print("verified", name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rad-dir", type=Path, required=True)
    parser.add_argument("--verify-only", action="store_true")
    args = parser.parse_args()
    prepare(args.rad_dir, args.verify_only)

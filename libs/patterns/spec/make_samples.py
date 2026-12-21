"""
Build the shared sample files in `samples/`.

Each sample holds made-up candles and what the Python finder reports for them.
The Python tests and the JavaScript tests both read these files, so the two
halves of the library always agree on the data format.

    python libs/patterns/spec/make_samples.py           # rewrite the files
    python libs/patterns/spec/make_samples.py --check   # fail if any file is out of date
"""

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
PY = HERE.parent / "python"
sys.path[:0] = [str(PY / "src"), str(PY / "tests")]

from helpers import random_walk, sample_series  # noqa: E402

from quantqbit_patterns import scan  # noqa: E402


def build():
    samples = {}
    for name, (kind, candles) in sample_series().items():
        samples[name] = {"name": name, "expected_kind": kind, "candles": candles, "report": scan(candles)}
    walk = random_walk(n=400, seed=7, step=300)
    samples["random-walk"] = {"name": "random-walk", "expected_kind": None, "candles": walk, "report": scan(walk)}
    return samples


def render(sample):
    return json.dumps(sample, indent=1, sort_keys=True) + "\n"


def main(argv):
    check = "--check" in argv
    stale = []
    for name, sample in build().items():
        path = HERE / "samples" / f"{name}.json"
        text = render(sample)
        if check:
            if not path.exists() or path.read_text(encoding="utf-8") != text:
                stale.append(path.name)
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8", newline="\n")
            print("wrote", path.name)
    if stale:
        print("out of date:", ", ".join(stale))
        print("run: python libs/patterns/spec/make_samples.py")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))

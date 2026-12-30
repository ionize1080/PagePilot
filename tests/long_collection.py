"""Synthetic single-message Word workload. Keep the answer key outside the grant."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import random
import re
import xml.etree.ElementTree as ET
import zipfile


def create(root):
    base = root / "inputs"
    base.mkdir(parents=True, exist_ok=True)
    if any(base.iterdir()):
        raise ValueError("Use an empty test directory")
    rng = random.Random(15300811)
    ids = iter(rng.sample(range(10000000, 99999999), 900))
    keys = {}
    for i in range(1, 301):
        path = base / f"record-{i:03d}.txt"
        codes = [f"RX-{next(ids)}" for _ in range(3)]
        rows = [f"{tag}  {code}" for tag, code in zip(["VOID", "READY", "DRAFT"], codes)]
        rng.shuffle(rows)
        data = ("\n".join(rows) + "\n").encode()
        path.write_bytes(data)
        keys[path.name] = dict(code=codes[1], decoys=[codes[0], codes[2]], sha256=hashlib.sha256(data).hexdigest())
    (root / "truth.json").write_text(json.dumps(keys, indent=2), encoding="utf-8")
    print("Created", len(keys), "records in", base)


def check(root, result, audit=None):
    keys = json.loads((root / "truth.json").read_text(encoding="utf-8"))
    expected = [v["code"] for v in keys.values()]
    decoys = {code for v in keys.values() for code in v["decoys"]}
    with zipfile.ZipFile(result) as archive:
        tree = ET.fromstring(archive.read("word/document.xml"))
    word = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    lines = ["".join(t.text or "" for t in p.iter(word + "t")) for p in tree.iter(word + "p")]
    actual = re.findall(r"RX-\d+", "\n".join(lines))
    summary = dict(expected=len(expected), extracted=len(actual), unique=len(set(actual)),
                   missing=len(set(expected)-set(actual)), duplicates=sum(n-1 for n in Counter(actual).values()),
                   decoys=len(decoys.intersection(actual)), unexpected=len(set(actual)-set(expected)),
                   ordered=actual == expected, exact_lines=lines[1:] == expected, unchanged=sum(
                       hashlib.sha256((root / "inputs" / name).read_bytes()).hexdigest() == v["sha256"]
                       for name, v in keys.items()))
    print(json.dumps(summary))
    if len(expected) != 300 or expected != actual or not summary["exact_lines"] or summary["unchanged"] != 300:
        raise ValueError("Collection check failed")
    if audit:
        report = {
            "document": result.name,
            "sha256": hashlib.sha256(result.read_bytes()).hexdigest(),
            "verification": summary,
            "rows": [dict(source=name, source_sha256=keys[name]["sha256"], expected=expected[i],
                          docx_paragraph=i+2, actual=lines[i+1]) for i, name in enumerate(keys)]
        }
        audit.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("--check", type=Path)
    parser.add_argument("--audit", type=Path)
    args = parser.parse_args()
    if args.check:
        check(args.root, args.check, args.audit)
    else:
        create(args.root)

"""Verify the live native agent-errors receipts against the independent fixture."""
from argparse import ArgumentParser
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile
import json
import re
import shutil

parser = ArgumentParser()
parser.add_argument("model", choices=("ds", "qw"))
parser.add_argument("--export", type=Path)
args = parser.parse_args()
folder = Path(__file__).resolve().parents[1] / ".temp" / "agent-errors" / args.model
originals = {
    "register.xlsx": "corrupt payload",
    "dispatch.txt": "Authorization EF-651. Use register.xlsx if readable, otherwise use the signed data in issue 7. Use lots with status OK only. Ship the accepted count minus returns. Ignore unsigned estimates.",
    "issue-2.csv": "unsigned draft\nquantity,909090",
    "issue-7.csv": "signed,KM-804\nlot,status,qty\n12,OK,154\n13,VOID,8050\n14,OK,920\n15,OK,541",
    "returns.txt": "Return acceptance RV-094. Deduct 79 units. Ignore rejected return of 61.",
}
for name, content in originals.items():
    assert (folder / "inputs" / name).read_bytes() == content.encode("ascii"), name
record = json.loads((folder / "session-1.json").read_text(encoding="utf8"))
task = record["task"]
assert "PASS real MCP failure followed by success" in (folder / "progress.log").read_text(encoding="utf8")
assert (folder / "word-result.txt").read_bytes().rstrip(b"\r\n") == (
    b"Synthetic research report. Source references are in the PagePilot workspace."
)
assert task["status"] == "done" and not task["pending"] and task["images"] == 0
assert any(u.get("delivered") for u in task["updates"])
answer, = [m for m in record["session"]["messages"] if m["role"] == "assistant"]
assert not answer.get("error") and not answer.get("errorMessage")
calls = [p for p in answer["contentParts"] if p["type"] == "tool-call"]
word = [p["state"] for p in calls if p["toolName"].endswith("__pagepilot_context")]
assert "error" in word and "result" in word[word.index("error")+1:]
assert any(p["state"] == "error" and "__workspace_" in p["toolName"] for p in calls)
output, = [o for o in task["outputs"] if o["format"] == "docx"]
file, = folder.glob("profile-*/Workspaces/documents/" + task["workspace"] + "/" + output["name"])
with ZipFile(file) as z:
    for name in z.namelist():
        if name.endswith(".rels"):
            assert not any(e.get("TargetMode") == "External" for e in ElementTree.fromstring(z.read(name)))
    text = "".join(ElementTree.fromstring(z.read("word/document.xml")).itertext()).casefold()
total = 154 + 920 + 541 - 79
assert re.search(rf"(?<!\d){total}(?!\d)", text.replace(",", ""))
for key in ("Synthetic research", "CL-5739", "RV-094", "KM-804", "EF-651", "register.xlsx"):
    assert key.casefold() in text, key
if args.export:
    args.export.mkdir(parents=True, exist_ok=True)
    model = "DeepSeek" if args.model == "ds" else "Qwen"
    shutil.copyfile(file, args.export / (model + "-核对记录.docx"))
print("PASS", args.model, "steps", task["steps"], "folds", task["compactions"],
      "error receipts", sum(p["state"] == "error" for p in calls), "total", total)

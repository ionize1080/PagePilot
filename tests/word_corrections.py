"""Only the synthetic WordCorrections host can supply this private session."""
import json
import os
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from mcp_client import Client
from docx import Document

root = Path(__file__).resolve().parents[1]
qa = Path(os.environ["PP_PROOF"])
file = qa / "proof.docx"
assert qa.parent == root / ".temp" and qa.name.startswith("word-corrections-")
client = Client(root/"dist", dict(pipe=os.environ["PAGEPILOT_PIPE"], token=os.environ["PAGEPILOT_TOKEN"]))

def call(name, **args):
    result = client.call(name,args)
    assert not result.get("isError"), result
    value = json.loads(result["content"][0]["text"])
    assert "error" not in value, value
    return value

def context():
    d = call("pagepilot_context")["document"]
    assert Path(d["path"]) == file
    return d

def reject(name, code, **args):
    before = list((qa/"DataDirectory"/"backups").glob("*.xml"))
    r = client.call(name,args)
    assert r.get("isError") and r["content"][0]["text"].endswith("[PP_NO_COMMIT] WORD_"+code), r
    assert len(before)==len(list((qa/"DataDirectory"/"backups").glob("*.xml")))
    print("PASS", name, code, "before backup")

try:
    first = context()
    initial=call("pagepilot_selection",document=first["path"])
    assert initial["collapsed"] and initial["text"]=="" and initial["story"]==1
    name = "word_live_replace_text"
    reject(name,"FIND_INPUT",filename=first["path"],find_text="a"*256,replace_text="a")
    reject(name,"FIND_INPUT",filename=first["path"],find_text="a",replace_text="\x07")
    reject(name,"TRACKING",filename=first["path"],find_text="a",replace_text="b",track_changes=True)
    assert call(name, filename=first["path"], find_text="Proof 77", replace_text="Proof 88")["replacements"] == 1
    print("PASS replace with selection-only movement")
    prior = context()
    reject(name,"CHANGED",filename=prior["path"],find_text="11.10",replace_text="unused")
    current = context()
    assert current["revision"] != prior["revision"] and "User edit" in current["paragraphs"][4]["text"]
    receipt=call("word_live_save",filename=current["path"])
    assert receipt['verified'] and receipt['saved'] and Path(receipt['path'])==file
    assert Document(file).paragraphs[0].text=="Proof 88"
    print("PASS selection-only movement during approved save")
    selected=call("pagepilot_selection",document=first["path"],max_chars=2)
    assert selected["ordinaryText"] and selected["truncated"] and selected["text"]=="ro",selected
    batch = "pagepilot_replace_batch"
    changes = [dict(paragraph=2+i//2, old=old, new=new)
               for i,(old,new) in enumerate([("11.10","7.0"),("22.20","930.20"),("33.30","35"),("44.40","555.55")])]
    args = dict(document=current["path"], expected_revision=current["revision"])
    reject(batch, "CHANGED", **dict(args,expected_revision=prior["revision"]),replacements=changes)
    reject(batch, "AMBIGUOUS@3", **args,replacements=changes[:2]+[dict(paragraph=4,old="P",new="Y")])
    reject(batch, "OVERLAP@5", **args,replacements=changes+[changes[0]])
    reject(batch, "UNSUPPORTED@5", **args,replacements=changes+[dict(paragraph=6,old="11.10",new="X")])
    reject(batch, "INVALID@1", **args,replacements=[dict(paragraph=2,old="A",new="\r")])
    assert context()["revision"]==current["revision"]
    result=call(batch, **args, replacements=changes)
    assert result["status"]=="completed" and result["count"]==4 and not result["saved"], result
    assert Path(result["backup"]).is_file()
    after=context()
    assert after["paragraphs"][1]["text"]=="A=7.0 B=930.20\r" and after["paragraphs"][2]["text"]=="C=35 D=555.55\r"
    assert Document(file).paragraphs[1].text=="A=11.10 B=22.20"
    print("PASS 4 related corrections, one approved batch, changed lengths, tables and disk preserved")
    reject(name,"DENIED",filename=current["path"],find_text="Proof 88",replace_text="unused")
    call("word_live_save",filename=current["path"])
    doc=Document(file)
    assert [p.text for p in doc.paragraphs[:5]]==["Proof 88","A=7.0 B=930.20","C=35 D=555.55","Repeat P P","User edit Tail"]
    assert doc.tables[0].cell(0,0).text=="11.10" and doc.tables[0].cell(1,1).text=="44.40"
    print("PASS explicit save, disk contents include concurrent edit and unchanged original table")
    offline=qa/"draft.docx"
    draft=Document()
    p=draft.add_paragraph("开头")
    p.add_run("甲").bold=True
    p.add_run("乙及甲乙").italic=True
    draft.save(offline)
    reject("track_replace","FILE_MISS",filename=str(offline),old_text="missing",new_text="none")
    normal=call("search_and_replace",filename=str(offline),find_text="甲乙",replace_text="丙丁")
    assert normal["replacements"]==2 and Document(offline).paragraphs[0].text=="开头丙丁及丙丁",normal
    changes=call("track_replace",filename=str(offline),old_text="丙丁",new_text="丙丁甲")
    assert changes["replacements"]==2,changes
    assert len(list((qa/"DataDirectory"/"backups").glob("*-draft.docx")))==2
    print("PASS file MCP across runs, exact occurrence count, overlapping replacement text and backup")
finally:
    client.close()

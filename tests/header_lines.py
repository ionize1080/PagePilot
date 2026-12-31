"""Only the synthetic WordCorrections host can supply this private session."""
import json
import os
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from mcp_client import Client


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
    current=context()
    path=current["path"]
    assert current["saved"]
    inspect="pagepilot_header_lines"
    remove="pagepilot_remove_header_lines"
    headers=call(inspect,document=path)
    assert headers["revision"]==call(inspect,document=path)["revision"], "unstable shape fingerprint"
    assert context()["saved"] and not headers["warnings"]
    def primary(report):
        return next(g for g in report["groups"] if g["type"]==1 and g["section"]==1)
    def choose(report, edge):
        return next(b["target"] for b in primary(report)["borders"] if b["removable"] and b["target"]["edge"]==edge)
    assert primary(headers)["through"]==2 and any(b["empty"] for b in primary(headers)["borders"])
    assert any(g["type"]==2 and g["lineShapes"]==1 for g in headers["groups"])
    assert any(g["section"]==3 and g["tables"]==1 for g in headers["groups"])
    assert all(b["target"]["paragraph"]>1 for g in headers["groups"] if g["tables"] for b in g["borders"])
    paged=call(inspect,document=path,start=2,count=1)
    assert paged["nextStart"]==3 and primary(paged)["through"]==2
    target=choose(headers,"bottom")
    req=dict(document=path,expected_revision=headers["revision"],area="header")
    reject(remove,"LINKED",**req,targets=[dict(target,through=1)])
    reject(remove,"OVERLAP",**req,targets=[target,target])
    reject(remove,"CHANGED",**dict(req,expected_revision=current["revision"]),targets=[target])
    reject(remove,"UNSUPPORTED",**req,targets=[dict(target,section=3,through=3)])
    reject("pagepilot_object_edit","STALE_HANDLE",document=path,handle="expired",operation="delete")
    reject("pagepilot_object_create","OBJECT_INVALID",document=path,kind="bookmark",scope={},parameters=dict(name=" "))
    reject("pagepilot_object_edit","ARGUMENTS",document=path,properties={})
    foot=call("pagepilot_objects",document=path,kind="range",scope=dict(area="footer",section=1,type=1))
    handle=foot["objects"][0]["handle"]
    reject("pagepilot_object_edit","OBJECT_INVALID",document=path,handle=handle,operation="text")
    reject("pagepilot_object_edit","OBJECT_INVALID",document=path,handle=handle,operation="text",parameters=dict(text="erase PAGE"))
    reject("pagepilot_object_create","OBJECT_INVALID",document=path,kind="table",scope={})
    assert context()["saved"]
    result=call(remove,**req,targets=[target])
    assert result["status"]=="completed" and result["count"]==1 and Path(result["backup"]).is_file(),result
    after=call(inspect,document=path)
    assert [b["target"]["edge"] for b in primary(after)["borders"]]==["top"]
    reject(remove,"CHANGED",**req,targets=[target])
    footers=call(inspect,document=path,area="footer")
    assert primary(footers)["fields"]==1
    result=call(remove,document=path,area="footer",expected_revision=footers["revision"],targets=[choose(footers,"top")])
    assert result["status"]=="completed"
    assert not primary(call(inspect,document=path,area="footer"))["borders"]
    assert context()["revision"]==current["revision"] and not context()["saved"]
    print("PASS targeted header/footer changes and 11 rejected requests without approval")
finally:
    client.close()

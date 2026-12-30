"""Read-only live MCP test. Requires the isolated QA COM registration and synthetic Word file."""
from pathlib import Path
import json,sys,base64,io
sys.path.insert(0,str(Path(__file__).resolve().parent))
from mcp_client import Client
import win32com.client
from docx import Document
from PIL import Image

root=Path(__file__).resolve().parents[1]
folder=root/'.temp/word-qa'
fixture=folder/'word-pages.docx'
value=win32com.client.GetActiveObject('Word.Application').COMAddIns.Item('PagePilotQa.Connect').Object.GetMcpSession
client=Client(root/'.temp/agent-final/dist',json.loads(value() if callable(value) else value))
def context(**args):
    r=client.call('pagepilot_context',args)
    assert not r.get('isError'),str(r)[:220]
    return json.loads(r['content'][0]['text'])['document']
try:
    doc=context(start=1,count=1,max_chars=128)
    assert Path(doc['path']).resolve()==fixture.resolve()
    store=folder/'page-revision.txt'
    rev=doc['revision']
    if '--stale' in sys.argv:
        prior=store.read_text()
        assert prior!=rev
        r=client.call('pagepilot_context',dict(start=3,count=1,offset=127,max_chars=128,expected_revision=prior))
        assert r.get('isError') and '版本' in r['content'][0]['text'],str(r)[:180]
        print('PASS changed text rejected prior revision')
    else:
        store.write_text(rev)
        expected=[p.text+'\r' for p in Document(fixture).paragraphs]
        first=context(start=3,count=1,max_chars=128)
        assert first['nextOffset']==127 and first['nextStart']==3
        bad=client.call('pagepilot_context',dict(start=3,offset=128,max_chars=128))
        assert bad.get('isError')
        data=['']*len(expected)
        start,offset=1,0
        for i in range(80):
            page=context(start=start,offset=offset,count=17,max_chars=937,expected_revision=rev)
            for item in page['paragraphs']:
                pos=item['index']-1
                assert item['textOffset']==len(data[pos].encode('utf-16-le'))//2
                data[pos]+=item['text']
            if not page['truncated']:break
            start,offset=page['nextStart'],page['nextOffset']
        assert data==expected, [(i,len(a),len(b)) for i,(a,b) in enumerate(zip(data,expected)) if a!=b][:5]
        print('PASS',len(data),'paragraphs in',i+1,'pages. UTF16 boundary intact, bad offset blocked')
        for region in [None,[220,50,810,580]]:
            r=client.call('pagepilot_view',dict(document=doc['path'],region=region))
            assert not r.get('isError'),str(r)[:220]
            content=r['content']
            img=Image.open(io.BytesIO(base64.b64decode(content[1]['data'])))
            assert img.width<=1568 and img.height<=1568
            print('PASS viewport',region,img.size)
            img.save(folder/('detail.jpg' if region else 'pane.jpg'))
        invalid=client.call('pagepilot_view',dict(document='unrelated.docx'))
        assert invalid.get('isError')
        print('PASS wrong document blocked')
finally:
    client.close()

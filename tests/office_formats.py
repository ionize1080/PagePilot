"""Synthetic compatibility containers. Optional --legacy-excel uses a private Excel instance."""
import base64
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import uuid
from zipfile import ZipFile
root=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root/'bridge'))
sys.path.insert(0,str(root/'tests'))
import workspace_files as wf
from workspace_regression import fixtures
from workspace_analysis import load_table
from workspace_excel import read as cells

with tempfile.TemporaryDirectory(prefix='pp-office-') as tmp:
    home=Path(tmp)
    docs=fixtures(home/'docs')
    wid=uuid.uuid4().hex
    os.environ['PAGEPILOT_WORKSPACES']=tmp
    (home/(wid+'.json')).write_text(json.dumps(dict(id=wid,sources=[dict(id='qa',kind='folder',path=str(docs))])))
    def fid(name):
        return wf.file_id(dict(id='qa'),name)
    def read(name):
        return ' '.join(t['text'] for t in wf.read_file(wid,fid(name),count=40)['units'])
    for ext,source,needle in [('wps','report.docx','ORCHID'),('wpt','report.docx','ORCHID'),
                              ('dps','slides.pptx','ORCHID'),('dpt','slides.pptx','ORCHID'),
                              ('et','revenue.xlsx','East'),('ett','revenue.xlsx','East')]:
        name='office.'+ext
        shutil.copy(docs/source,docs/name)
        assert needle in read(name)
        assert wf.search_file(wid,fid(name),query=needle)['hits']
        outline=wf.outline_file(wid,fid(name))
        if ext in ('et','ett'):
            assert outline['sheet_count']==2
            assert cells(wid,fid(name),sheet='Revenue',cell_range='A2:A2')['values']==[['East']]
            assert load_table(docs/name,'Revenue',1)[1][0][0]=='East'
        else:
            assert outline['image_count']>0
        print('PASS compatible OOXML',ext)
    for ext,source in [('wps','legacy.doc'),('dps','legacy.ppt'),('et','legacy.xls')]:
        binary=root/'.temp/workspace-tests/references'/source
        if ext=='et' and '--legacy-excel' in sys.argv:
            import win32com.client
            binary=home/'legacy.xls'
            app=win32com.client.DispatchEx('Excel.Application')
            try:
                app.Visible=False
                app.DisplayAlerts=False
                book=app.Workbooks.Add()
                book.Worksheets(1).Cells(1,1).Value='ORCHID'
                book.SaveAs(str(binary),56)
                book.Close(False)
            finally:
                app.Quit()
        if binary.exists():
            name='binary.'+ext
            shutil.copy(binary,docs/name)
            assert read(name).strip()
            print('PASS binary',ext)
    (docs/'bogus.et').write_bytes((docs/'report.docx').read_bytes())
    (docs/'bad.wpt').write_bytes(b'not a word processor file')
    for name in ('bogus.et','bad.wpt'):
        try: read(name)
        except ValueError as e: assert 'WPS' in str(e)
        else:raise AssertionError(name)
    print('PASS rejected incompatible content without reading as plaintext')
    with ZipFile(docs/'layout.ofd','w') as z:
        z.writestr('OFD.xml','<OFD><DocBody><DocRoot>Doc_0/Document.xml</DocRoot></DocBody></OFD>')
        z.writestr('Doc_0/Document.xml','<Document><Pages><Page BaseLoc="Pages/1.xml"/><Page BaseLoc="Pages/0.xml"/></Pages></Document>')
        for i in (0,1):z.writestr(f'Doc_0/Pages/{i}.xml',f'<Page><TextObject><TextCode>第{i}页</TextCode></TextObject></Page>')
    assert read('layout.ofd')=='第1页 第0页'
    for ext in ['xps','oxps']:
        name='layout.'+ext
        with ZipFile(docs/name,'w') as z:
            z.writestr('root.fdseq','<FixedDocumentSequence><DocumentReference Source="/doc/index.fdoc"/></FixedDocumentSequence>')
            z.writestr('doc/index.fdoc','<FixedDocument><PageContent Source="Pages/1.fpage"/></FixedDocument>')
            z.writestr('doc/Pages/1.fpage','<FixedPage><Glyphs UnicodeString="Page QA"/></FixedPage>')
        assert read(name)=='Page QA'
    for ext in ['uot','uos','uop','uof']:
        with ZipFile(docs/('u.'+ext),'w') as z:
            z.writestr('content.xml','<uof><文本串_415B>核验</文本串_415B><数值>123</数值></uof>')
        assert read('u.'+ext)=='核验 123'
    for ext in ('fodp','fodt','fods','fodg'):
        (docs/('flat.'+ext)).write_text('<document><p>Yes <span>OK</span></p></document>')
        assert read('flat.'+ext)=='Yes OK'
    print('PASS OFD page order, XPS/OXPS, four UOF text variants, flat OpenDocument')

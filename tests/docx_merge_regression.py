"""Round trips for the managed merge_documents implementation and receipt."""
from pathlib import Path
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import patch
import asyncio
import importlib.util
import json
import os
import tempfile
from zipfile import ZipFile

from docx import Document
from docx.shared import RGBColor, Pt
from docx.enum.style import WD_STYLE_TYPE
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.oxml import OxmlElement
from PIL import Image

spec = importlib.util.spec_from_file_location("server", Path(__file__).resolve().parents[1]/'bridge/server.py')
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)
server.event = lambda *args: None
merge = server.docx_merge
W = merge.W


def tempdoc(index, file, header=True):
    d = Document()
    style = d.styles.add_style('Detail', WD_STYLE_TYPE.PARAGRAPH)
    style.font.size = Pt(10+index)
    style.font.color.rgb = RGBColor(index,30,40)
    p = d.add_paragraph('Start ',style=style)
    p.add_run(str(index)).bold = True
    data = BytesIO()
    Image.new('RGB',(2,2),(index,30,40)).save(data,format='PNG')
    p.add_run().add_picture(data)
    t = d.add_table(2, 2)
    t.cell(0,0).merge(t.cell(1,0)).text='竖向合并 '+str(index)
    t.cell(1,1).text='末格'
    p = d.add_paragraph('End '+str(index))
    l = OxmlElement('w:hyperlink')
    l.set(merge.R+'id',p.part.relate_to('https://example.org/'+str(index),RT.HYPERLINK,is_external=True))
    l.append(p.add_run('reference')._r)
    p._p.append(l)
    if header:
        h=d.sections[0].header.paragraphs[0]
        h.text='页眉 '+str(index)
        h.add_run().add_picture(data)
    d.add_paragraph('List '+str(index),style='List Number')
    d.add_comment(p.runs[0], 'Remark '+str(index), author='QA')
    d.save(file)


def failure(code, fn):
    try:
        fn()
    except merge.Rejected as e:
        assert str(e)==code, str(e)
    else:
        raise AssertionError(code)


def inspect(target):
    d=Document(target)
    assert len(d.tables)==3 and len(d.sections)==3 and len(d.inline_shapes)==3
    assert [s.header.paragraphs[0].text for s in d.sections]==['页眉 1','页眉 2','']
    assert [p.style.font.size.pt for p in d.paragraphs if p.text.startswith('Start')]==[11,12,13]
    assert [p.runs[1].bold for p in d.paragraphs if p.text.startswith('Start')]==[True]*3
    assert [t.cell(1,0).text for t in d.tables]==['竖向合并 '+str(i) for i in (1,2,3)]
    assert [c.text for c in d.comments]==['Remark 1','Remark 2','Remark 3']
    assert [t.tag for t in d.element.body if t.tag in (W+'p',W+'tbl')]==[W+'p',W+'tbl',W+'p',W+'p']*3
    assert len({n.get('id') for n in d.element.body.iter(merge.DRAW)})==3
    assert [r.target_ref for r in d.part.rels.values()if r.is_external]==['https://example.org/'+str(i) for i in (1,2,3)]
    ids=set()
    for p in d.paragraphs:
        if p.text.startswith('List '):
            ids.add(p.style.element.find('.//'+W+'numId').get(W+'val'))
    assert len(ids)==3
    with ZipFile(target) as z:
        assert z.testzip() is None
        assert len({z.read(n) for n in z.namelist() if n.startswith('word/media/')})==3


async def run(folder):
    paths=[folder/f'{n}.docx' for n in (1,2,3)]
    for i,path in enumerate(paths,1):
        tempdoc(i,path,i!=3)
    original=[f.read_bytes() for f in paths]
    target=folder/'输出.docx'
    args=dict(target_filename=str(target),source_filenames=[str(f) for f in paths])
    failure('FILE_EXISTS',lambda:merge.prepare(dict(args,target_filename=str(paths[0]))))
    failure('FILE_BUSY',lambda:merge.prepare(args,dict(path=str(paths[0]))))
    failure('FILE_INVALID',lambda:merge.prepare(dict(args,source_filenames=[str(paths[0])]*2)))
    failure('FILE_LIMIT',lambda:merge.prepare(dict(args,source_filenames=[])))
    p=merge.prepare(args)
    paths[1].write_bytes(original[0])
    failure('FILE_CHANGED',p.commit)
    paths[1].write_bytes(original[1])
    # A same-size edit after output audit must fail even if LastWriteTime
    # and the file name look unchanged. No temporary file may survive.
    validate=merge.validate
    def altered(*values):
        report=validate(*values)
        import os
        before=paths[0].stat()
        paths[0].write_bytes(b'!'+original[0][1:])
        os.utime(paths[0],ns=(before.st_atime_ns,before.st_mtime_ns))
        return report
    with patch.object(merge,'validate',altered):
        failure('FILE_CHANGED',p.commit)
    assert not target.exists() and not list(folder.glob('.pagepilot-*'))
    paths[0].write_bytes(original[0])
    if merge._guard():
        with merge.verify_sources(p):
            for name in paths:
                try:
                    with name.open('r+b'):
                        raise AssertionError('file still writable during publication')
                except PermissionError:
                    pass
        for name in paths:
            with name.open('r+b'):
                pass
    def competing(*values):
        report=validate(*values)
        target.write_bytes(b'competing output')
        return report
    with patch.object(merge,'validate',competing):
        failure('FILE_EXISTS',p.commit)
    assert target.read_bytes()==b'competing output'
    target.unlink()
    assert not list(folder.glob('.pagepilot-*'))
    print('PASS late same-length rewrite, concurrent target creation, lock cleanup, no overwrite')
    prior=[]
    def host(action,**kw):
        if action=='approve':
            prior.append(kw['name'])
            assert json.loads(kw['arguments'])==args
            return dict(approved=len(prior)>1)
        assert action=='fingerprint'
        return dict(document=None)
    server.host=host
    middle=server.Approval()
    msg=SimpleNamespace(message=SimpleNamespace(name='merge_documents',arguments=args))
    try:
        await middle.execute(msg,None)
    except server.ToolError as e:
        assert str(e)=='[PP_NO_COMMIT] WORD_DENIED'
    else:
        raise AssertionError('approval')
    assert not target.exists()
    bound=dict(path=str(folder/'current.docx'),id='active',window=123,hash='same',selection={'start':1})
    def expired(action,**kw):
        if action=='fingerprint':
            return dict(document=bound,automatic=True)
        assert action=='approve' and kw['automaticDocument']=='active'
        return dict(approved=False,changed=True)
    server.host=expired
    try:
        await middle.execute(msg,None)
    except server.ToolError as e:
        assert str(e)=='[PP_NO_COMMIT] WORD_CHANGED'
    else:
        raise AssertionError('lost grant')
    assert not target.exists()
    server.host=host
    res=await middle.execute(msg,None)
    r=res.structured_content
    assert r['status']=='completed' and r['saved'] and r['verified'] and r['count']==3
    assert r['audit']==dict(sections=3,tables=3,drawings=3,hyperlinks=3,orderedBody=True,relationships=True)
    assert json.loads(res.content[0].text)==r
    inspect(target)
    failure('FILE_EXISTS',lambda:merge.prepare(args))
    target=folder/'continuous.docx'
    plan=merge.prepare(dict(args,target_filename=str(target),add_page_breaks=False))
    plan.commit()
    assert all(s.start_type==0 for s in Document(target).sections[1:])
    assert original==[f.read_bytes() for f in paths]
    assert not list(folder.glob('.pagepilot-*'))
    print('PASS authenticated merge, approval rejection, structured receipt, separate lists, mixed text/table order, rich runs, comments, links, header isolation, embedded images, no overwrite and no source edits')


def repeated_template(folder):
    # Deliberately reuse the same custom XML item id, with distinct values.
    from lxml import etree as et
    from zipfile import ZIP_DEFLATED
    paths=[]
    store='{C47D7026-041F-4115-8599-68EA4339C722}'
    for i in range(3):
        d=Document()
        d.settings.odd_and_even_pages_header_footer=(i==1)
        d.sections[0].header.paragraphs[0].text='Regular '+str(i)
        d.sections[0].even_page_header.paragraphs[0].text='Even '+str(i)
        control=OxmlElement('w:sdt')
        props=et.SubElement(control,W+'sdtPr')
        et.SubElement(props,W+'id',{W+'val':'101'})
        et.SubElement(props,W+'dataBinding',{W+'storeItemID':store,W+'xpath':'/data/text[1]'})
        paragraph=et.SubElement(et.SubElement(control,W+'sdtContent'),W+'p')
        et.SubElement(et.SubElement(paragraph,W+'r'),W+'t').text='Record '+str(i)
        d.element.body.insert(0,control)
        blob=BytesIO()
        d.save(blob)
        path=folder/f'record-{i}.docx'
        with ZipFile(blob) as z,ZipFile(path,'w',ZIP_DEFLATED) as out:
            for name in z.namelist():
                data=z.read(name)
                if name=='customXml/item1.xml':
                    data=f'<data><text>Record {i}</text></data>'.encode()
                elif name=='customXml/itemProps1.xml':
                    root=et.fromstring(data)
                    root.set(merge.STORE,store)
                    data=et.tostring(root)
                out.writestr(name,data)
        paths.append(str(path))
    output=folder/'records.docx'
    plan=merge.prepare(dict(source_filenames=paths,target_filename=str(output)))
    result=plan.commit()
    assert result['audit']['bindings']==3
    package=merge.Package(output.read_bytes())
    assert len(package.bindings)==3
    assert len({n.get(merge.VAL) for n in package.body.iterfind('.//'+W+'sdtPr/'+W+'id')})==3
    for i,item in enumerate(package.body.iter(W+'dataBinding')):
        part=package.stores[item.get(W+'storeItemID').casefold()]
        assert package.node(part).findtext('text')=='Record '+str(i)
    reopened=Document(output)
    assert reopened.settings.odd_and_even_pages_header_footer
    assert [section.header.paragraphs[0].text for section in reopened.sections]==['Regular 0','Regular 1','Regular 2']
    assert [section.even_page_header.paragraphs[0].text for section in reopened.sections]==['Regular 0','Even 1','Regular 2']
    print('PASS mixed even/odd headers and independent data bindings from one template')


def workspace_merge(folder):
    import workspace_files as ws
    import shutil
    workspace='a'*32
    refs=folder/'refs'
    refs.mkdir()
    grant=dict(id='b'*32,path=str(refs),kind='folder')
    registry=folder/(workspace+'.json')
    registry.write_text(json.dumps(dict(sources=[grant])),encoding='utf-8')
    current=dict(path=str(folder/'bound.docx'))
    source=os.environ.get('PP_VNC_FIXTURES')
    if source:
        import re
        with ZipFile(source) as z:
            files=[n for n in z.namelist() if re.fullmatch(r'refs-s3a/\d\d_[\w.-]+\.docx',n)]
            assert len(files)==12
            for name in files:
                (refs/Path(name).name).write_bytes(z.read(name))
    else:
        for path in ('1.docx','2.docx','3.docx'):
            shutil.copyfile(folder/path,refs/path)
    with patch.dict(os.environ,PAGEPILOT_WORKSPACES=str(folder)):
        entries=ws.list_files(workspace,ws.file_id(grant))['entries']
        inputs=['ppref:'+workspace+':'+e['revision']+':'+e['id'] for e in sorted(entries,key=lambda e:e['name'])]
        args=dict(target_filename='work.docx',source_filenames=inputs.copy())
        plan=merge.prepare(args,current)
        assert plan.sources==sorted(refs.glob('*.docx')) and plan.output==folder/'work.docx'
        result=plan.commit()
        assert result['verified'] and result['count']==len(entries)
        if source:
            assert result['audit']==dict(sections=14,tables=3,drawings=6,hyperlinks=5,controls=4,bindings=1,revisions=7,
                                         orderedBody=True,relationships=True)
            assert result['omittedExternalSettings']==dict(attachedTemplate=1,mailMergeSource=1)
            with ZipFile(plan.output) as z:
                assert len([n for n in z.namelist() if n.startswith('word/media/')])==4
                assert all(b'attachedTemplate' not in z.read(n) and b'mailMergeSource' not in z.read(n)
                           for n in z.namelist() if n.endswith('.rels'))
        bad=dict(target_filename='another.docx',source_filenames=inputs)
        pending=merge.prepare(bad.copy(),current)
        registry.unlink()
        failure('FILE_CHANGED',pending.commit)
        assert not pending.output.exists()
        registry.write_text(json.dumps(dict(sources=[grant])),encoding='utf-8')
        os.utime(plan.sources[0],(1_600_000_000,1_600_000_000))
        failure('FILE_CHANGED',lambda:merge.prepare(bad,current))
        registry.unlink()
        failure('FILE_INVALID',lambda:merge.prepare(bad,current))
        assert not (folder/'another.docx').exists()
        print('PASS workspace listing, relative target, stale and revoked sources before and after approval',result['audit'])


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='pagepilot-merge-') as temp:
        asyncio.run(run(Path(temp)))
        repeated_template(Path(temp))
        workspace_merge(Path(temp))

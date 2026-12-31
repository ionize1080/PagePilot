"""Offline DOCX fixtures. No user documents and no Word process."""
from io import BytesIO
from pathlib import Path
import sys
import tempfile
import zipfile

from docx import Document
from lxml import etree
sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'bridge'))
from docx_literals import PART, W, Rejected, prepare


def reject(code, fn):
    try:
        fn()
    except Rejected as exc:
        assert str(exc)==code, (code,exc)
    else:
        raise AssertionError(code)
    print('PASS',code)


with tempfile.TemporaryDirectory() as d:
    path=Path(d)/'测试.DOCX'
    doc=Document()
    p=doc.add_paragraph(style='Heading 1')
    p.add_run('A [合').bold=True
    p.add_run('同]  [合同]').italic=True
    p.add_run(' END').underline=True
    doc.add_paragraph('Before\t[合同]')
    tbl=doc.add_table(rows=2,cols=2)
    tbl.cell(0,0).merge(tbl.cell(1,0)).text='[合同]'
    doc.sections[0].header.paragraphs[0].text='[合同]'
    doc.save(path)
    before=path.read_bytes()
    plan=prepare(path,'[合同]','[合同]编号')
    assert plan.count==3 and plan.skipped==1
    result=plan.commit()
    assert result['replacements']==3
    edited=Document(path)
    assert edited.paragraphs[0].text=='A [合同]编号  [合同]编号 END'
    assert edited.paragraphs[1].text=='Before\t[合同]'
    assert edited.paragraphs[0].style.name=='Heading 1'
    assert edited.paragraphs[0].runs[1].bold and edited.paragraphs[0].runs[-1].underline
    assert edited.tables[0].cell(1,0).text=='[合同]编号'
    assert edited.sections[0].header.paragraphs[0].text=='[合同]'
    with zipfile.ZipFile(BytesIO(before)) as a, zipfile.ZipFile(path) as b:
        assert a.namelist()==b.namelist()
        assert all(a.read(n)==b.read(n) for n in a.namelist() if n!=PART)
    print('PASS split runs, styling, punctuation, merged grid, non-text runs and all other parts unchanged')
    path.write_bytes(before)
    plan=prepare(path,'[合同]','[合同]甲','QA')
    assert plan.commit()['replacements']==3
    with zipfile.ZipFile(path) as package:
        root=etree.fromstring(package.read(PART))
        edits=[e for e in root.iter() if e.tag in {W+'del',W+'ins'}]
        assert len(edits)==6 and len({e.get(W+'id') for e in edits})==6
        assert [''.join(e.itertext()) for e in edits]==['[合同]','[合同]甲']*3
        assert edits[0].find('.//'+W+'b') is not None and edits[0].find('.//'+W+'i') is not None
    print('PASS only original matches revised, deleted run formatting and distinct IDs retained')
    reject('FILE_COMPLEX',lambda:prepare(path,'[合同]','Y','QA'))
    reject('ARGUMENTS',lambda:prepare(path,'','x'))
    reject('ARGUMENTS',lambda:prepare(path,'x','x'))
    reject('FILE_MISS',lambda:prepare(path,'absent','x'))
    path.write_bytes(before)
    plan=prepare(path,'END','tail')
    path.write_bytes(before+b'changed')
    reject('FILE_CHANGED',plan.commit)
    assert path.read_bytes()==before+b'changed'
    path.write_bytes(before)
    lock=path.parent/('~$'+path.name)
    lock.touch()
    reject('FILE_BUSY',prepare(path,'END','tail').commit)
    assert path.read_bytes()==before and not list(path.parent.glob('.pagepilot-*.tmp'))
    lock.unlink()
    active=etree.SubElement(doc.settings.element,W+'trackRevisions')
    doc.save(path)
    reject('FILE_TRACKED',lambda:prepare(path,'END','tail'))
    protection=etree.SubElement(doc.settings.element,W+'documentProtection')
    protection.set(W+'enforcement','1')
    doc.save(path)
    reject('PROTECTED',lambda:prepare(path,'END','tail','QA'))
    doc=Document()
    doc.add_paragraph('A'*10001)
    doc.save(path)
    reject('FILE_LIMIT',lambda:prepare(path,'A','AA','QA'))

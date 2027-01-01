"""Exercise the real Rust worker plus the private Windows disk tier."""
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import time
from unittest.mock import patch
import uuid
from zipfile import ZipFile

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'bridge'))
import workspace_files as files
import workspace_index as index
import native_accel as rust
from docx import Document


def run(base):
    home=base/'profile'
    home.mkdir()
    os.environ['PAGEPILOT_WORKSPACES']=str(home)
    source=base/'references'
    source.mkdir()
    folder=dict(id=uuid.uuid4().hex,path=str(source),kind='folder')
    wid=uuid.uuid4().hex
    grant=home/(wid+'.json')
    grant.write_text(json.dumps(dict(id=wid,sources=[folder])),encoding='utf8')
    path=source/'report.docx'
    doc=Document()
    for i in range(2500):
        doc.add_paragraph(f'第{i+1}行 '+('Research 文档工作区 '*24)+('ZZNEEDLE1' if i==211 else ''))
    package=base/'base.docx'
    doc.save(package)
    with ZipFile(package) as original, ZipFile(path,'w') as target:
        for name in original.namelist():
            target.writestr(name,original.read(name))
    fid=files.file_id(folder,path.name)
    original_stat=path.stat()
    def search(word='ZZNEEDLE1',key=fid):
        before=time.perf_counter()
        result=files.search_file(wid,key,word,scan_units=500)
        assert 'bitmap' not in result and result['engine']=='rust'
        return result['hits'],round((time.perf_counter()-before)*1000,2)
    def forbidden(*a,**k):
        raise AssertionError('Unexpected re-extraction')
    hits,cold=search()
    assert len(hits)==1 and hits[0]['unit']==212
    db=home/'.search'/(wid+'.sqlite3')
    assert db.exists() and b'ZZNEEDLE1' not in db.read_bytes()
    assert list(source.iterdir())==[path] and path.stat().st_mtime_ns==original_stat.st_mtime_ns
    with patch.object(files,'units_from',forbidden):
        warm=[search('NEEDLE')[1] for _ in range(25)]
        rust._shutdown()
        restored,elapsed=search()
        assert hits==restored
        assert files.grep_files(wid,'ZZNEEDLE1',include_documents=True)['hits'][0]['unit']==212
    print('PASS',path.stat().st_size,'bytes, cold',cold,'ms, hot median',sorted(warm)[12],
          'ms, worker restart',elapsed,'ms, DB',db.stat().st_size,'bytes')
    rust._shutdown()
    with sqlite3.connect(db) as connection:
        connection.execute("UPDATE pages SET payload=x'01020304'")
    connection.close()
    assert search()[0]==hits
    rust._shutdown()
    with patch.dict(os.environ,PAGEPILOT_DISABLE_DISK_INDEX='1'),patch.object(files,'units_from',wraps=files.units_from) as calls:
        assert search()[0]==hits and calls.called
    # Rewrite without changing file size, identity, or LastWriteTime.
    replacement=base/'changed.docx'
    with ZipFile(path) as original, ZipFile(replacement,'w') as target:
        for name in original.namelist():
            target.writestr(name,original.read(name).replace(b'ZZNEEDLE1',b'ZZNEEDLE2'))
    path.write_bytes(replacement.read_bytes())
    os.utime(path,ns=(original_stat.st_atime_ns,original_stat.st_mtime_ns))
    assert original_stat.st_size==path.stat().st_size
    assert search()[0]==[] and search('ZZNEEDLE2')[0][0]['unit']==212
    with sqlite3.connect(db) as connection:
        assert connection.execute("SELECT count(*) FROM pages").fetchone()==(1,)
    connection.close()
    renamed=path.with_name('moved.docx')
    path.rename(renamed)
    second=files.file_id(folder,renamed.name)
    def denied(key):
        try:search('ZZNEEDLE2',key)
        except (OSError,ValueError,KeyError):return
        raise AssertionError('Revoked or stale source leaked')
    denied(fid)
    assert search('ZZNEEDLE2',second)[0][0]['unit']==212
    grant.write_text(json.dumps(dict(id=wid,sources=[])),encoding='utf8')
    denied(second)
    grant.write_text(json.dumps(dict(id=wid,sources=[folder])),encoding='utf8')
    renamed.unlink()
    denied(second)
    assert index.location(home,{'sources':[dict(folder,path=str(base))]},wid) is None
    print('PASS corruption recovery, opt-out, same-time edit, rename, revoke, deletion and folder isolation')


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as temp:
        try:run(Path(temp))
        finally:rust._shutdown()

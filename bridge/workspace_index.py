"""Bounded, local cache for the expensive structured-document extraction path.

Grants, the source file and PDF permissions are checked by workspace_files.
No query, plaintext snippet, path or credential is written to SQLite. A cache
failure is a miss and must never block access to the original parser.
"""
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import time
import zlib

VERSION = b'pagepilot-segments-1'
MAX_SEGMENTS = 256
MAX_BYTES = 64 * 1024 * 1024
MAX_PACKED = 3 * 1024 * 1024
MAX_RAW = 5 * 1024 * 1024


def generation(path):
    """Include Windows change time. st_ctime there can be creation time."""
    if os.name != 'nt':
        return path.stat().st_ctime_ns
    import ctypes
    import msvcrt
    info = (ctypes.c_longlong * 5)()
    with path.open('rb') as stream:
        handle = ctypes.c_void_p(msvcrt.get_osfhandle(stream.fileno()))
        if ctypes.windll.kernel32.GetFileInformationByHandleEx(handle, 0, ctypes.byref(info), ctypes.sizeof(info)) and info[3]:
            return int(info[3])
        return hashlib.file_digest(stream,'sha256').hexdigest()


def _link(path):
    return path.is_symlink() or (hasattr(path,'is_junction') and path.is_junction())


def location(home, grants, workspace_id):
    if os.name != 'nt' or os.environ.get('PAGEPILOT_DISABLE_DISK_INDEX') == '1':
        return None
    base = home / '.search'
    if str(base).startswith('\\\\') or any(_link(p) for p in (base,*base.parents)):
        return None
    # A grant must never contain the cache, even when the user selected an
    # ancestor of their own PagePilot profile as a source.
    for source in grants['sources']:
        if source.get('kind') == 'folder' and base.is_relative_to(Path(source['path']).resolve()):
            return None
    return base / (workspace_id+'.sqlite3')


def _open(path):
    if any(_link(Path(str(path)+suffix)) for suffix in ('','-journal','-wal','-shm')):
        raise ValueError('Unexpected cache link')
    db = sqlite3.connect(path,timeout=.025)
    try:
        db.execute('PRAGMA trusted_schema=OFF')
        db.execute('PRAGMA synchronous=NORMAL')
        db.execute('PRAGMA temp_store=MEMORY')
        db.execute('PRAGMA cache_size=-1024')
        db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, MAX_PACKED+4096)
        return db
    except Exception:
        db.close()
        raise


def _entropy(key,path):
    with path.open('rb') as f:
        fingerprint=hashlib.file_digest(f,'sha256').digest()
    return VERSION+bytes.fromhex(key)+fingerprint


def read(dbfile,key,path):
    try:
        if dbfile is None or not dbfile.is_file():
            return None
        import win32crypt
        with closing(_open(dbfile)) as db:
            record=db.execute('SELECT payload FROM pages WHERE k=? AND added>? AND length(payload)<=?',
                              (key,int(time.time())-14*86400,MAX_PACKED)).fetchone()
        if record is None:
            return None
        packed=win32crypt.CryptUnprotectData(record[0],_entropy(key,path),None,None,1)[1]
        decoder=zlib.decompressobj()
        raw=decoder.decompress(packed,MAX_RAW+1)
        if not decoder.eof or decoder.unused_data or len(raw)>MAX_RAW:
            return None
        rows,more,bitmap=json.loads(raw)
        if not isinstance(rows,list) or len(rows)>500 or type(more) is not bool or not isinstance(bitmap,str):
            return None
        if len(bitmap)!=((len(rows)+63)//64)*4096*16:
            return None
        return dict(units=rows,more=more,bitmap=bitmap)
    except Exception:
        return None


def write(dbfile,key,path,identity,revision,rows,more,bitmap):
    if dbfile is None or not rows or not bitmap:
        return False
    try:
        import win32crypt
        raw=json.dumps([rows,more,bitmap],ensure_ascii=False,separators=(',',':')).encode()
        if len(raw)>MAX_RAW:
            return False
        payload=win32crypt.CryptProtectData(zlib.compress(raw,1),'',_entropy(key,path),None,None,1)
        if len(payload)>MAX_PACKED:
            return False
        dbfile.parent.mkdir(parents=True,exist_ok=True)
        if _link(dbfile.parent):
            return False
        with closing(_open(dbfile)) as db, db:
            db.execute('CREATE TABLE IF NOT EXISTS pages(k TEXT PRIMARY KEY,file TEXT,revision TEXT,added INTEGER,payload BLOB)')
            db.execute('CREATE INDEX IF NOT EXISTS by_file ON pages(file)')
            now=int(time.time())
            db.execute('DELETE FROM pages WHERE file=? AND revision<>?',(identity,revision))
            db.execute('DELETE FROM pages WHERE added<?',(now-14*86400,))
            db.execute('INSERT OR REPLACE INTO pages VALUES(?,?,?,?,?)',(key,identity,revision,now,payload))
            # Bound both disk and row count. Never decode bodies for eviction.
            used=0
            remove=[]
            for i,(rowid,size) in enumerate(db.execute('SELECT rowid,length(payload) FROM pages ORDER BY rowid DESC')):
                used+=size
                if i>=MAX_SEGMENTS or used>MAX_BYTES:
                    remove.append((rowid,))
            db.executemany('DELETE FROM pages WHERE rowid=?',remove)
        return True
    except Exception:
        return False

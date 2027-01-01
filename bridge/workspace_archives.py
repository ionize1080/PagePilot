"""Read only a named, versioned archive member. Never extract a directory tree."""
import base64
from contextlib import contextmanager
import ctypes as ct
import io
import json
import os
from pathlib import Path, PureWindowsPath
import re
import stat
import tempfile
import zipfile

TYPES={'.zip','.rar','.7z','.tar','.tgz','.gz','.xz','.bz2','.zst'}
MAX_ITEM = 64*1024*1024
MAX_TOTAL = 512*1024*1024
_temp = None
_cache = {}


@contextmanager
def archive(path):
    """Native libarchive readers from Windows. Enable only in-process codecs."""
    try:
        if os.name!='nt':
            from ctypes.util import find_library
            lib=ct.CDLL(find_library('archive') or 'libarchive.so')
        else:
            lib=ct.CDLL('archiveint.dll',winmode=0x800)  # System32 only
        ptr=ct.c_void_p
        def fn(name,result=ct.c_int,*args):
            f=getattr(lib,'archive_'+name)
            f.argtypes=[ptr,*args]
            f.restype=result
            return f
        new=lib.archive_read_new
        new.restype=ptr
        new.argtypes=[]
        free=fn('read_free')
        openfile=fn('read_open_filename_w',ct.c_int,ct.c_wchar_p,ct.c_size_t)
        header=fn('read_next_header',ct.c_int,ct.POINTER(ptr))
        read=fn('read_data',ct.c_ssize_t,ptr,ct.c_size_t)
        name=fn('entry_pathname_w',ct.c_wchar_p)
        size=fn('entry_size',ct.c_longlong)
        kind=fn('entry_filetype',ct.c_uint)
        link=fn('entry_hardlink_w',ct.c_wchar_p)
        encrypted=fn('entry_is_encrypted')
    except (OSError, AttributeError) as exc:
        raise ValueError('当前系统缺少所需 libarchive 接口，请先解压后添加文件。') from exc
    handle=new()
    if not handle:
        raise ValueError('无法创建归档读取器。')
    try:
        formats={'.rar':['rar','rar5'],'.7z':['7zip']}.get(path.suffix.lower(),['tar'])
        for fmt in formats:
            if hasattr(lib,'archive_read_support_format_'+fmt):
                fn('read_support_format_'+fmt)(handle)
        if formats==['tar']:
            for codec in ['gzip','xz','bzip2','zstd']:
                if hasattr(lib,'archive_read_support_filter_'+codec):
                    fn('read_support_filter_'+codec)(handle)
        if openfile(handle,str(path),65536)!=0:
            raise ValueError('压缩包不可读取，请检查系统格式支持、分卷、加密或损坏情况。')
        def load(n):
            data=io.BytesIO()
            buf=ct.create_string_buffer(65536)
            while True:
                amount=read(handle,buf,len(buf))
                if amount<0 or data.tell()+amount>n:
                    raise ValueError('成员解码失败、加密或超出声明大小。')
                if not amount:
                    break
                data.write(buf.raw[:amount])
            if data.tell()!=n:
                raise ValueError('压缩包成员不完整。')
            return data.getvalue()
        def entries():
            entry=ptr()
            while True:
                result=header(handle,ct.byref(entry))
                if result==1:
                    return
                if result!=0 or not entry:
                    raise ValueError('压缩包目录损坏、加密或格式不支持。')
                valid=kind(entry)==stat.S_IFREG and not link(entry) and not encrypted(entry)
                yield name(entry) or '',size(entry),valid,load
        yield entries()
    finally:
        free(handle)


@contextmanager
def entries(path):
    if path.suffix.lower()=='.zip':
        try:
            with zipfile.ZipFile(path) as z:
                def walk():
                    for v in z.infolist():
                        ok=not (v.is_dir() or v.flag_bits&1 or stat.S_ISLNK(v.external_attr>>16))
                        if v.file_size>max(1,v.compress_size)*1000:
                            raise ValueError('压缩包成员的压缩比过高。')
                        def load(n,entry=v):
                            with z.open(entry) as f:
                                data=f.read(n+1)
                            if len(data)!=n:
                                raise ValueError('压缩包成员大小不一致。')
                            return data
                        yield v.filename,v.file_size,ok,load
                yield walk()
        except (RuntimeError,zipfile.BadZipFile,NotImplementedError) as exc:
            raise ValueError('ZIP 成员加密、损坏或编码不受支持。') from exc
    else:
        with archive(path) as stream:
            yield stream


def usable(name, ignored):
    parts=name.split('/')
    return bool(len(name)<=500 and len(parts)<=32 and all(
        p and not p.startswith(('.','~$')) and p not in ignored and not p.endswith((' ','.')) and
        len(p)<=160 and not re.search(r'[:*?"<>|\x00-\x1f]',p) and not PureWindowsPath(p).is_reserved()
        for p in parts))


def visit(path,ignored):
    size=0
    with entries(path) as stream:
        for index,(name,n,valid,load) in enumerate(stream):
            size+=max(0,n)
            if index>=10000 or size>MAX_TOTAL or size>max(1,path.stat().st_size)*1000:
                raise ValueError('压缩包超过 10000 项、512 MB 展开量或压缩比限制。')
            name=name.replace('\\','/')
            if not valid or not usable(name,ignored) or not 0<=n<=MAX_ITEM:
                yield index,'',0,None
            else:
                yield index,name,n,load


def listing(files,workspace_id,identifier,cursor,limit):
    if identifier.startswith('member:'):
        raise ValueError('不递归打开嵌套压缩包。')
    path,stamp=files.validated(workspace_id,identifier)
    if path.suffix.lower() not in TYPES:
        raise ValueError('请选择文件夹或已支持的压缩包。')
    items=[]
    skipped=0
    limit_mb=files.preferences()['maxFileMB']
    for i,name,n,_ in visit(path,files.IGNORED):
        ext=Path(name).suffix.lower()
        if not name or ext in TYPES or ext not in files.SUPPORTED:
            skipped+=1
            continue
        key=json.dumps([identifier,stamp,i,name],ensure_ascii=False).encode('utf8')
        fid='member:'+base64.urlsafe_b64encode(key).decode().rstrip('=')
        items.append(dict(id=fid,name=name,kind='file',member=True,archive_name=path.name,extension=ext,size=n,
                          supported=True,revision=stamp,overLimit=n>limit_mb*1024*1024,vision=ext in files.IMAGES or ext=='.pdf'))
    files.validated(workspace_id,identifier,stamp)
    return dict(workspace_id=workspace_id,entries=items[cursor:cursor+limit],total=len(items),skipped=skipped,
                next_cursor=cursor+limit if cursor+limit<len(items) else None,maxFileMB=limit_mb,contentIncluded=False,
                note='Only supported regular files are listed. Skipped includes folders, links, encrypted, unsafe, oversized or unsupported members. Nested archives are not opened.')


def member(files,workspace_id,identifier,expected_revision,check_only=False):
    global _temp
    try:
        if len(identifier)>14000:
            raise ValueError()
        raw=identifier[7:]
        container,stamp,index,name=json.loads(base64.b64decode(raw+'='*(-len(raw)%4),altchars=b'-_',validate=True))
        if (not isinstance(container,str) or container.startswith('member:') or not isinstance(stamp,str) or not stamp
                or type(index) is not int or not isinstance(name,str) or not usable(name,files.IGNORED)):
            raise ValueError()
    except Exception as exc:
        raise ValueError('无效压缩包成员标识。') from exc
    path,rev=files.validated(workspace_id,container,stamp)
    if expected_revision and expected_revision!=rev:
        raise ValueError('压缩包已变化。')
    if path.suffix.lower() not in TYPES or Path(name).suffix.lower() not in files.SUPPORTED-TYPES:
        raise ValueError('不支持该成员。')
    if check_only:
        return path,rev
    cache_key=(workspace_id,identifier)
    if cache_key in _cache:
        return _cache[cache_key],rev
    for i,actual,n,load in visit(path,files.IGNORED):
        if i!=index:
            continue
        if actual!=name or not load or n>files.preferences()['maxFileMB']*1024*1024:
            raise ValueError('压缩包成员不匹配或过大。')
        if len(_cache)>=100 or sum(p.stat().st_size for p in _cache.values())+n>MAX_TOTAL:
            raise ValueError('一次请求的展开量过大，请分批。')
        data=load(n)
        files.validated(workspace_id,container,rev)
        _temp=_temp or tempfile.TemporaryDirectory(prefix='PagePilot-member-')
        folder=Path(_temp.name)/str(len(_cache))
        folder.mkdir()
        target=folder/Path(name).name
        with target.open('xb') as f:
            f.write(data)
        _cache[cache_key]=target
        return target,rev
    raise ValueError('压缩包成员已不存在。')


def clear_members():
    # A persistent process may serve different workspaces. Archive extraction
    # is scoped to a single request, including all reads in a batch.
    global _temp
    _cache.clear()
    if _temp is not None:
        _temp.cleanup()
        _temp = None

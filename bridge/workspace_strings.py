"""Demand-paged XLSX shared strings, scoped to one read-only workbook."""
from collections import OrderedDict
from contextlib import contextmanager
from functools import lru_cache
import os
from pathlib import Path
import json
import posixpath
import re
from urllib.parse import unquote
import zlib

PAGE=128
MAX_COMPRESSED=32*1024*1024


def strings(stream):
    from lxml import etree
    from openpyxl.cell.text import Text
    from openpyxl.xml.constants import SHEET_MAIN_NS
    tag='{'+SHEET_MAIN_NS+'}si'
    for _,node in etree.iterparse(stream,events=('end',),tag=tag,resolve_entities=False,no_network=True):
        value=Text.from_tree(node).content.replace('x005F_','')
        if len(value)>32767:
            raise ValueError('Excel 单个共享字符串过长。')
        node.clear()
        parent=node.getparent()
        if parent is not None:
            while node.getprevious() is not None:
                del parent[0]
        yield value


class SharedStrings:
    """Read until the requested index. Old pages are compact and random-access.

    Never spill source text to disk. Fail explicitly when the in-memory
    budget is exhausted rather than retrying from the start for each cell.
    """
    def __init__(self,stream):
        self.items=strings(stream)
        self.pages=[]
        self.pending=[]
        self.hot=OrderedDict()
        self.compressed=0
        self.hot_bytes=0

    def __getitem__(self,index):
        if not isinstance(index,int) or index<0:
            raise IndexError(index)
        page,slot=divmod(index,PAGE)
        while len(self.pages)<page or (len(self.pages)==page and len(self.pending)<=slot):
            try:
                self.pending.append(next(self.items))
            except StopIteration:
                raise ValueError('工作簿共享字符串编号越界。') from None
            if len(self.pending)==PAGE:
                raw=json.dumps(self.pending,ensure_ascii=False,separators=(',',':')).encode()
                block=zlib.compress(raw,1)
                self.compressed+=len(block)
                if self.compressed>MAX_COMPRESSED or len(self.pages)>=65536:
                    raise ValueError('共享字符串索引超出内存预算，请缩小读取范围或拆分工作簿。')
                self.pages.append(block)
                self.pending=[]
        if page==len(self.pages):
            return self.pending[slot]
        if page not in self.hot:
            raw=zlib.decompress(self.pages[page])
            self.hot[page]=(json.loads(raw),len(raw))
            self.hot_bytes+=len(raw)
            while len(self.hot)>1 and (len(self.hot)>8 or self.hot_bytes>2*1024*1024):
                self.hot_bytes-=self.hot.popitem(last=False)[1][1]
        self.hot.move_to_end(page)
        return self.hot[page][0][slot]


@contextmanager
def read_only(fp,data_only):
    from openpyxl.reader.excel import ExcelReader, SHARED_STRINGS
    class Reader(ExcelReader):
        stream=None
        def read_strings(self):
            part=self.package.find(SHARED_STRINGS)
            if part is None:
                return
            name=part.PartName[1:]
            if self.archive.getinfo(name).file_size<4*1024*1024:
                return super().read_strings()
            self.stream=self.archive.open(name)
            self.shared_strings=SharedStrings(self.stream)
    reader=Reader(fp,read_only=True,data_only=data_only,keep_links=False)
    try:
        reader.read()
        yield reader.wb
    finally:
        if reader.stream is not None:
            reader.stream.close()
        reader.archive.close()


@lru_cache(maxsize=1)
def skip_function():
    import ctypes
    import native_accel
    binary=native_accel.find_binary()
    if not binary or os.name!='nt':
        return None
    try:
        module=ctypes.CDLL(str(Path(binary).with_name('pagepilot_snapshot.dll')),winmode=0x900)
        skip=module.pp_sheet_skip_v1
        skip.argtypes=(ctypes.c_char_p,ctypes.c_size_t,ctypes.c_uint32,ctypes.c_uint32,ctypes.POINTER(ctypes.c_uint32))
        skip.restype=ctypes.c_size_t
        return skip
    except (OSError,AttributeError):
        return None


class Prefix:
    def __init__(self,head,stream):
        self.head,self.stream=head,stream

    def read(self,n):
        data,self.head=self.head[:n],self.head[n:]
        return data if len(data)==n else data+self.stream.read(n-len(data))


def preview_stream(stream,target):
    if target<1000 or os.environ.get('PAGEPILOT_DISABLE_RUST')=='1':
        return stream,0
    skip=skip_function()
    if skip is None:
        return stream,0
    import ctypes
    from lxml import etree
    data=stream.read(65536)
    prefix,sep,remaining=data.partition(b'<sheetData>')
    if not sep or b'<!' in prefix:
        return Prefix(data,stream),0
    head=prefix+sep
    try:
        root=etree.fromstring(head+b'</sheetData></worksheet>',parser=etree.XMLParser(no_network=True,resolve_entities=False))
        if root[-1].tag!='{http://schemas.openxmlformats.org/spreadsheetml/2006/main}sheetData':
            return Prefix(data,stream),0
    except (etree.XMLSyntaxError,IndexError):
        return Prefix(data,stream),0
    previous=0
    last=ctypes.c_uint32()
    while previous<target-1:
        remaining+=stream.read(1024*1024-len(remaining))
        consumed=skip(remaining,len(remaining),previous,target,ctypes.byref(last))
        if not consumed:
            break
        if not 0<consumed<=len(remaining) or not previous<last.value<target:
            raise ValueError('工作表定位异常。')
        remaining=remaining[consumed:]
        previous=last.value
    return Prefix(head+remaining,stream),previous


def range_rows(ws,c1,r1,c2,r2):
    """One XML pass for formulas and cached values. Skip cell conversion on earlier rows."""
    from lxml import etree
    from openpyxl.worksheet._reader import WorkSheetParser, FORMULA_TAG, ROW_TAG
    with ws._get_source() as original:
        src,index=preview_stream(original,r1)
        def parser(cached):
            return WorkSheetParser(src,ws._shared_strings,data_only=cached,epoch=ws.parent.epoch,
                 date_formats=ws.parent._date_formats,timedelta_formats=ws.parent._timedelta_formats)
        live,stored=parser(False),parser(True)
        blank=ws._get_row([],c1,c2)
        cursor=r1
        for _,row in etree.iterparse(src,events=('end',),tag=ROW_TAG,resolve_entities=False,no_network=True):
            index=int(row.get('r',index+1))
            if index>r2:
                break
            if index<r1:
                for formula in row.iter(FORMULA_TAG):
                    if formula.get('t')=='shared' and formula.text:
                        live.parse_formula(formula.getparent())
            else:
                if index<cursor:
                    raise ValueError('工作表行号顺序异常。')
                while cursor<index:
                    yield blank,blank
                    cursor+=1
                live.row_counter=stored.row_counter=index-1
                raw=ws._get_row(live.parse_row(row)[1],c1,c2)
                cached=ws._get_row(stored.parse_row(row)[1],c1,c2)
                yield raw,cached
                cursor=index+1
            row.clear()
            while row.getprevious() is not None:
                del row.getparent()[0]
        while cursor<=r2:
            yield blank,blank
            cursor+=1


def describe(ws,archive,parse):
    """Read sheet relationships without constructing a full editable workbook."""
    def load(name):
        if (not name.startswith('xl/') or not name.endswith(('.rels','.xml')) or
                name.startswith(('xl/media/','xl/worksheets/sheet')) or
                archive.getinfo(name).file_size>16*1024*1024):
            raise ValueError('工作簿元数据异常或过大。')
        return parse(archive.read(name))
    def links(part):
        folder,leaf=posixpath.split(part)
        name=folder+'/_rels/'+leaf+'.rels'
        if name in archive.NameToInfo:
            for link in load(name):
                if link.get('TargetMode')!='External':
                    target=posixpath.normpath(posixpath.join(folder,unquote(link.get('Target','')))).lstrip('/')
                    yield link.get('Type','').rsplit('/',1)[-1],target
    tables,pivots,pivot_charts=[],[],[]
    charts=0
    enabled=lambda value:value not in ('0','false','off')
    for kind,name in links(ws._worksheet_path):
        if kind=='table':
            table=load(name)
            tables.append(table.get('name') or table.get('displayName'))
        elif kind=='pivotTable':
            pivot=load(name)
            location=pivot.find('{*}location')
            style=pivot.find('{*}pivotTableStyleInfo')
            source=None
            for rel,part in links(name):
                if rel=='pivotCacheDefinition':
                    ref=load(part).find('.//{*}worksheetSource')
                    if ref is not None:
                        source=ref.get('ref')
            pivots.append(dict(name=pivot.get('name'),range=location.get('ref') if location is not None else None,
                cache_source=source,row_grand=enabled(pivot.get('colGrandTotals')),
                column_grand=enabled(pivot.get('rowGrandTotals')),style=style.get('name') if style is not None else None))
        elif kind=='drawing':
            for rel,part in links(name):
                if rel=='chart':
                    charts+=1
                    ref=load(part).find('{*}pivotSource/{*}name')
                    if ref is not None:
                        pivot_charts.append(dict(index=charts,source=re.sub(r'^\[[^\]]+\]','',ref.text or '')))
    return dict(name=ws.title,rows=ws.max_row,columns=ws.max_column,tables=tables,pivots=pivots,
                charts=charts,pivot_charts=pivot_charts)

"""Read-only WPS/Office compatibility and paged XML packages. No application launch."""
from pathlib import PurePosixPath
import re
import zipfile

WPS = {'.wps':'.doc', '.wpt':'.doc', '.et':'.xls', '.ett':'.xls', '.dps':'.ppt', '.dpt':'.ppt'}
XML_DOCS = {'.uot','.uos','.uop','.uof','.ofd','.xps','.oxps','.fodt','.fods','.fodp','.fodg'}
PACKAGES = {'.doc':('WordDocument','word/document.xml','.docx'),
            '.xls':('Workbook','xl/workbook.xml','.xlsx'),
            '.ppt':('PowerPoint Document','ppt/presentation.xml','.pptx')}


def office_type(path, checked_zip):
    suffix=path.suffix.lower()
    if suffix not in WPS:
        return suffix
    legacy=WPS[suffix]
    stream,part,modern=PACKAGES[legacy]
    with path.open('rb') as fp:
        head=fp.read(12)
    if head.startswith(b'PK\x03\x04'):
        with checked_zip(path) as z:
            if any(i.flag_bits&1 for i in z.infolist()):
                raise ValueError('WPS 文件已加密，请先解密。')
            if part in z.namelist() and '[Content_Types].xml' in z.namelist():
                return modern
            if legacy=='.xls' and 'xl/workbook.bin' in z.namelist():
                return '.xlsb'
    elif head.startswith(b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1'):
        import olefile
        with olefile.OleFileIO(str(path)) as ole:
            if ole.exists('EncryptedPackage') or ole.exists('EncryptionInfo'):
                raise ValueError('WPS 文件已加密，请先解密。')
            if ole.exists(stream) or legacy=='.xls' and ole.exists('Book'):
                return legacy
    elif legacy=='.doc' and head.startswith(b'{\\rtf'):
        return '.rtf'
    raise ValueError('无法可靠解析此 WPS 版本或内容与扩展名不符，请用 WPS 另存为 '+modern.upper()+' 或 PDF。')


def _local(element):
    return element.tag.rsplit('}',1)[-1] if isinstance(element.tag,str) else ''


def _relative(parent,ref):
    # Resolve OPC paths in the archive only, never on the local filesystem.
    if not ref or any(s in ref for s in (':','\\','\x00')) or '..' in ref.split('/'):
        raise ValueError('版式文件包含无效引用。')
    return str(PurePosixPath(ref[1:]) if ref.startswith('/') else PurePosixPath(parent).parent/ref)


def _fixed(z, ext, xml):
    names=set(z.namelist())
    def part(name):
        if name not in names:
            raise ValueError('版式文件缺少页面或索引。')
        return xml(z.read(name))
    if ext=='.ofd':
        docs=[_relative('OFD.xml', (e.text or '').strip()) for e in part('OFD.xml').iter() if _local(e)=='DocRoot']
        ref,attr='Page','BaseLoc'
    else:
        roots=[name for name in names if name.lower().endswith('.fdseq')]
        if len(roots)!=1:
            raise ValueError('找不到唯一的 XPS 文档序列。')
        root=roots[0]
        docs=[_relative(root,e.get('Source')) for e in part(root).iter() if _local(e)=='DocumentReference']
        ref,attr='PageContent','Source'
    seen=set()
    for doc in docs:
        if doc in seen:
            raise ValueError('文档索引重复。')
        seen.add(doc)
        for entry in part(doc).iter():
            if _local(entry)!=ref:
                continue
            page=_relative(doc,entry.get(attr))
            if page in seen:
                raise ValueError('页面索引重复。')
            seen.add(page)
            tree=part(page)
            if ext=='.ofd':
                lines=[node.text for node in tree.iter() if _local(node)=='TextCode' and node.text]
            else:
                lines=[node.get('UnicodeString') for node in tree.iter() if _local(node)=='Glyphs' and node.get('UnicodeString')]
            yield '\n'.join(lines) or '[No text layer. Export this page to PDF for visual inspection.]'


def xml_units(path, checked_zip, xml):
    ext=path.suffix.lower()
    if ext in {'.ofd','.xps','.oxps'}:
        with checked_zip(path) as z:
            count=0
            for count,text in enumerate(_fixed(z,ext,xml),1):
                yield f'page {count} [text layer]',text
            if not count:
                raise ValueError('没有可读取的页面。')
        return
    if zipfile.is_zipfile(path):
        with checked_zip(path) as z:
            names=[n for n in z.namelist() if n.lower() in ('content.xml','uof.xml')]
            if not names:
                raise ValueError('缺少 UOF 正文。')
            name=next((n for n in names if n.lower()=='content.xml'),names[0])
            tree=xml(z.read(name))
    else:
        if path.stat().st_size>32*1024*1024:
            raise ValueError('单个 XML 文件不能超过 32 MB。')
        tree=xml(path.read_bytes())
    found=0
    for node in tree.iter():
        label=_local(node).split('_',1)[0]
        if ext.startswith('.fo'):
            if label not in {'p','h'}:
                continue
            text=''.join(node.itertext())
        elif label in {'文本串','文本','数据值','数值','字符串','数据','值','t','v'}:
            text=node.text or ''
        else:
            continue
        if text.strip():
            found+=1
            yield f'text {found}',text
    if not found:
        raise ValueError('未识别到可读取的正文，请导出为 Office 文档或 PDF。')


def message_units(path):
    import olefile
    with olefile.OleFileIO(str(path)) as ole:
        for label,key in [('subject','0037'),('from','0C1A'),('recipients','0E04'),('body','1000')]:
            for suffix,encoding in [('001F','utf-16-le'),('001E','cp1252')]:
                name='__substg1.0_'+key+suffix
                if not ole.exists(name):
                    continue
                if ole.get_size(name)>16*1024*1024:
                    raise ValueError('邮件正文超过 16 MB。')
                text=ole.openstream(name).read().decode(encoding,errors='replace').rstrip('\x00')
                if text.strip():
                    yield 'message '+label,text
                    if label=='body':
                        return
                    break
        raise ValueError('邮件没有可读取的纯文本正文，请导出为 EML。')

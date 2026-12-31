"""Workspace-local, immutable intermediate outputs. No provider access or execution."""
from contextlib import closing
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import sys
import uuid
if __name__ == '__main__':
    sys.path.insert(0, str(Path(__file__).resolve().parent))
import workspace_files as files


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()


def local_folder(workspace_id, area):
    files.workspace(workspace_id)
    root = files.home()
    folder = root / area
    if area == 'documents':
        folder = folder / workspace_id
    for p in [root / area, folder]:
        if p.is_symlink() or getattr(p,'is_junction',lambda:False)():
            raise ValueError('工作区生成路径已变化。')
        p.mkdir(exist_ok=True)
    if folder.resolve(strict=True) != root.resolve(strict=True) / folder.relative_to(root):
        raise ValueError('工作区生成路径已变化。')
    return folder


def clean(text):
    if not isinstance(text, str) or not text.strip() or len(text) > 32000 or re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]',text):
        raise ValueError('内容为空、包含非法字符或超过 32000 字符，请缩小处理范围。')
    return text.replace('\r\n','\n').replace('\r','\n')


def validate_key(key):
    if not isinstance(key,str) or not re.fullmatch(r'[a-f0-9-]{36}', key):
        raise ValueError('无效的中间成果编号。')


def append(db,key,index,text,cursor,label):
    """Only commit a whole, ordered model response and its next cursor."""
    validate_key(key)
    value = clean(text)
    if type(index) is not int or not 0 <= index < 20000 or len(json.dumps(cursor)) > 2048:
        raise ValueError('成果位置超出范围。')
    with db:
        db.execute('BEGIN IMMEDIATE')
        old = db.execute('SELECT value,cursor FROM outputs WHERE job=? AND n=?',(key,index)).fetchone()
        if old:
            if old[0] != value or json.loads(old[1]) != cursor:
                raise ValueError('已有同位置的中间成果，未重复写入。')
            return {'saved':True}
        last = db.execute('SELECT n,cursor FROM outputs WHERE job=? ORDER BY n DESC LIMIT 1',(key,)).fetchone()
        if index != (last[0]+1 if last else 0) or (last and last[1]=='null'):
            raise ValueError('中间成果缺段或已经完成。')
        db.execute('INSERT INTO outputs VALUES(?,?,?,?,?)',(key,index,value,json.dumps(cursor),str(label)[:300]))
    return {'saved':True}


def read(db,key,index,offset,limit):
    validate_key(key)
    if not all(type(v) is int and v >= 0 for v in [index,offset,limit]) or not 1 <= limit <= 16000:
        raise ValueError('成果读取位置无效。')
    row = db.execute('SELECT value,cursor,label FROM outputs WHERE job=? AND n=?',(key,index)).fetchone()
    if not row:
        return dict(missing=True)
    value = row[0][offset:offset+limit]
    return dict(text=value, label=row[2], cursor=json.loads(row[1]), length=len(row[0]),
                next_offset=offset+len(value) if offset+len(value)<len(row[0]) else None)


def read_docx(path):
    from docx import Document
    with files.checked_zip(path):
        doc = Document(str(path))
    rows = [(p.style.name,p.text,bool(p.paragraph_format.page_break_before)) for p in doc.paragraphs]
    if (not rows or doc.core_properties.identifier != 'PagePilot-' + digest(rows) or
            any(style not in ('Title','Heading 1','Heading 2','Normal') for style,_,_ in rows)):
        raise ValueError('文稿已更改或不是本工作区可组装的文稿。')
    return rows


def save_docx(path, rows):
    from docx import Document
    from docx.shared import Pt, Cm, RGBColor
    from docx.oxml.ns import qn
    doc = Document()
    doc.core_properties.identifier = 'PagePilot-' + digest(rows)
    doc.core_properties.title = rows[0][1]
    doc.core_properties.author = 'PagePilot'
    sec = doc.sections[0]
    sec.page_width, sec.page_height = Cm(21), Cm(29.7)
    sec.left_margin = sec.right_margin = Cm(2.6)
    sec.top_margin = sec.bottom_margin = Cm(2.4)
    for style in ('Title','Heading 1','Heading 2','Normal','Footer'):
        s = doc.styles[style]
        s.font.name = 'Calibri'
        s._element.get_or_add_rPr().rFonts.set(qn('w:eastAsia'),'宋体' if style == 'Normal' else '微软雅黑')
    doc.styles['Normal'].font.size = Pt(11)
    doc.styles['Normal'].paragraph_format.line_spacing = 1.35
    doc.styles['Normal'].paragraph_format.space_after = Pt(6)
    doc.styles['Normal'].paragraph_format.widow_control = True
    for name,size in [('Title',21),('Heading 1',15),('Heading 2',13)]:
        style=doc.styles[name]
        style.font.size=Pt(size)
        style.font.bold=True
        style.font.color.rgb=RGBColor.from_string('164E49' if name!='Title' else '17384B')
        style.paragraph_format.keep_with_next=True
        style.paragraph_format.keep_together=True
    for style, text, split in rows:
        p = doc.add_paragraph(text, style)
        if split:
            p.paragraph_format.page_break_before = True
    doc.save(str(path))


def transcript_paragraphs(text):
    # Bound runs of Word line breaks. A single paragraph with tens of
    # thousands of breaks is expensive to reopen. Each paragraph boundary
    # consumes exactly one existing newline, never a character or a space.
    start = lines = 0
    for match in re.finditer('\n',text):
        lines += 1
        if lines >= 512 or match.start()-start >= 24000:
            yield text[start:match.start()]
            start, lines = match.end(), 0
    yield text[start:]


def publish(db,workspace_id,title,parts,format,labels,breaks,layout='literal'):
    if layout not in ('literal','report'):
        raise ValueError('layout 应为 literal 或 report。')
    if not isinstance(title,str) or not 1 <= len(title.strip()) <= 100 or '\n' in title or '\r' in title:
        raise ValueError('文稿标题需要 1–100 个字符。')
    if format not in ('docx','txt','md') or not isinstance(parts,list) or not 1 <= len(parts) <= 500:
        raise ValueError('每次组装 1–500 个片段，可选择 docx、txt 或 md。')
    rows = [('Title',clean(title.strip()),False)]
    chars = 0
    def add(style,text,split=False):
        nonlocal chars
        chars += len(text)
        if chars > 5000000 or len(rows)>=20000:
            raise ValueError('文稿超过 500 万字符或 2 万段，请分卷。')
        rows.append((style,text,split))
    def prose(text,split):
        if layout!='report' or format!='docx':
            add('Normal',text,split)
            return
        # Only opt-in authored prose. Literal transcripts, raw jobs and
        # imported volumes retain line breaks, numbering and source text.
        for line in text.split('\n'):
            label=line.strip()
            if len(rows)==1 and label in (rows[0][1],'《'+rows[0][1]+'》','# '+rows[0][1]):
                continue
            style='Normal'
            if len(label)<=90:
                if label.startswith(('## ','# ')):
                    style,line='Heading 1',label.split(' ',1)[1]
                elif label.startswith('### '):
                    style,line='Heading 2',label[4:]
                elif re.match(r'^(?:[一二三四五六七八九十百]+、|第[一二三四五六七八九十百0-9]+[篇章节])\S',label):
                    style='Heading 1'
            add(style,line,split)
            split=False
    inputs=[]
    for i, part in enumerate(parts):
        split = bool(breaks and i)
        if part['kind']=='note':
            prose(clean(part['text']),split)
        elif part['kind']=='job':
            key = part['id']
            validate_key(key)
            count,last = db.execute('SELECT COUNT(*),MAX(n) FROM outputs WHERE job=?',(key,)).fetchone()
            if (not count or count != part['count'] or last+1 != count or
                    db.execute('SELECT cursor FROM outputs WHERE job=? AND n=?',(key,last)).fetchone()[0]!='null'):
                raise ValueError('成果尚未完成或缺段，请接续任务后再组装。')
            entries = db.execute('SELECT n,value,label,cursor FROM outputs WHERE job=? ORDER BY n',(key,))
            if part.get('verbatim'):
                # A chunk boundary can be in the middle of a word. Only
                # page boundaries introduce a newline, never IPC limits.
                buffer, size, separator = [], 0, ''
                for n,value,label,cursor in entries:
                    if n==0 and labels:
                        add('Heading 2',label.rsplit(' · ',1)[0],split)
                    size += len(value)+len(separator)
                    if size>5000000:
                        raise ValueError('文字层过长，请分卷。')
                    buffer.extend((separator,value))
                    separator='' if (json.loads(cursor) or {}).get('offset') else '\n'
                value = ''.join(buffer)
                blocks = transcript_paragraphs(value) if format=='docx' else (value,)
                for index,block in enumerate(blocks):
                    add('Normal',block,split and not labels and index==0)
            else:
                for n,value,label,_ in entries:
                    if labels and label:
                        add('Heading 2',label,split if n==0 else False)
                    add('Normal',value,split and n==0 and not (labels and label))
        elif part['kind']=='document' and part['file_id'].startswith('documents:') and part.get('revision'):
            inputs.append((part['file_id'],part['revision']))
            path,_=files.validated(workspace_id,*inputs[-1])
            if path.suffix.lower()=='.docx':
                for style,text,br in read_docx(path):
                    if style=='Title':
                        add('Heading 1',text,split)
                    else:
                        add('Heading 2' if style=='Heading 1' else style,text,br)
            elif path.suffix.lower() in ('.txt','.md') and path.stat().st_size<=16000000:
                add('Normal',path.read_text(encoding='utf-8'),split)
            else:
                raise ValueError('请选择已生成的文稿。')
        else:
            raise ValueError('请选择已完成的任务、笔记或生成的文稿。')
    folder = local_folder(workspace_id,'documents')
    slug = re.sub(r'[\\/:*?"<>|]','_',title).strip(' .')[:48].strip(' .') or '文稿'
    name = f'{slug}-{digest(rows)[:12]}.{format}'
    target = folder / name
    markdown = {'Title':'# ','Heading 1':'## ','Heading 2':'### ','Normal':''}
    content = '\n\n'.join((markdown[style] if format=='md' else '')+text for style,text,br in rows)+'\n' if format!='docx' else None
    def check(path):
        ok = read_docx(path)==rows if format=='docx' else path.read_text(encoding='utf-8')==content
        if not ok:
            raise ValueError('回读与预期内容不一致，未覆盖已有文稿。')
        for fid,rev in inputs:
            files.validated(workspace_id,fid,rev)
    if not target.exists():
        temporary = folder / ('.'+uuid.uuid4().hex+'.tmp')
        try:
            if format=='docx':
                save_docx(temporary,rows)
            else:
                temporary.write_text(content,encoding='utf-8',newline='\n')
            check(temporary)
            try:
                temporary.rename(target)  # On Windows an existing file cannot be overwritten.
            except FileExistsError:
                pass
        finally:
            temporary.unlink(missing_ok=True)
    fid = files.file_id({'id':'documents'},name)
    path,stamp = files.validated(workspace_id,fid)
    check(path)
    files.validated(workspace_id,fid,stamp)
    return dict(file_id=fid, revision=stamp, name=name, saved=True, parts=len(parts),format=format,
                characters=chars, status='saved')


def observation(db, action, key, text, offset, limit):
    """Store only tool output. Receipts are never eligible for publication as a job."""
    validate_key(key)
    db.execute('CREATE TABLE IF NOT EXISTS observations (id TEXT PRIMARY KEY,value TEXT NOT NULL,bytes INTEGER NOT NULL)')
    if action == 'store_result':
        if not isinstance(text, str) or not text or len(text) > 4000000:
            raise ValueError('单次工具缓存超出限制。')
        size = len(text.encode('utf-8'))
        with db:
            db.execute('BEGIN IMMEDIATE')
            used = db.execute('SELECT COALESCE(SUM(bytes),0) FROM observations').fetchone()[0]
            if used + size > 64 * 1024 * 1024:
                raise ValueError('本聊天的工具缓存已满。')
            db.execute('INSERT INTO observations VALUES(?,?,?)', (key, text, size))
        return {'saved': True}
    if type(offset) is not int or not 0 <= offset <= 4000000 or type(limit) is not int or not 1 <= limit <= 4000:
        raise ValueError('缓存页范围无效。')
    row = db.execute('SELECT value FROM observations WHERE id=?', (key,)).fetchone()
    if not row:
        return {'unavailable': True}
    value = row[0][offset:offset + limit]
    end = offset + len(value)
    return {'value': value, 'offset': offset, 'next': end if end < len(row[0]) else None}


def artifact(workspace_id, action, key=None, index=0, text=None, cursor=None, label='', offset=0,
             limit=4000, title=None, parts=None, format='docx', labels=False, breaks=False, sources=None, layout='literal'):
    base = local_folder(workspace_id,'.tasks')
    path = base / (workspace_id+'.artifacts.sqlite3')
    if path.is_symlink() or getattr(path,'is_junction',lambda:False)():
        raise ValueError('成果缓存路径无效。')
    references = [dict(v,label=v['id']) for v in sources or ()]
    if any(not v.get('revision') for v in references) or files.verify_task(workspace_id,references):
        raise ValueError('来源版本已变化或缺失，不能继续使用旧成果。')
    with closing(sqlite3.connect(path,timeout=10)) as db:
        db.execute('PRAGMA busy_timeout=10000')
        try:
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('PRAGMA synchronous=FULL')
        except sqlite3.Error:
            pass
        if action in ('store_result', 'recall_result'):
            return observation(db, action, key, text, offset, limit)
        db.execute('CREATE TABLE IF NOT EXISTS outputs (job TEXT,n INTEGER,value TEXT,cursor TEXT,label TEXT,PRIMARY KEY(job,n))')
        if action=='append':
            return append(db,key,index,text,cursor,label)
        if action=='read':
            return read(db,key,index,offset,limit)
        if action=='publish':
            return publish(db,workspace_id,title,parts,format,labels,breaks,layout)
        raise ValueError('不支持的成果操作。')


def run_cache_pipe():
    """One short-lived pipe per active workspace. Recheck grants on every call."""
    sys.stdin.reconfigure(encoding='utf-8')
    sys.stdout.reconfigure(encoding='utf-8')
    bound = None
    for line in sys.stdin:
        try:
            args = json.loads(line)
            if args.get('action') not in ('append','read','recall_result'):
                raise ValueError('缓存操作不可用。')
            if bound is None:
                bound = args['workspace_id']
            if not re.fullmatch('[a-f0-9]{32}',bound) or args['workspace_id'] != bound:
                raise ValueError('工作区已变化。')
            reply = {'result': artifact(**args)}
        except Exception as exc:
            reply = {'error': str(exc) if isinstance(exc,ValueError) else '读写本地成果缓存失败，请核对任务进度。'}
        print(json.dumps(reply,ensure_ascii=False),flush=True)


if __name__ == '__main__':
    run_cache_pipe()

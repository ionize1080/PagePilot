"""Extended format readers for code, configs, emails, calendars, contacts,
subtitles, vector SVGs, and read-only SQLite databases.

All parsers are strictly read-only, never execute scripts/macros/queries, and
keep bounded output sizes consistent with PagePilot's workspace security model.
"""
from contextlib import closing, contextmanager
from email import policy
from email.parser import BytesParser
from html.parser import HTMLParser
from pathlib import Path
import re
import sqlite3


def _strip_html(content):
    class Text(HTMLParser):
        def __init__(self):
            super().__init__(convert_charrefs=True)
            self.parts, self.hidden = [], 0

        def handle_starttag(self, tag, attrs):
            if tag in ('script', 'style', 'noscript'):
                self.hidden += 1
            if tag in ('p', 'div', 'br', 'tr', 'li', 'h1', 'h2', 'h3', 'h4'):
                self.parts.append('\n')

        def handle_endtag(self, tag):
            if tag in ('script', 'style', 'noscript'):
                self.hidden = max(0, self.hidden - 1)

        def handle_data(self, data):
            if not self.hidden:
                self.parts.append(data)

    parser = Text()
    parser.feed(content)
    text = ''.join(parser.parts)
    return re.sub(r'\n{3,}', '\n\n', text).strip()


def eml_units(path):
    """Parse RFC 822 .eml / .mht / .mhtml files safely without executing scripts."""
    if path.stat().st_size > 32 * 1024 * 1024:
        raise ValueError('邮件 / MHTML 单次解析上限为 32 MB。')
    with path.open('rb') as f:
        msg = BytesParser(policy=policy.default).parse(f)
    headers = []
    for key in ('From', 'To', 'Cc', 'Date', 'Subject', 'Content-Location'):
        val = msg.get(key)
        if val:
            headers.append(f'{key}: {str(val).strip()}')
    if headers:
        yield 'headers', '\n'.join(headers)

    attachments = []
    plain_parts = []
    html_parts = []

    if msg.is_multipart():
        for part in msg.walk():
            if part.is_multipart():
                continue
            disp = str(part.get_content_disposition() or '').lower()
            filename = part.get_filename()
            ctype = part.get_content_type()
            payload = part.get_payload(decode=True) or b''
            if disp == 'attachment' or filename:
                attachments.append(f'{filename or "(unnamed)"} ({ctype}, {len(payload)} bytes)')
                continue
            charset = part.get_content_charset() or 'utf-8'
            if ctype == 'text/plain':
                plain_parts.append(payload.decode(charset, errors='replace').strip())
            elif ctype == 'text/html':
                html_parts.append(_strip_html(payload.decode(charset, errors='replace')))
    else:
        payload = msg.get_payload(decode=True) or b''
        charset = msg.get_content_charset() or 'utf-8'
        text = payload.decode(charset, errors='replace')
        if msg.get_content_type() == 'text/html':
            html_parts.append(_strip_html(text))
        else:
            plain_parts.append(text.strip())

    body = '\n\n'.join(p for p in (plain_parts or html_parts) if p)
    if body:
        for i in range(0, len(body), 4096):
            yield f'body block {i // 4096 + 1}', body[i:i + 4096]
    if attachments:
        yield 'attachments', 'Attachments (not auto-extracted):\n' + '\n'.join(
            f'- {item}' for item in attachments[:100]
        )


def ics_units(path, decode_fn):
    """Parse iCalendar (.ics) events and tasks."""
    if path.stat().st_size > 16 * 1024 * 1024:
        raise ValueError('日历文件单次解析上限为 16 MB。')
    raw = decode_fn(path.read_bytes())
    # Unfold RFC 5545 folded lines
    unfolded = re.sub(r'\r?\n[ \t]', '', raw)
    events = []
    current = None
    kind = None
    for line in unfolded.splitlines():
        s = line.strip()
        if s in ('BEGIN:VEVENT', 'BEGIN:VTODO', 'BEGIN:VJOURNAL'):
            kind = s.split(':', 1)[1]
            current = []
        elif s.startswith('END:') and current is not None and s[4:] == kind:
            if current:
                events.append((kind, '\n'.join(current)))
            current = None
            kind = None
        elif current is not None:
            key = s.split(':', 1)[0].split(';', 1)[0].upper()
            if key in ('SUMMARY', 'DTSTART', 'DTEND', 'DUE', 'LOCATION', 'ORGANIZER', 'ATTENDEE', 'STATUS', 'DESCRIPTION', 'RRULE'):
                current.append(s[:1000])
    if not events:
        for i, line in enumerate(unfolded.splitlines(), 1):
            if line.strip():
                yield f'line {i}', line
        return
    for idx, (ev_kind, text) in enumerate(events, 1):
        yield f'{ev_kind.lower()} {idx}', text


def vcf_units(path, decode_fn):
    """Parse vCard (.vcf) contact cards."""
    if path.stat().st_size > 16 * 1024 * 1024:
        raise ValueError('联系人文件单次解析上限为 16 MB。')
    raw = decode_fn(path.read_bytes())
    unfolded = re.sub(r'\r?\n[ \t]', '', raw)
    card = None
    idx = 0
    for line in unfolded.splitlines():
        s = line.strip()
        if s.upper() == 'BEGIN:VCARD':
            card = []
        elif s.upper() == 'END:VCARD' and card is not None:
            idx += 1
            if card:
                yield f'contact {idx}', '\n'.join(card)
            card = None
        elif card is not None:
            key = s.split(':', 1)[0].split(';', 1)[0].upper()
            if key in ('FN', 'N', 'ORG', 'TITLE', 'EMAIL', 'TEL', 'ADR', 'URL', 'NOTE'):
                card.append(s[:500])


def subtitle_units(path, decode_fn):
    """Parse .srt and .vtt subtitle / transcript files into timestamped cues."""
    if path.stat().st_size > 16 * 1024 * 1024:
        raise ValueError('字幕文件单次解析上限为 16 MB。')
    raw = decode_fn(path.read_bytes()).replace('\r\n', '\n').replace('\r', '\n')
    blocks = re.split(r'\n{2,}', raw.strip())
    cue_idx = 0
    for block in blocks:
        lines = [ln.strip() for ln in block.split('\n') if ln.strip()]
        if not lines or lines[0].upper().startswith(('WEBVTT', 'NOTE', 'STYLE', 'REGION')):
            continue
        ts_idx = next((i for i, ln in enumerate(lines) if '-->' in ln), -1)
        if ts_idx >= 0:
            cue_idx += 1
            ts = lines[ts_idx]
            body = ' '.join(re.sub(r'<[^>]+>', '', ln) for ln in lines[ts_idx + 1:]).strip()
            if body:
                yield f'cue {cue_idx} [{ts}]', body
        else:
            cue_idx += 1
            yield f'cue {cue_idx}', ' '.join(lines)


def svg_units(path):
    """Safely extract text labels and metadata from SVG vector files."""
    if path.stat().st_size > 16 * 1024 * 1024:
        raise ValueError('SVG 文件单次解析上限为 16 MB。')
    raw = path.read_bytes()
    try:
        from lxml import etree
        tree = etree.fromstring(raw, parser=etree.XMLParser(resolve_entities=False, no_network=True))
        dims = []
        for attr in ('width', 'height', 'viewBox'):
            val = tree.get(attr)
            if val:
                dims.append(f'{attr}={val}')
        if dims:
            yield 'svg metadata', 'SVG ' + ', '.join(dims)
        idx = 0
        for el in tree.xpath('//*[local-name()="title" or local-name()="desc" or local-name()="text"]'):
            tag = etree.QName(el).localname
            txt = ' '.join(''.join(el.itertext()).split())
            if txt:
                idx += 1
                yield f'svg {tag} {idx}', txt
        if idx == 0:
            yield 'svg notice', '[SVG contains no text elements; vector paths only.]'
    except ImportError:
        import xml.etree.ElementTree as ET
        tree = ET.fromstring(raw)
        idx = 0
        for el in tree.iter():
            tag = el.tag.rsplit('}', 1)[-1]
            if tag in ('title', 'desc', 'text'):
                txt = ' '.join(''.join(el.itertext()).split())
                if txt:
                    idx += 1
                    yield f'svg {tag} {idx}', txt


@contextmanager
def _database(path):
    """Inspect only a standalone, quiescent copy. Never follow a view."""
    path = path.resolve()
    if any(Path(str(path) + suffix).exists() for suffix in ('-wal', '-journal')):
        raise ValueError('数据库存在事务日志，请先导出独立的 SQLite 快照。')
    with closing(sqlite3.connect(path.as_uri() + '?mode=ro&immutable=1', uri=True, timeout=2)) as conn:
        conn.execute('PRAGMA query_only = ON')
        conn.execute('PRAGMA trusted_schema = OFF')
        conn.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 2 * 1024 * 1024)
        conn.setlimit(sqlite3.SQLITE_LIMIT_COLUMN, 512)
        conn.setlimit(sqlite3.SQLITE_LIMIT_EXPR_DEPTH, 64)
        ticks = iter(range(4000))
        conn.set_progress_handler(lambda: next(ticks, None) is None, 1000)
        yield conn


_OBJECTS = (" FROM main.sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%'")
_ORDER = ' ORDER BY type, name'


def _schema(conn, kind, name, ddl):
    # Never evaluate SQL provided by the file. An external/virtual table
    # can dispatch an extension even for a seemingly ordinary SELECT.
    if kind != 'table' or not re.match(r'^\s*CREATE\s+TABLE\b', ddl or '', re.I):
        return None, [], None
    quoted = '"' + name.replace('"', '""') + '"'
    cols = list(conn.execute(f'PRAGMA main.table_info({quoted})'))
    count = conn.execute(f'SELECT COUNT(*) FROM main.{quoted}').fetchone()[0]
    return quoted, cols, count


def sqlite_units(path):
    """Read bounded schemas and samples, without executing views or virtual tables."""
    with _database(path) as conn:
        objects = conn.execute('SELECT type,name,substr(sql,1,1500)' + _OBJECTS + _ORDER + ' LIMIT 201')
        any_table = False
        for index, (kind, name, ddl) in enumerate(objects):
            any_table = True
            if index == 200:
                yield 'sqlite notice', '[First 200 objects only. Use the outline to inspect more.]'
                break
            table, cols, count = _schema(conn, kind, name, ddl)
            desc = ', '.join(f'{c[1]} {c[2] or "ANY"}{" PK" if c[5] else ""}' for c in cols)[:3000]
            size = f'{count} rows' if count is not None else 'schema only'
            yield f'sqlite {kind} {name} schema', f'{kind.upper()} {name} ({size})\nColumns: {desc}\nDDL: {ddl or ""}'
            if not cols:
                continue
            lines = ['\t'.join(str(c[1]) for c in cols)[:3000]]
            try:
                for row in conn.execute(f'SELECT * FROM main.{table} LIMIT 50'):
                    lines.append('\t'.join(
                        f'<blob {len(v)}B>' if isinstance(v, bytes) else str(v)[:300] if v is not None else ''
                        for v in row)[:4096])
                    if sum(map(len, lines)) >= 12000:
                        break
            except sqlite3.DataError:
                yield f'sqlite {kind} {name} notice', '[Sample is too large to display.]'
                continue
            if len(lines) > 1:
                yield f'sqlite {kind} {name} sample (first {len(lines)-1} rows)', '\n'.join(lines)
        if not any_table:
            yield 'sqlite schema', '[Empty SQLite database: no user tables or views.]'


def sqlite_outline(path, start=1, count=40):
    """Page the catalog before measuring tables."""
    with _database(path) as conn:
        total = conn.execute('SELECT COUNT(*)' + _OBJECTS).fetchone()[0]
        objects = conn.execute('SELECT type,name,substr(sql,1,1500)' + _OBJECTS + _ORDER +
                               ' LIMIT ? OFFSET ?', (count, start - 1))
        entries = []
        for idx, (kind, name, ddl) in enumerate(objects, start):
            _, columns, rows = _schema(conn, kind, name, ddl)
            cols = [c[1] for c in columns[:30]]
            label = f'{rows} rows' if rows is not None else 'schema only'
            entries.append(dict(unit=idx, location=f'sqlite {kind} {name}', kind=kind,
                                name=name, rows=rows, columns=cols,
                                preview=f'{kind} {name} ({label}): ' + ', '.join(cols[:12])))
        return entries, total


_PY_SYMBOL_PATTERNS = [
    (re.compile(r'^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)'), 'function'),
    (re.compile(r'^\s*class\s+([A-Za-z_]\w*)'), 'class'),
    (re.compile(r'^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)'), 'function'),
    (re.compile(r'^\s*(?:export\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)'), 'type'),
    (re.compile(r'^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:fn|struct|enum|trait|impl|mod)\s+([A-Za-z_][\w<>:]*)'), 'symbol'),
    (re.compile(r'^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)'), 'function'),
    (re.compile(r'^(#{1,6})\s+(.+)$'), 'heading'),
    (re.compile(r'^\[([^\[\]]{1,80})\]\s*$'), 'section'),
    (re.compile(r'^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(?:TABLE|VIEW|INDEX|FUNCTION)\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(]+)', re.I), 'sql'),
]


def python_symbol_outline(text, start=1, count=40):
    """Pure-Python fallback symbol outline when Rust accelerator is disabled."""
    symbols = []
    lines = text.splitlines()
    for line_no, raw in enumerate(lines, 1):
        for pat, kind in _PY_SYMBOL_PATTERNS:
            m = pat.match(raw)
            if m:
                name = m.group(2) if kind == 'heading' else m.group(1)
                symbols.append(dict(
                    unit=line_no,
                    location=f'line {line_no}',
                    kind=kind,
                    name=name[:80],
                    preview=raw.strip()[:100],
                    chars=len(raw),
                ))
                break
    if not symbols:
        return None
    begin = max(0, start - 1)
    end = min(len(symbols), begin + count)
    return dict(
        mode='symbols',
        total_lines=len(lines),
        total_symbols=len(symbols),
        entries=symbols[begin:end],
        next_start=end + 1 if end < len(symbols) else None,
        engine='python',
    )

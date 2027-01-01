"""Single-pass edits of ordinary DOCX runs. Never search newly inserted text."""
from bisect import bisect_right
from copy import copy, deepcopy
from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
from io import BytesIO
import os
from pathlib import Path
import re
import tempfile
import zipfile

from lxml import etree
from workspace_files import checked_zip, xml

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
SPACE = "{http://www.w3.org/XML/1998/namespace}space"
PART = "word/document.xml"
MAX_BYTES = 100 * 1024 * 1024


class Rejected(Exception):
    """Raised before the atomic commit only."""


@dataclass
class Plan:
    path: Path
    digest: bytes
    document: bytes
    count: int
    skipped: int

    def commit(self):
        path = self.path
        temp = None
        try:
            if path.stat().st_size > MAX_BYTES:
                raise Rejected("FILE_CHANGED")
            with path.open("rb") as src:
                if hashlib.file_digest(src, "sha256").digest() != self.digest:
                    raise Rejected("FILE_CHANGED")
                src.seek(0)
                with checked_zip(src) as before, tempfile.NamedTemporaryFile(
                        dir=path.parent, prefix=".pagepilot-", suffix=".tmp", delete=False) as out:
                    temp = Path(out.name)
                    with zipfile.ZipFile(out, "w") as after:
                        for info in before.infolist():
                            data = self.document if info.filename == PART else before.read(info)
                            after.writestr(copy(info), data)
                    out.flush()
                    os.fsync(out.fileno())
            with checked_zip(temp) as final:
                if final.testzip() or final.read(PART) != self.document:
                    raise Rejected("FILE_INVALID")
            with path.open("rb") as src:
                if hashlib.file_digest(src, "sha256").digest() != self.digest:
                    raise Rejected("FILE_CHANGED")
            if any((path.parent / ("~$" + path.name[i:])).exists() for i in (0,1,2)):
                raise Rejected("FILE_BUSY")
            os.replace(temp, path)
            temp = None
        except (OSError, zipfile.BadZipFile, ValueError) as exc:
            raise Rejected("FILE_BUSY") from exc
        finally:
            if temp:
                try:
                    temp.unlink(missing_ok=True)
                except OSError:
                    pass
        return dict(success=True, saved=True, replacements=self.count, skippedParagraphs=self.skipped,
                    scope="Ordinary main-story and table paragraphs. Verify any skipped complex paragraphs separately.")


def prepare(filename, old, new, author=None):
    path = Path(filename)
    if not path.suffix:
        path = path.with_suffix(".docx")
    if (path.suffix.lower() != ".docx" or not path.is_file() or path.is_symlink() or
            not os.access(path, os.W_OK) or path.stat().st_size > MAX_BYTES):
        raise Rejected("FILE_INVALID")
    if (not old or new == old or len(old) > 16000 or len(new) > 16000 or
            any(ord(c) < 32 for c in old + new) or author is not None and not 0 < len(author) <= 255):
        raise Rejected("ARGUMENTS")
    path = path.resolve()
    raw = path.read_bytes()
    with checked_zip(BytesIO(raw)) as package:
        names = package.namelist()
        if (len(set(n.casefold() for n in names)) != len(names) or PART not in names or
                any(n.lower().startswith("_xmlsignatures/") for n in names)):
            raise Rejected("FILE_INVALID")
        if "word/settings.xml" in names:
            settings = xml(package.read("word/settings.xml"))
            for item in settings.iter(W+"documentProtection"):
                if item.get(W+"enforcement", "1") not in {"0", "false", "off"}:
                    raise Rejected("PROTECTED")
            if author is None and any(e.get(W+"val", "1") not in {"0", "false", "off"}
                                      for e in settings.iter(W+"trackRevisions")):
                raise Rejected("FILE_TRACKED")
        root = xml(package.read(PART))
    if root.getroottree().docinfo.doctype or root.tag != W+"document":
        raise Rejected("FILE_INVALID")
    body = root.find(W+"body")
    if body is None:
        raise Rejected("FILE_INVALID")
    timestamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    serial = max((int(v) for e in root.iter() if (v := e.get(W+"id", "")).isdecimal() and len(v)<11), default=0)
    total = skipped = field_depth = emitted = 0

    def revision(tag):
        nonlocal serial
        serial += 1
        if serial > 2147483647:
            raise Rejected("FILE_INVALID")
        return etree.Element(W+tag, {W+"author": author, W+"date": timestamp, W+"id": str(serial)})

    def run(source, text, deleted=False):
        nonlocal emitted
        emitted += 1
        if emitted > 100000:
            raise Rejected("FILE_LIMIT")
        result = etree.Element(W+"r", dict(source.attrib))
        props = source.find(W+"rPr")
        if props is not None:
            result.append(deepcopy(props))
        etree.SubElement(result, W+("delText" if deleted else "t"), {SPACE: "preserve"}).text = text
        return result

    for p in body.iter(W+"p"):
        blocked = field_depth > 0
        for marker in p.iter(W+"fldChar"):
            typ = marker.get(W+"fldCharType")
            field_depth = max(0, field_depth + (typ == "begin") - (typ == "end"))
            blocked = True
        runs = [r for r in p if r.tag == W+"r"]
        style = p.find(W+"pPr/"+W+"pStyle")
        blocked |= (style is not None and style.get(W+"val","").upper().startswith("TOC"))
        blocked |= any(e.tag not in (W+"document",W+"body",W+"tbl",W+"tr",W+"tc") for e in p.iterancestors())
        blocked |= any(e.tag not in (W+"pPr",W+"r") for e in p)
        blocked |= any(any(e.tag not in (W+"rPr",W+"t") for e in r) or r.find(W+"rPr/"+W+"rPrChange") is not None
                       or r.find(W+"rPr/"+W+"vanish") is not None for r in runs)
        if blocked:
            skipped += int(old in "".join(t.text or "" for t in p.iter(W+"t")))
            continue
        parts = ["".join(t.text or "" for t in r.iterchildren(W+"t")) for r in runs]
        text = "".join(parts)
        count = text.count(old)
        if not count:
            continue
        total += count
        if total > 10000 or total * len(new) > 2_000_000:
            raise Rejected("FILE_LIMIT")
        ends, size = [], 0
        for piece in parts:
            size += len(piece)
            ends.append(size)

        def span(first, last, deleted=False, *, ends=ends, runs=runs, text=text):
            while first < last:
                index = bisect_right(ends, first)
                stop = min(last, ends[index])
                yield run(runs[index], text[first:stop], deleted)
                first = stop

        output = [element for element in p if element.tag == W+"pPr"]
        cursor = 0
        for match in re.finditer(re.escape(old), text):
            start, end = match.span()
            output.extend(span(cursor, start))
            if author is not None:
                removed = revision("del")
                removed.extend(span(start, end, True))
                output.append(removed)
                if new:
                    inserted = revision("ins")
                    inserted.append(run(runs[bisect_right(ends, start)], new))
                    output.append(inserted)
            elif new:
                output.append(run(runs[bisect_right(ends, start)], new))
            cursor = end
        output.extend(span(cursor, len(text)))
        p[:] = output
        actual = "".join(t.text or "" for t in p.iter(W+"t"))
        if actual != text.replace(old, new):
            raise Rejected("FILE_INVALID")
    if not total:
        raise Rejected("FILE_COMPLEX" if skipped else "FILE_MISS")
    data = etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True)
    if len(data) > 64 * 1024 * 1024:
        raise Rejected("FILE_LIMIT")
    return Plan(path, hashlib.sha256(raw).digest(), data, total, skipped)

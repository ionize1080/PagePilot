"""Verified merge of closed DOCX packages. Never open Word or fetch linked content."""
from collections import Counter, deque
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager, ExitStack
from functools import lru_cache
from time import perf_counter
from copy import deepcopy
from dataclasses import dataclass
from hashlib import sha256, file_digest
from io import BytesIO
import os
from pathlib import Path
import posixpath
import re
import tempfile
from urllib.parse import unquote
from uuid import uuid4
import zipfile

from lxml import etree as ET
from workspace_files import checked_zip, xml
from docx_literals import Rejected, W, PART, MAX_BYTES

REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
R = '{' + REL[:-1] + '}'
PKG = '{http://schemas.openxmlformats.org/package/2006/relationships}'
CT = '{http://schemas.openxmlformats.org/package/2006/content-types}'
TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.'
DRAW = '{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}docPr'
ID, VAL = W+'id', W+'val'
STYLES, NUM, TYPES = 'word/styles.xml', 'word/numbering.xml', '[Content_Types].xml'
REFERENCE = {W+k for k in ('pStyle', 'rStyle', 'tblStyle', 'basedOn', 'link', 'next', 'numStyleLink', 'styleLink')}
AUDIT_TAGS = {W+k for k in ('t','delText','instrText','tab','br','drawing','pict','tbl','tr','tc',
             'gridSpan','vMerge','hyperlink','sectPr','footnoteReference','endnoteReference','commentReference')}
AUDIT_TAGS.update({W+k for k in ('sdt','dataBinding','ins','del','moveFrom','moveTo')})
AUDIT_TAGS.add('{http://schemas.openxmlformats.org/officeDocument/2006/math}oMath')
STORE = '{http://schemas.openxmlformats.org/officeDocument/2006/customXml}itemID'
NS = {'r':REL[:-1], 'o':'urn:schemas-microsoft-com:office:office'}
MAX_BATCH = 1024*1024*1024
MAX_CONTENT = 256*1024*1024
MEMORY_INPUT = 8*1024*1024


def media(name):
    return name.startswith('word/media/') and name.lower().endswith(
        ('.png','.jpg','.jpeg','.bmp','.gif','.tif','.tiff','.emf','.wmf','.webp'))


@dataclass(frozen=True)
class Media:
    path: Path
    name: str
    digest: bytes
    size: int


def archive(path):
    # Retain strict XML limits even for image-heavy inputs.
    z=checked_zip(path,stream='word')
    if any(i.file_size>64*1024*1024 and not media(i.filename) for i in z.infolist()):
        z.close()
        raise Rejected('FILE_LIMIT')
    return z


def part_data(z,info,path):
    if isinstance(path,Path) and media(info.filename):
        with z.open(info) as f:
            return Media(path,info.filename,file_digest(f,'sha256').digest(),info.file_size)
    return z.read(info)


def require(test, code='FILE_COMPLEX'):
    if not test:
        raise Rejected(code)


def relfile(part):
    return posixpath.join(posixpath.dirname(part), '_rels', posixpath.basename(part)+'.rels')


def target(part, link):
    path = unquote(link.get('Target', ''))
    path = posixpath.normpath(posixpath.join(posixpath.dirname(part), path)).lstrip('/')
    require(path and '\\' not in path and not path.startswith('..') and ':' not in path)
    return path


def element(data):
    node = xml(data)
    require(not node.getroottree().docinfo.doctype, 'FILE_INVALID')
    return node


class ImportedParts(dict):
    """Only inflate imported parts that actually reach the destination."""
    def __init__(self, archive_file, data):
        self.archive, self.data = archive_file, data
        super().__init__((i.filename,None) for i in archive_file.infolist() if not i.is_dir())
        require(len(self)==sum(not i.is_dir() for i in archive_file.infolist()),'FILE_INVALID')

    def __getitem__(self,key):
        value=super().__getitem__(key)
        if value is None:
            self[key]=value=part_data(self.archive,self.archive.getinfo(key),self.data)
        return value


class Package:
    def __init__(self, data, imported=None):
        self.nodes = {}
        self.relations = {}
        self.counters = {}
        self.style_index = self.template = self.images = self.stories = self.bookmarks = None
        self.num_after = {}
        self.control_ids = None
        if imported is not None:
            self.parts=ImportedParts(imported,data)
        else:
            with archive(data if isinstance(data,Path) else BytesIO(data)) as z:
                self.parts = {i.filename: part_data(z,i,data) for i in z.infolist() if not i.is_dir()}
                require(len(self.parts) == sum(not i.is_dir() for i in z.infolist()), 'FILE_INVALID')
        self.types = self.node(TYPES)
        self.overrides = {i.get('PartName').lstrip('/'): i.get('ContentType') for i in self.types.iter(CT+'Override')}
        self.defaults = {i.get('Extension').lower(): i.get('ContentType') for i in self.types.iter(CT+'Default')}
        require(self.overrides.get(PART,self.defaults.get('xml')) == TYPE+'document.main+xml', 'FILE_INVALID')
        self.skipped = Counter()
        for name in self.parts:
            require(not name.startswith('/') and name == posixpath.normpath(name) and
                    not name.startswith('..') and '\\' not in name and ':' not in name, 'FILE_INVALID')
            require(not name.lower().startswith(('_xmlsignatures/', 'word/activex/', 'word/vbaproject')))
            if name.endswith('.rels'):
                for link in list(self.node(name)):
                    if link.get('TargetMode') == 'External':
                        # Never carry a live mail merge or external template into
                        # the output. Keep the displayed document and fields.
                        kind = link.get('Type')
                        if name == relfile('word/settings.xml') and kind in (REL+'attachedTemplate', REL+'mailMergeSource'):
                            tag = W+('mailMerge' if kind==REL+'mailMergeSource' else 'attachedTemplate')
                            settings = self.node('word/settings.xml')
                            for setting in list(settings.iterchildren(tag)):
                                settings.remove(setting)
                            self.node(name).remove(link)
                            self.skipped[kind[len(REL):]] += 1
                            continue
                        require(link.get('Type') == REL+'hyperlink')
        settings = self.node('word/settings.xml') if 'word/settings.xml' in self.parts else ()
        require(not any(n.tag == W+'documentProtection' and n.get(W+'enforcement') in ('1','true','on') for n in settings), 'FILE_TRACKED')
        self.even = any(n.tag == W+'evenAndOddHeaders' and n.get(VAL) not in ('0','false','off') for n in settings)
        self.body = self.node(PART).find(W+'body')
        require(self.body is not None and len(self.body))
        # A final section is optional in WordprocessingML.
        if self.body[-1].tag != W+'sectPr':
            require(self.body.find(W+'sectPr') is None)
            ET.SubElement(self.body,W+'sectPr')
        require(next(self.body.iter(W+'altChunk', W+'subDoc'),None) is None)
        self.stores = {}
        self.store_props = {}
        for rel in self.node(relfile(PART)) if relfile(PART) in self.parts else ():
            if rel.get('Type') != REL+'customXml':
                continue
            part = target(PART,rel)
            if relfile(part) not in self.parts:
                continue
            for prop in self.node(relfile(part)):
                if prop.get('Type') == REL+'customXmlProps':
                    key = (self.node(target(part,prop)).get(STORE) or '').casefold()
                    require(key and key not in self.stores and part in self.parts)
                    self.stores[key] = part
                    self.store_props[key] = target(part,prop)
        self.bindings = {(n.get(W+'storeItemID') or '').casefold() for n in self.body.iter(W+'dataBinding')}
        require(self.bindings <= self.stores.keys())

    def enable_even_pages(self, destination=False):
        # Word has one switch for the entire document. Make the effective
        # default stories explicit on even pages before enabling that switch.
        if self.even:
            return
        for section in self.body.iter(W+'sectPr'):
            for tag in (W+'headerReference', W+'footerReference'):
                for link in list(section.iterchildren(tag)):
                    role=link.get(W+'type')
                    if role=='even':
                        section.remove(link)
                    elif role=='default':
                        even=deepcopy(link)
                        even.set(W+'type','even')
                        link.addnext(even)
        if destination:
            root=self.ensure('word/settings.xml','settings','settings')
            switch=root.find(W+'evenAndOddHeaders')
            if switch is None:
                switch=ET.Element(W+'evenAndOddHeaders')
                before={W+k for k in ('compat','docVars','rsids','themeFontLang','decimalSymbol','listSeparator')}
                root.insert(next((i for i,n in enumerate(root) if n.tag in before),len(root)),switch)
            switch.set(VAL,'1')
            self.stories=None
        self.even=True

    def allocate(self, root, tag, attr, count):
        key = (root,tag,attr)
        if key not in self.counters:
            self.counters[key] = next_id(root,tag,attr)
        first = self.counters[key]
        self.counters[key] += count
        return first

    def source_styles(self, data):
        # One immutable, byte-matched template per transaction. Only the
        # referenced closure is ever cloned or attached to the target.
        if self.template is None or self.template[0] != data:
            styles = {s.get(W+'styleId'):s for s in element(data).iterchildren(W+'style')}
            default = next((k for k,s in styles.items() if s.get(W+'default') in ('1','true','on')
                            and s.get(W+'type')=='paragraph'),None)
            self.template = (data,styles,default)
            self.shared_styles=set()
            if data==self.parts.get(STYLES):
                # Even byte-identical list styles must retain independent
                # numbering. Exclude them and any style depending on them.
                shared={k for k,v in styles.items() if next(v.iter(W+'numId'),None) is None}
                while True:
                    keep={k for k in shared if all(n.get(VAL) in shared for n in styles[k].iter(*REFERENCE))}
                    if len(keep)==len(shared):
                        self.shared_styles=keep
                        break
                    shared=keep
        return self.template[1:]

    def image_key(self, part, data, kind):
        if (not part.startswith('word/media/') or not kind or not kind.startswith('image/')
                or not isinstance(data,(bytes,Media)) or relfile(part) in self.parts):
            return None
        if isinstance(data,Media):
            return (kind,posixpath.splitext(part)[1].lower(),data.size,data.digest)
        # Python dictionaries compare exact bytes, not just their hash.
        return (kind,posixpath.splitext(part)[1].lower(),data)

    def node(self, name):
        if name not in self.nodes:
            self.nodes[name] = element(self.parts[name])
        return self.nodes[name]

    def put(self, name, data, kind):
        require(name not in self.parts and kind)
        self.parts[name] = data
        if isinstance(data, ET._Element):
            self.nodes[name] = data
        ET.SubElement(self.types, CT+'Override', PartName='/'+name, ContentType=kind)
        self.overrides[name] = kind

    def link(self, part, name, kind, external=False):
        key = relfile(part)
        if key not in self.parts:
            self.nodes[key] = self.parts[key] = ET.Element(PKG+'Relationships', nsmap={None:PKG[1:-1]})
        rels = self.node(key)
        if key not in self.relations:
            self.relations[key] = {item.get('Id') for item in rels}
        ids = self.relations[key]
        rid = 'rIdPP'+str(len(ids)+1)
        while rid in ids:
            rid += 'x'
        ids.add(rid)
        item = ET.SubElement(rels, PKG+'Relationship', Id=rid, Type=kind,
                             Target=name if external else posixpath.relpath(name, posixpath.dirname(part)))
        if external:
            item.set('TargetMode','External')
        return rid

    def ensure(self, name, tag, kind):
        if name not in self.parts:
            self.put(name, ET.Element(W+tag, nsmap={'w':W[1:-1]}), TYPE+kind+'+xml')
            self.link(PART, name, REL+tag)
        return self.node(name)

    def save(self, fp):
        with zipfile.ZipFile(fp, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=3) as z, ExitStack() as current:
            opened=None
            for name, data in self.parts.items():
                if isinstance(data,Media):
                    if opened!=data.path:
                        current.close()
                        source=current.enter_context(archive(data.path))
                        opened=data.path
                    h=sha256()
                    info=zipfile.ZipInfo(name)
                    info.file_size=data.size
                    with source.open(data.name) as src,z.open(info,'w') as dst:
                        while chunk:=src.read(512*1024):
                            h.update(chunk)
                            dst.write(chunk)
                    require(h.digest()==data.digest,'FILE_CHANGED')
                    continue
                if name in self.nodes:
                    data = ET.tostring(self.nodes[name], encoding='UTF-8', xml_declaration=True, standalone=True)
                z.writestr(name, data)


def audit(body):
    # Order, exact run text, tables (including merges), graphics and fields.
    for n in body.iter(*AUDIT_TAGS):
        yield (n.tag, n.text or '', n.get(VAL))


def next_id(root, tag, attr):
    return max((int(n.get(attr)) for n in root.iter(tag)), default=0)+1


class Importer:
    def __init__(self, dest, src, number):
        self.dst, self.src = dest, src
        self.prefix = 'PP'+str(number)+'_'
        self.copied, self.links = {}, {}
        self.by_id = {}
        self.parts = {PART:src.node(PART)}
        self.styles = {}
        self.nums = {}

    def copy(self, part):
        if part in self.copied:
            return self.copied[part]
        require(part not in (PART, NUM, STYLES))
        d, base = posixpath.split(part)
        name = posixpath.join(d, self.prefix+base)
        while name in self.dst.parts:
            name = posixpath.join(d, 'x'+posixpath.basename(name))
        kind = self.src.overrides.get(part) or self.src.defaults.get(base.split('.')[-1].lower())
        image = self.src.image_key(part,self.src.parts[part],kind)
        if image is not None:
            if self.dst.images is None:
                self.dst.images = {}
                for p, data in self.dst.parts.items():
                    mime = self.dst.overrides.get(p) or self.dst.defaults.get(p.split('.')[-1].lower())
                    k = self.dst.image_key(p,data,mime)
                    if k is not None:
                        self.dst.images[k] = p
            if image in self.dst.images:
                self.copied[part] = self.dst.images[image]
                return self.copied[part]
            self.dst.images[image] = name
        self.copied[part] = name
        self.dst.put(name, self.src.parts[part], kind)
        if part.endswith('.xml') and self.src.node(part).tag in (W+'hdr', W+'ftr'):
            self.parts[name] = self.dst.node(name)
        # Dependent parts keep their own local relationship IDs, including
        # charts, SmartArt, header images and embedded Excel chart data.
        key = relfile(part)
        if key in self.src.parts:
            links = deepcopy(self.src.node(key))
            self.dst.nodes[relfile(name)] = self.dst.parts[relfile(name)] = links
            for link in links:
                if link.get('TargetMode') != 'External':
                    link.set('Target', posixpath.relpath(self.copy(target(part,link)),d))
        return name

    def references(self, root, part):
        for n in root.xpath('descendant-or-self::*[@r:* or @o:relid]',namespaces=NS):
            for key, value in n.attrib.items():
                if not key.startswith(R) and key != '{urn:schemas-microsoft-com:office:office}relid':
                    continue
                if (part,value) not in self.links:
                    if part not in self.by_id:
                        rels = self.src.node(relfile(part))
                        self.by_id[part] = {r.get('Id'):r for r in rels}
                        require(len(self.by_id[part]) == len(rels))
                    old = self.by_id[part].get(value)
                    require(old is not None)
                    external = old.get('TargetMode')=='External'
                    path = old.get('Target') if external else self.copy(target(part,old))
                    self.links[part,value] = self.dst.link(part,path,old.get('Type'),external)
                n.set(key,self.links[part,value])

    def notes(self):
        for singular, tags in [('comment',['commentReference','commentRangeStart','commentRangeEnd']),
                               ('footnote',['footnoteReference']),('endnote',['endnoteReference'])]:
            name = 'word/'+singular+'s.xml'
            if name not in self.src.parts:
                continue
            # Threaded replies carry cross-part identities beyond legacy comments.
            require(singular!='comment' or not any(n.startswith('word/commentsExt') for n in self.src.parts))
            dest = self.dst.ensure(name,singular+'s',singular+'s')
            mapping = {}
            for item in list(self.src.node(name)):
                special = item.get(W+'type')
                if special and special!='normal':
                    if any(n.get(W+'type')==special for n in dest):
                        continue
                else:
                    start = self.dst.allocate(dest,W+singular,ID,1)
                    mapping[item.get(ID)] = str(start)
                    item.set(ID,str(start))
                self.references(item,name)
                self.parts[name+':'+item.get(ID)] = item
                dest.append(item)
            for tag in tags:
                for item in self.src.body.iter(W+tag):
                    item.set(ID,mapping[item.get(ID)])

    def referenced_lists(self,root):
        # Walk the style and numbering dependency graph before cloning.
        # A normal Word template contains many unused numbering galleries.
        if next(root.iter(W+'numPicBullet'),None) is not None:
            return None
        styles,default=self.dst.source_styles(self.src.parts[STYLES]) if STYLES in self.src.parts else ({},None)
        lookup={n.get(W+'numId'):n for n in root.iterchildren(W+'num')}
        abstracts={n.get(W+'abstractNumId'):n for n in root.iterchildren(W+'abstractNum')}
        if len(lookup)!=len(root.findall(W+'num')) or len(abstracts)!=len(root.findall(W+'abstractNum')):
            return None
        pending=list(self.parts.values())
        if default:
            pending.append(styles[default])
        seen=set()
        used={'num':set(),'abstractNum':set()}
        while pending:
            for ref in pending.pop().iter(*REFERENCE,W+'numId'):
                key=ref.get(VAL)
                if ref.tag!=W+'numId':
                    if key in styles and key not in seen:
                        seen.add(key)
                        pending.append(styles[key])
                    continue
                if key=='0' or key in used['num']:
                    continue
                if key not in lookup:
                    return None
                num=lookup[key]
                abstract=num.find(W+'abstractNumId')
                if abstract is None or abstract.get(VAL) not in abstracts:
                    return None
                aid=abstract.get(VAL)
                used['num'].add(key)
                pending.append(num)
                if aid not in used['abstractNum']:
                    used['abstractNum'].add(aid)
                    pending.append(abstracts[aid])
        return used

    def numbering(self):
        if NUM not in self.src.parts:
            return
        root = self.src.node(NUM)
        needed=self.referenced_lists(root)
        if needed is not None and not needed['num']:
            return
        dest = self.dst.ensure(NUM,'numbering','numbering')
        idmap = {}
        for tag, attr, mapping in [('numPicBullet','numPicBulletId',{}),('abstractNum','abstractNumId',idmap),('num','numId',self.nums)]:
            nodes = list(root.iterchildren(W+tag))
            if needed is not None and tag in needed:
                nodes=[n for n in nodes if n.get(W+attr) in needed[tag]]
            if not nodes:
                continue
            new = self.dst.allocate(dest,W+tag,W+attr,len(nodes))
            following = {W+'numIdMacAtCleanup'}
            if tag!='num':
                following.add(W+'num')
            if tag=='numPicBullet':
                following.add(W+'abstractNum')
            if tag not in self.dst.num_after:
                self.dst.num_after[tag] = next((k for k in dest if k.tag in following),None)
            anchor=self.dst.num_after[tag]
            for n in nodes:
                self.references(n,NUM)
                mapping[n.get(W+attr)] = str(new)
                n.set(W+attr,str(new))
                new += 1
                if tag=='num':
                    ref=n.find(W+'abstractNumId')
                    ref.set(VAL,idmap[ref.get(VAL)])
                if tag=='abstractNum':
                    token=n.find(W+'nsid')
                    if token is not None:
                        token.set(VAL,sha256((self.prefix+str(new)).encode()).hexdigest()[:8].upper())
                self.parts['num:'+tag+str(new)] = n
                if anchor is None:
                    dest.append(n)
                else:
                    anchor.addprevious(n)
            if tag=='num':
                before=self.dst.num_after.get('abstractNum')
                if before is None or before.tag!=W+'num':
                    self.dst.num_after['abstractNum']=nodes[0]
            if tag in ('abstractNum','num'):
                # Picture definitions must precede every abstract/num definition.
                self.dst.num_after.pop('numPicBullet',None)
            if tag=='numPicBullet':
                for bid in root.iter(W+'lvlPicBulletId'):
                    if bid.get(VAL) in mapping:
                        bid.set(VAL,mapping[bid.get(VAL)])

    def formatting(self):
        # Import only the referenced style closure. Conflicting names and IDs
        # must not silently turn e.g. a blue heading into a red one.
        roots=list(self.parts.values())
        if STYLES in self.src.parts:
            src,default = self.dst.source_styles(self.src.parts[STYLES])
            dest = self.dst.ensure(STYLES,'styles','styles')
            if self.dst.style_index is None:
                self.dst.style_index = ({s.get(W+'styleId'):s for s in dest.iterchildren(W+'style')},
                                        {n.get(VAL,'').casefold() for n in dest.iter(W+'name')})
            existing,names = self.dst.style_index
            needed={n.get(VAL) for root in roots for n in root.iter(*REFERENCE)}
            if default:
                needed.add(default)
            while needed:
                key=needed.pop()
                if key not in src or key in self.styles:
                    continue
                style=src[key]
                old=existing.get(key)
                if old is not None and key in self.dst.shared_styles:
                    self.styles[key]=key
                    continue
                if old is not None and ET.tostring(old,method='c14n')==ET.tostring(style,method='c14n') and not any(
                        n.tag in REFERENCE or n.tag==W+'numId' for n in style.iter()):
                    self.styles[key]=key
                    continue
                style=deepcopy(style)
                new=key if key not in existing else self.prefix+key
                while new in existing:
                    new='x'+new
                existing[new]=style
                self.styles[key]=new
                style.set(W+'styleId',new)
                style.attrib.pop(W+'default',None)
                name=style.find(W+'name')
                if name is not None:
                    value=name.get(VAL,'')
                    if value.casefold() in names:
                        value=(self.prefix+value)[:240]
                        while value.casefold() in names:
                            value='x'+value
                        name.set(VAL,value)
                    names.add(value.casefold())
                needed.update(n.get(VAL) for n in style.iter() if n.tag in REFERENCE)
                roots.append(style)
                dest.append(style)
            require(len(existing)<=4000,'FILE_LIMIT')
            if default and self.styles.get(default)!=default:
                for root in self.parts.values():
                    for para in root.iter(W+'p'):
                        prop=para.find(W+'pPr')
                        if prop is None:
                            prop=ET.Element(W+'pPr')
                            para.insert(0,prop)
                        if prop.find(W+'pStyle') is None:
                            prop.insert(0,ET.Element(W+'pStyle',{VAL:default}))
        for tree in roots:
            for n in tree.iter(*REFERENCE,W+'numId'):
                if n.tag in REFERENCE and n.get(VAL) in self.styles:
                    n.set(VAL,self.styles[n.get(VAL)])
                if n.tag == W+'numId' and n.get(VAL) in self.nums:
                    n.set(VAL,self.nums[n.get(VAL)])

    def boundaries(self, page_break):
        dst, src = self.dst, self.src
        # Without an explicit empty first header/footer Word inherits the
        # preceding document's story. Keep later internal links unchanged.
        first = next(src.body.iter(W+'sectPr'))
        if dst.stories is None:
            dst.stories = {}
        for kind, story in [('header','hdr'), ('footer','ftr')]:
            tag = W+kind+'Reference'
            if tag not in dst.stories:
                dst.stories[tag] = {n.get(W+'type') for n in dst.body.iter(tag)}
            previous = dst.stories[tag]
            current = {n.get(W+'type'):n for n in first.iterchildren(tag)}
            missing = previous - current.keys()
            previous.update(n.get(W+'type') for n in src.body.iter(tag))
            if missing:
                name = 'word/'+self.prefix+kind+'.xml'
                blank = ET.Element(W+story, nsmap={'w':W[1:-1]})
                ET.SubElement(blank,W+'p')
                dst.put(name,blank,TYPE+kind+'+xml')
                rid=dst.link(PART,name,REL+kind)
                for role in sorted(missing):
                    first.insert(0,ET.Element(tag,{W+'type':role,R+'id':rid}))
        require(dst.even==src.even)
        mode=first.find(W+'type')
        if mode is None:
            mode=ET.Element(W+'type')
            after=(W+'headerReference',W+'footerReference',W+'footnotePr',W+'endnotePr')
            first.insert(next((i for i,p in enumerate(first) if p.tag not in after),len(first)),mode)
        mode.set(VAL,'nextPage' if page_break else 'continuous')
        section=dst.body[-1]
        dst.body.remove(section)
        last=dst.body[-1] if next(iter(dst.body),None) is not None else None
        if last is None or last.tag!=W+'p' or last.find(W+'pPr/'+W+'sectPr') is not None:
            last=ET.SubElement(dst.body,W+'p')
        prop=last.find(W+'pPr')
        if prop is None:
            prop=ET.Element(W+'pPr')
            last.insert(0,prop)
        prop.insert(next((i for i,n in enumerate(prop) if n.tag==W+'pPrChange'),len(prop)),section)
        dst.body.extend(list(src.body))

    def merge(self, page_break):
        if self.src.even!=self.dst.even:
            self.dst.enable_even_pages(destination=True)
            self.src.enable_even_pages()
        # A bound content control depends on an implicit customXml
        # relationship, not an r:id in the body. Never silently rebind it.
        for key in sorted(self.src.bindings):
            part = self.copy(self.src.stores[key])
            if key in self.dst.stores:
                # Two reports from one template may use the same store ID
                # for different records. Re-key just this imported copy.
                fresh='{'+str(uuid4()).upper()+'}'
                prop=self.copied[self.src.store_props[key]]
                self.dst.node(prop).set(STORE,fresh)
                for tree in self.parts.values():
                    for node in tree.iter(W+'dataBinding'):
                        if node.get(W+'storeItemID','').casefold()==key:
                            node.set(W+'storeItemID',fresh)
                key=fresh.casefold()
            self.dst.link(PART,part,REL+'customXml')
            self.dst.stores[key] = part
        # Word may drop duplicate content-control IDs on reopen. Give each
        # imported control its own ID without altering the displayed text.
        if self.dst.control_ids is None:
            self.dst.control_ids={n.get(VAL) for n in self.dst.body.iterfind('.//'+W+'sdtPr/'+W+'id')}
        assigned=self.dst.control_ids
        for node in self.src.body.iterfind('.//'+W+'sdtPr/'+W+'id'):
            value=node.get(VAL)
            if value in assigned:
                value=len(assigned)+1
                while str(value) in assigned:
                    value+=1
                value=str(value)
                node.set(VAL,value)
            assigned.add(value)
        self.references(self.src.body,PART)
        self.notes()
        self.numbering()
        self.formatting()
        drawings = list(self.src.body.iter(DRAW))
        draw_id = self.dst.allocate(self.dst.body,DRAW,'id',len(drawings))
        for item in drawings:
            item.set('id',str(draw_id))
            draw_id+=1
        if self.dst.bookmarks is None:
            self.dst.bookmarks={n.get(W+'name','').casefold() for n in self.dst.body.iter(W+'bookmarkStart')}
        names=self.dst.bookmarks
        bookmarks=list(self.src.body.iter(W+'bookmarkStart'))
        idx=self.dst.allocate(self.dst.body,W+'bookmarkStart',ID,len(bookmarks))
        mapping={}
        for item in bookmarks:
            name=item.get(W+'name','')
            if name.casefold() in names:
                # Do not silently redirect a REF or PAGEREF to a different file.
                if any(name.casefold() in (t.text or '').casefold() for t in self.src.body.iter(W+'instrText')):
                    raise Rejected('FILE_COMPLEX')
                new=(self.prefix+str(idx)+'_'+name)[:40]
                require(new.casefold() not in names)
                item.set(W+'name',new)
                for link in self.src.body.iter(W+'hyperlink'):
                    if link.get(W+'anchor')==name:
                        link.set(W+'anchor',new)
                name=new
            names.add(name.casefold())
            mapping[item.get(ID)]=str(idx)
            item.set(ID,str(idx))
            idx+=1
        for end in self.src.body.iter(W+'bookmarkEnd'):
            end.set(ID,mapping[end.get(ID)])
        self.boundaries(page_break)


def visible(body):
    return [t for t in audit(body) if t[0]!=W+'sectPr']


def validate(package, evidence, sections):
    require(visible(package.body)==evidence and sum(1 for _ in package.body.iter(W+'sectPr'))==sections)
    for path in package.parts:
        if path.endswith('.rels'):
            owner=posixpath.join(posixpath.dirname(posixpath.dirname(path)),posixpath.basename(path)[:-5])
            links=package.node(path)
            ids={link.get('Id') for link in links}
            require(len(ids)==len(links))
            for link in links:
                if link.get('TargetMode')!='External':
                    require(target(owner,link) in package.parts)
            if owner in package.parts and owner.endswith('.xml'):
                for value in package.node(owner).xpath('descendant-or-self::*/@r:*',namespaces=NS):
                    require(value in ids)
    count=Counter(t[0] for t in evidence)
    report = dict(sections=sections, tables=count[W+'tbl'], drawings=count[W+'drawing']+count[W+'pict'],
                  hyperlinks=count[W+'hyperlink'], orderedBody=True, relationships=True)
    if count[W+'sdt']:
        report.update(controls=count[W+'sdt'], bindings=count[W+'dataBinding'])
    changes = sum(count[W+k] for k in ('ins','del','moveFrom','moveTo'))
    if changes:
        report['revisions'] = changes
    return report


def check_closed(path):
    require(not any((path.parent/('~$'+path.name[i:])).exists() for i in (0,1,2)), 'FILE_BUSY')


def read_source(path,expected=None):
    check_closed(path)
    require(path.is_file() and not path.is_symlink(),'FILE_INVALID')
    with path.open('rb') as f:
        size=os.fstat(f.fileno()).st_size
        require(expected is None or size==expected,'FILE_CHANGED')
        require(0<size<=MAX_BYTES,'FILE_LIMIT')
        data=f.read(size+1)
    require(len(data)==size,'FILE_CHANGED')
    return data


def digest_source(path, size):
    check_closed(path)
    require(path.is_file() and not path.is_symlink(),'FILE_INVALID')
    with path.open('rb') as f:
        require(os.fstat(f.fileno()).st_size==size,'FILE_CHANGED')
        return file_digest(f,'sha256').digest()


@contextmanager
def locked_inputs(plan):
    """Large packages are read in place. Pin their identities during copy."""
    with ExitStack() as stack:
        if plan.streaming and os.name=='nt':
            import win32file, pywintypes
            for path in plan.sources:
                try:
                    h=win32file.CreateFile(str(path),0x80000000,1,None,3,0x00200000,None)
                    stack.callback(h.Close)
                    require(not win32file.GetFileInformationByHandle(h)[0]&0x400,'FILE_INVALID')
                except pywintypes.error as exc:
                    raise Rejected('FILE_BUSY') from exc
        yield


def ordered_reads(pool, paths, fn):
    """A sliding window, never an unbounded executor.map over whole files."""
    queue = deque()
    for path in paths:
        queue.append(pool.submit(fn,path))
        if len(queue)==4:
            yield queue.popleft().result()
    while queue:
        yield queue.popleft().result()


@lru_cache(maxsize=1)
def _guard():
    if os.name!='nt' or os.environ.get('PAGEPILOT_DISABLE_RUST')=='1':
        return None
    import ctypes
    import native_accel
    binary=native_accel.find_binary()
    if not binary:
        return None
    try:
        dll=ctypes.CDLL(str(Path(binary).with_name('pagepilot_snapshot.dll')),winmode=0x900)
        guard=dll.pp_merge_hold_v1
        guard.restype=ctypes.c_ssize_t
        guard.argtypes=(ctypes.c_wchar_p,ctypes.c_size_t,ctypes.c_void_p,ctypes.c_size_t)
        return guard
    except (AttributeError,OSError):
        return None


@contextmanager
def verify_sources(plan):
    """Close every acquired handle on any failure, including a late publish race."""
    hold = _guard()
    handles = []
    def verify(entry):
        path,size,digest=entry
        if plan.streaming:
            require(digest_source(path,size)==digest,'FILE_CHANGED')
            return
        if not hold:
            require(sha256(read_source(path,size)).digest()==digest,'FILE_CHANGED')
            return
        import ctypes
        check_closed(path)
        name=str(path)
        data=bytearray(size)
        handle=hold(name,len(name.encode('utf-16-le'))//2,(ctypes.c_ubyte*size).from_buffer(data),size)
        require(handle!=-2,'FILE_CHANGED')
        require(handle>0,'FILE_BUSY')
        handles.append(handle)
        require(sha256(data).digest()==digest,'FILE_CHANGED')
    try:
        with ThreadPoolExecutor(max_workers=4) as pool:
            for _ in ordered_reads(pool,zip(plan.sources,plan.sizes,plan.digests,strict=True),verify):
                pass
        yield
    finally:
        if handles:
            import _winapi
            for h in handles:
                _winapi.CloseHandle(h)


def filename(value):
    path=Path(value)
    if not path.suffix:
        path=path.with_suffix('.docx')
    require(path.suffix.lower()=='.docx' and not path.is_symlink() and ':' not in path.name,'FILE_INVALID')
    return path.resolve()


def merge_source(value, base):
    # The renderer passes the revision from this chat's workspace listing.
    # Resolve it on the local worker, before showing the actual paths for approval.
    value = os.fspath(value)
    require(isinstance(value,str),'FILE_INVALID')
    if value.startswith('ppref:'):
        from workspace_files import validated
        _,workspace,expected,identifier = value.split(':',3)
        require(re.fullmatch('[0-9a-f]{24}',expected) and not identifier.startswith('member:'),'FILE_INVALID')
        path,stamp = validated(workspace,identifier)
        require(stamp == expected,'FILE_CHANGED')
        return filename(path)
    path = Path(value)
    if not path.is_absolute() and base:
        require(not path.anchor and '..' not in path.parts,'FILE_INVALID')
        path = base/path
    return filename(path)


@dataclass
class Merge:
    output: Path
    sources: list
    digests: list
    page_break: bool
    sizes: list
    timings: dict
    streaming: bool
    references: tuple = ()

    def check_references(self):
        # Approval may outlive a workspace grant, even if the file still exists.
        try:
            for ref,path in self.references:
                require(merge_source(ref,None)==path,'FILE_CHANGED')
        except (OSError,ValueError,KeyError,TypeError) as exc:
            raise Rejected('FILE_CHANGED') from exc

    def commit(self):
        try:
            self.check_references()
            with locked_inputs(self):
                return self._commit()
        except OSError as exc:
            raise Rejected('FILE_BUSY') from exc

    def _commit(self):
        dest=None
        tmp=None
        evidence=[]
        skipped=Counter()
        sections=0
        try:
            started=perf_counter()
            parsed=imported=0
            with ThreadPoolExecutor(max_workers=4) as pool:
                def load(entry):
                    path,size,digest=entry
                    if self.streaming:
                        require(digest_source(path,size)==digest,'FILE_CHANGED')
                        return path
                    data=read_source(path,size)
                    require(sha256(data).digest()==digest,'FILE_CHANGED')
                    return data
                for i,data in enumerate(ordered_reads(pool,zip(self.sources,self.sizes,self.digests,strict=True),load),1):
                    tick=perf_counter()
                    with ExitStack() as stack:
                        source_zip=None if dest is None else stack.enter_context(archive(data if isinstance(data,Path) else BytesIO(data)))
                        src=Package(data,source_zip)
                        skipped.update(src.skipped)
                        evidence.extend(visible(src.body))
                        sections+=sum(1 for _ in src.body.iter(W+'sectPr'))
                        parsed+=perf_counter()-tick
                        tick=perf_counter()
                        if dest is None:
                            dest=src
                        else:
                            Importer(dest,src,i).merge(self.page_break)
                    imported+=perf_counter()-tick
            writing=perf_counter()
            with tempfile.NamedTemporaryFile(dir=self.output.parent,prefix='.pagepilot-',suffix='.tmp',delete=False) as fp:
                tmp=Path(fp.name)
                dest.save(fp)
                fp.flush()
                os.fsync(fp.fileno())
            require(tmp.stat().st_size<=MAX_BATCH,'FILE_LIMIT')
            images={k:v.digest for k,v in dest.parts.items() if isinstance(v,Media)}
            del dest,src,data
            validating=perf_counter()
            reopened=Package(tmp if self.streaming else tmp.read_bytes())
            require(images=={k:v.digest for k,v in reopened.parts.items() if isinstance(v,Media)})
            audit_result=validate(reopened,evidence,sections)
            result=dict(operation='merge_documents',status='completed',success=True,saved=True,verified=True,
                        count=len(self.sources),name=self.output.name,filename=str(self.output),audit=audit_result)
            if skipped:
                result.update(omittedExternalSettings=dict(skipped),
                              warning='未连接外部模板或邮件合并数据源，已保留正文。请向用户说明这些连接已移除。')
            verifying=perf_counter()
            with verify_sources(self):
                self.check_references()
                check_closed(self.output)
                # Neither a race nor a retry may overwrite someone else's file.
                if os.name=='nt':
                    os.rename(tmp,self.output)
                    tmp=None
                else:
                    os.link(tmp,self.output)
            self.timings.update(parse=round(parsed*1000,2),remap=round(imported*1000,2),
                read_wait=round((writing-started-parsed-imported)*1000,2),
                serialize=round((validating-writing)*1000,2),audit=round((verifying-validating)*1000,2),
                publish=round((perf_counter()-verifying)*1000,2),rust_guard=not self.streaming and bool(_guard()),
                stream_media=self.streaming)
            return result
        except FileExistsError as exc:
            raise Rejected('FILE_EXISTS') from exc
        except OSError as exc:
            raise Rejected('FILE_BUSY') from exc
        except (ET.XMLSyntaxError,zipfile.BadZipFile,ValueError,KeyError,TypeError,AttributeError,
                IndexError,RecursionError,StopIteration) as exc:
            raise Rejected('FILE_INVALID') from exc
        finally:
            if tmp is not None:
                try:
                    tmp.unlink(missing_ok=True)
                except OSError:
                    pass


def prepare(args, document=None):
    try:
        started=perf_counter()
        current = Path(document['path']) if document and document.get('path') else None
        base = current.parent if current and current.is_absolute() and current.parent.is_dir() else None
        inputs = tuple(args['source_filenames'])
        files=[merge_source(p,base) for p in inputs]
        refs = tuple((ref,path) for ref,path in zip(inputs,files) if isinstance(ref,str) and ref.startswith('ppref:'))
        require(2<=len(files)<=500,'FILE_LIMIT')
        output = Path(args['target_filename'])
        if not output.is_absolute():
            require(not output.anchor and '..' not in output.parts and output.name,'FILE_INVALID')
            output = (base or files[0].parent)/output
        out=filename(output)
        require(out not in files and not out.exists(),'FILE_EXISTS')
        require(out.parent.is_dir() and len(set(files))==len(files),'FILE_INVALID')
        if document and document.get('path'):
            active=Path(document['path']).resolve()
            require(active not in files and active!=out,'FILE_BUSY')
        check_closed(out)
        total=expanded=control=0
        digests,sizes=[],[]
        def inspect(path):
            size=path.stat().st_size
            require(0<size<=MAX_BATCH,'FILE_LIMIT')
            if size>MEMORY_INPUT:
                digest=digest_source(path,size)
                source=path
            else:
                data=read_source(path,size)
                size,digest,source=len(data),sha256(data).digest(),BytesIO(data)
            with archive(source) as z:
                require(PART in z.namelist() and TYPES in z.namelist(),'FILE_INVALID')
                return (size,sum(info.file_size for info in z.infolist()),digest,
                        sum(i.file_size for i in z.infolist() if not media(i.filename)))
        with ThreadPoolExecutor(max_workers=4) as pool:
            for size,unpacked,digest,nonmedia in ordered_reads(pool,files,inspect):
                total+=size
                expanded+=unpacked
                control+=nonmedia
                require(total<=MAX_BATCH and expanded<=MAX_BATCH and control<=MAX_CONTENT,'FILE_LIMIT')
                digests.append(digest)
                sizes.append(size)
        args.update(target_filename=str(out),source_filenames=[str(p) for p in files])
        return Merge(out,files,digests,args.get('add_page_breaks',True),sizes,
                     dict(prepare=round((perf_counter()-started)*1000,2)),
                     max(sizes)>MEMORY_INPUT or total>MAX_BYTES or expanded>MAX_CONTENT,refs)
    except (OSError,zipfile.BadZipFile,ValueError,TypeError,KeyError) as exc:
        raise Rejected('FILE_INVALID') from exc

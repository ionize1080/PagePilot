"""Verified merge of closed DOCX packages. Never open Word or fetch linked content."""
from collections import Counter
from copy import deepcopy
from dataclasses import dataclass
from hashlib import sha256
from io import BytesIO
import os
from pathlib import Path
import posixpath
import tempfile
from urllib.parse import unquote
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


class Package:
    def __init__(self, data):
        self.nodes = {}
        with checked_zip(BytesIO(data)) as z:
            self.parts = {i.filename: z.read(i) for i in z.infolist() if not i.is_dir()}
            require(len(self.parts) == sum(not i.is_dir() for i in z.infolist()), 'FILE_INVALID')
        self.types = self.node(TYPES)
        self.overrides = {i.get('PartName').lstrip('/'): i.get('ContentType') for i in self.types.iter(CT+'Override')}
        self.defaults = {i.get('Extension').lower(): i.get('ContentType') for i in self.types.iter(CT+'Default')}
        require(self.overrides.get(PART) == TYPE+'document.main+xml', 'FILE_INVALID')
        for name in self.parts:
            require(not name.startswith('/') and name == posixpath.normpath(name) and
                    not name.startswith('..') and '\\' not in name and ':' not in name, 'FILE_INVALID')
            require(not name.lower().startswith(('_xmlsignatures/', 'word/activex/', 'word/vbaproject')))
            if name.endswith('.rels'):
                for link in self.node(name):
                    if link.get('TargetMode') == 'External':
                        require(link.get('Type') == REL+'hyperlink')
        settings = self.node('word/settings.xml') if 'word/settings.xml' in self.parts else ()
        require(not any(n.tag == W+'documentProtection' and n.get(W+'enforcement') in ('1','true','on') for n in settings), 'FILE_TRACKED')
        self.even = any(n.tag == W+'evenAndOddHeaders' and n.get(VAL) not in ('0','false','off') for n in settings)
        self.body = self.node(PART).find(W+'body')
        require(self.body is not None and len(self.body) and self.body[-1].tag == W+'sectPr')
        require(not any(e.tag in (W+'altChunk', W+'dataBinding', W+'subDoc') for e in self.body.iter()))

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
        rid = 'rIdPP'+str(len(rels)+1)
        while any(i.get('Id') == rid for i in rels):
            rid += 'x'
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
        with zipfile.ZipFile(fp, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=3) as z:
            for name, data in self.parts.items():
                if name in self.nodes:
                    data = ET.tostring(self.nodes[name], encoding='UTF-8', xml_declaration=True, standalone=True)
                z.writestr(name, data)


def audit(body):
    # Order, exact run text, tables (including merges), graphics and fields.
    for n in body.iter():
        if n.tag in (W+'t', W+'delText', W+'instrText', W+'tab', W+'br', W+'drawing', W+'pict',
                     W+'tbl', W+'tr', W+'tc', W+'gridSpan', W+'vMerge', W+'hyperlink', W+'sectPr',
                     W+'footnoteReference', W+'endnoteReference', W+'commentReference',
                     '{http://schemas.openxmlformats.org/officeDocument/2006/math}oMath'):
            yield (n.tag, n.text or '', n.get(VAL))


def next_id(root, tag, attr):
    return max((int(n.get(attr)) for n in root.iter(tag)), default=0)+1


class Importer:
    def __init__(self, dest, src, number):
        self.dst, self.src = dest, src
        self.prefix = 'PP'+str(number)+'_'
        self.copied, self.links = {}, {}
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
        self.copied[part] = name
        kind = self.src.overrides.get(part) or self.src.defaults.get(base.split('.')[-1].lower())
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
        for n in root.iter():
            for key, value in list(n.attrib.items()):
                if not key.startswith(R) and key != '{urn:schemas-microsoft-com:office:office}relid':
                    continue
                if (part,value) not in self.links:
                    rels = self.src.node(relfile(part))
                    old = next((r for r in rels if r.get('Id')==value), None)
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
            start = next_id(dest,W+singular,ID)
            mapping = {}
            for item in list(self.src.node(name)):
                special = item.get(W+'type')
                if special and special!='normal':
                    if any(n.get(W+'type')==special for n in dest):
                        continue
                else:
                    mapping[item.get(ID)] = str(start)
                    item.set(ID,str(start))
                    start += 1
                self.references(item,name)
                self.parts[name+':'+item.get(ID)] = item
                dest.append(item)
            for tag in tags:
                for item in self.src.body.iter(W+tag):
                    item.set(ID,mapping[item.get(ID)])

    def numbering(self):
        if NUM not in self.src.parts:
            return
        root = self.src.node(NUM)
        dest = self.dst.ensure(NUM,'numbering','numbering')
        idmap = {}
        for tag, attr, mapping in [('numPicBullet','numPicBulletId',{}),('abstractNum','abstractNumId',idmap),('num','numId',self.nums)]:
            new = next_id(dest,W+tag,W+attr)
            following = {W+'numIdMacAtCleanup'}
            if tag!='num':
                following.add(W+'num')
            if tag=='numPicBullet':
                following.add(W+'abstractNum')
            at = next((i for i,k in enumerate(dest) if k.tag in following), len(dest))
            for n in list(root.iterchildren(W+tag)):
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
                dest.insert(at,n)
                at+=1
            if tag=='numPicBullet':
                for bid in root.iter(W+'lvlPicBulletId'):
                    if bid.get(VAL) in mapping:
                        bid.set(VAL,mapping[bid.get(VAL)])

    def formatting(self):
        # Import only the referenced style closure. Conflicting names and IDs
        # must not silently turn e.g. a blue heading into a red one.
        roots=list(self.parts.values())
        if STYLES in self.src.parts:
            src = {s.get(W+'styleId'):s for s in self.src.node(STYLES).iterchildren(W+'style')}
            dest = self.dst.ensure(STYLES,'styles','styles')
            existing={s.get(W+'styleId'):s for s in dest.iterchildren(W+'style')}
            names={n.get(VAL,'').casefold() for n in dest.iter(W+'name')}
            default=next((k for k,s in src.items() if s.get(W+'default') in ('1','true','on') and s.get(W+'type')=='paragraph'),None)
            needed={n.get(VAL) for root in roots for n in root.iter() if n.tag in REFERENCE}
            if default:
                needed.add(default)
            while needed:
                key=needed.pop()
                if key not in src or key in self.styles:
                    continue
                style=src[key]
                old=existing.get(key)
                if old is not None and ET.tostring(old,method='c14n')==ET.tostring(style,method='c14n') and not any(
                        n.tag in REFERENCE or n.tag==W+'numId' for n in style.iter()):
                    self.styles[key]=key
                    continue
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
            for n in tree.iter():
                if n.tag in REFERENCE and n.get(VAL) in self.styles:
                    n.set(VAL,self.styles[n.get(VAL)])
                if n.tag == W+'numId' and n.get(VAL) in self.nums:
                    n.set(VAL,self.nums[n.get(VAL)])

    def boundaries(self, page_break):
        dst, src = self.dst, self.src
        # Without an explicit empty first header/footer Word inherits the
        # preceding document's story. Keep later internal links unchanged.
        first = next(src.body.iter(W+'sectPr'))
        for kind, story in [('header','hdr'), ('footer','ftr')]:
            tag = W+kind+'Reference'
            previous = {n.get(W+'type') for n in dst.body.iter(tag)}
            current = {n.get(W+'type'):n for n in first.iterchildren(tag)}
            missing = previous - current.keys()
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
        last=dst.body[-1] if len(dst.body) else None
        if last is None or last.tag!=W+'p' or last.find(W+'pPr/'+W+'sectPr') is not None:
            last=ET.SubElement(dst.body,W+'p')
        prop=last.find(W+'pPr')
        if prop is None:
            prop=ET.Element(W+'pPr')
            last.insert(0,prop)
        prop.insert(next((i for i,n in enumerate(prop) if n.tag==W+'pPrChange'),len(prop)),section)
        dst.body.extend(list(src.body))

    def merge(self, page_break):
        self.references(self.src.body,PART)
        self.notes()
        self.numbering()
        self.formatting()
        draw_id = next_id(self.dst.body,DRAW,'id')
        for item in self.src.body.iter(DRAW):
            item.set('id',str(draw_id))
            draw_id+=1
        names={n.get(W+'name','').casefold() for n in self.dst.body.iter(W+'bookmarkStart')}
        idx=next_id(self.dst.body,W+'bookmarkStart',ID)
        mapping={}
        for item in self.src.body.iter(W+'bookmarkStart'):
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
                for n in package.node(owner).iter():
                    require(all(v in ids for k,v in n.attrib.items() if k.startswith(R)))
    count=Counter(t[0] for t in evidence)
    return dict(sections=sections, tables=count[W+'tbl'], drawings=count[W+'drawing']+count[W+'pict'],
                hyperlinks=count[W+'hyperlink'], orderedBody=True, relationships=True)


def check_closed(path):
    require(not any((path.parent/('~$'+path.name[i:])).exists() for i in (0,1,2)), 'FILE_BUSY')


def read_source(path):
    check_closed(path)
    require(path.is_file() and not path.is_symlink() and path.stat().st_size<=MAX_BYTES,'FILE_INVALID')
    with path.open('rb') as f:
        data=f.read(MAX_BYTES+1)
    require(len(data)<=MAX_BYTES,'FILE_LIMIT')
    return data


def filename(value):
    path=Path(value)
    if not path.suffix:
        path=path.with_suffix('.docx')
    require(path.suffix.lower()=='.docx' and not path.is_symlink() and ':' not in path.name,'FILE_INVALID')
    return path.resolve()


@dataclass
class Merge:
    output: Path
    sources: list
    digests: list
    page_break: bool

    def commit(self):
        dest=None
        tmp=None
        evidence=[]
        sections=0
        try:
            for i,(path,digest) in enumerate(zip(self.sources,self.digests),1):
                data=read_source(path)
                require(sha256(data).digest()==digest,'FILE_CHANGED')
                src=Package(data)
                evidence.extend(visible(src.body))
                sections+=sum(1 for _ in src.body.iter(W+'sectPr'))
                if dest is None:
                    dest=src
                else:
                    Importer(dest,src,i).merge(self.page_break)
            with tempfile.NamedTemporaryFile(dir=self.output.parent,prefix='.pagepilot-',suffix='.tmp',delete=False) as fp:
                tmp=Path(fp.name)
                dest.save(fp)
                fp.flush()
                os.fsync(fp.fileno())
            require(tmp.stat().st_size<=MAX_BYTES,'FILE_LIMIT')
            del dest,src,data
            audit_result=validate(Package(tmp.read_bytes()),evidence,sections)
            result=dict(operation='merge_documents',status='completed',success=True,saved=True,verified=True,
                        count=len(self.sources),name=self.output.name,filename=str(self.output),audit=audit_result)
            for path,digest in zip(self.sources,self.digests):
                require(sha256(read_source(path)).digest()==digest,'FILE_CHANGED')
            check_closed(self.output)
            # Neither a race nor a retry may overwrite someone else's file.
            if os.name=='nt':
                os.rename(tmp,self.output)
                tmp=None
            else:
                os.link(tmp,self.output)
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
        out=filename(args['target_filename'])
        files=[filename(p) for p in args['source_filenames']]
        require(2<=len(files)<=500,'FILE_LIMIT')
        require(out not in files and not out.exists(),'FILE_EXISTS')
        require(out.parent.is_dir() and len(set(files))==len(files),'FILE_INVALID')
        if document and document.get('path'):
            active=Path(document['path']).resolve()
            require(active not in files and active!=out,'FILE_BUSY')
        check_closed(out)
        total=expanded=0
        digests=[]
        for path in files:
            data=read_source(path)
            total+=len(data)
            with checked_zip(BytesIO(data)) as z:
                require(PART in z.namelist() and TYPES in z.namelist(),'FILE_INVALID')
                expanded+=sum(info.file_size for info in z.infolist())
            require(total<=MAX_BYTES and expanded<=256*1024*1024,'FILE_LIMIT')
            digests.append(sha256(data).digest())
        args.update(target_filename=str(out),source_filenames=[str(p) for p in files])
        return Merge(out,files,digests,args.get('add_page_breaks',True))
    except (OSError,zipfile.BadZipFile,ValueError,TypeError,KeyError) as exc:
        raise Rejected('FILE_INVALID') from exc

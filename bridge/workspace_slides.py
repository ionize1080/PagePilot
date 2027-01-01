"""Large presentation text extraction. Resolve only local XML parts, in slide order."""
import posixpath
from urllib.parse import unquote

RID='{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id'


def slide_units(package, parse):
    def load(name):
        info=package.getinfo(name)
        if (not name.startswith('ppt/') or name.startswith('ppt/media/') or
                not name.endswith(('.xml','.rels')) or info.file_size>16*1024*1024):
            raise ValueError('演示文稿单个 XML 部件过大或路径异常。')
        return parse(package.read(info))

    def links(part):
        folder,leaf=posixpath.split(part)
        key=folder+'/_rels/'+leaf+'.rels'
        if key not in package.NameToInfo:
            return {}
        refs={}
        for r in load(key):
            if r.get('TargetMode')=='External':
                continue
            dest=posixpath.normpath(posixpath.join(folder,unquote(r.get('Target','')))).lstrip('/')
            refs[r.get('Id')]=(r.get('Type','').rsplit('/',1)[-1],dest)
        return refs

    def text_nodes(tree):
        for para in tree.iter('{*}p'):
            text=''.join(t.text or '' for t in para.iter('{*}t'))
            if text:
                yield text

    part='ppt/presentation.xml'
    root=load(part)
    order=root.find('{*}sldIdLst')
    if order is None:
        raise ValueError('未找到幻灯片顺序。')
    slides=links(part)
    for i,entry in enumerate(order,1):
        kind,slide=slides.get(entry.get(RID),('',None))
        if kind!='slide':
            raise ValueError('幻灯片关系无效。')
        tree=load(slide)
        refs=links(slide)
        content=list(text_nodes(tree))
        for chart in tree.iter('{*}chart'):
            kind,path=refs.get(chart.get(RID),('',None))
            if kind=='chart':
                data=load(path)
                content.extend(text_nodes(data))
                for series in data.iter('{*}ser'):
                    content.append('Chart series '+' '.join(v.text or '' for v in series.iter('{*}v')))
        for kind,path in refs.values():
            if kind=='notesSlide':
                content.append('Speaker notes: '+'\n'.join(text_nodes(load(path))))
        yield f'slide {i}', '\n'.join(content) or '[No text; embedded pictures were not decoded.]'

"""Portable-runtime integration checks, no network or user documents.
Run with the embedded Python and supply an assembled portable root as argv[1].
"""
import io, json, os, re, secrets, shutil, subprocess, sys, tempfile, time, uuid, zipfile
from pathlib import Path
from unittest.mock import patch
from PIL import Image, ImageDraw, ImageFont
from docx import Document
import pypdfium2 as pdfium

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(Path(sys.argv[1]).resolve()/'bridge'))
sys.path.insert(1,str(ROOT/'tests'))
import workspace_files as files
import workspace_ocr as ocr
import pdf_access
from workspace_regression import pdf


def scan(i):
    image=Image.new('RGB',(980,1290),'white')
    draw=ImageDraw.Draw(image)
    f=ImageFont.truetype('C:/Windows/Fonts/msyh.ttc',42)
    for k,line in enumerate(['银行业务确认单','Invoice 2026','编号 '+str(67000+i),'本期收入 12,345.60 元','核对日期 2026-01-28']):
        draw.text((75,90+128*k),line,font=f,fill='black')
    return image


def cold_start():
    import win32api, win32process
    runtime={'msvcp140.dll','msvcp140_1.dll','vcruntime140.dll','vcruntime140_1.dll','onnxruntime.dll'}
    for i in range(8):
        ocr._stop()
        try:
            row=ocr.recognize([scan(i)])[0]
            assert str(67000+i) in row['text'],row.get('error')
            handle=win32api.OpenProcess(0x410,False,ocr._WORKER.pid)
            try:
                loaded=[Path(win32process.GetModuleFileNameEx(handle,h)) for h in win32process.EnumProcessModules(handle)]
                assert {p.name.lower() for p in loaded if p.parent==ocr.ROOT and p.name.lower() in runtime}==runtime,loaded
            finally:
                handle.Close()
        finally:
            ocr._stop()
    print('PASS 8 independent OCR starts with app-local ONNX Runtime and all four VC libraries')


def fixtures(folder):
    scans=[scan(k) for k in range(12)]
    scans[0].save(folder/'scan.png')
    scans[1].save(folder/'scans.tiff',save_all=True,append_images=scans[2:4])
    scans[0].save(folder/'scans.pdf',save_all=True,append_images=scans[1:],resolution=144,quality=95)
    pdf(folder/'native.pdf',text='ALPHA 4362')
    with pdfium.PdfDocument(folder/'native.pdf') as original,pdfium.PdfDocument(folder/'scans.pdf') as pics,pdfium.PdfDocument.new() as doc:
        for i in range(600):
            doc.import_pages(pics,[i//50]) if i%50==49 else doc.import_pages(original,[0])
        doc.save(folder/'mixed.pdf')
    image=str(folder/'scan.png')
    doc=Document()
    doc.add_paragraph('Native Word text')
    doc.add_picture(image)
    doc.save(folder/'letter.docx')
    import xlsxwriter
    with xlsxwriter.Workbook(str(folder/'book.xlsx')) as workbook:
        sheet=workbook.add_worksheet()
        sheet.write('A1','Original spreadsheet')
        sheet.insert_image('B2',image)
    from pptx import Presentation
    slides=Presentation()
    slides.slides.add_slide(slides.slide_layouts[6]).shapes.add_picture(image,0,0)
    slides.save(folder/'slides.pptx')
    # Container aliases cover standard image parts, not arbitrary proprietary files.
    for a,b in [('letter.docx','letter.wps'),('book.xlsx','book.et'),('slides.pptx','slides.ppsx')]:
        shutil.copyfile(folder/a,folder/b)
    for ext in ('odt','ods','odp'):
        with zipfile.ZipFile(folder/('od.'+ext),'w') as z:
            z.write(image,'Pictures/scan.png')
            z.writestr('content.xml','<document/>')
    if '--soak' in sys.argv:
        with pdfium.PdfDocument.new() as book:
            for i in range(240):
                buf=io.BytesIO()
                scan(i).save(buf,format='PDF',resolution=144,quality=94)
                with pdfium.PdfDocument(buf.getvalue()) as part:
                    book.import_pages(part,[0])
            book.save(folder/'many.pdf')
    if shutil.which('qpdf'):
        args=['--encrypt',PASSWORD,secrets.token_hex(16),'256','--',
              str(folder/'scans.pdf'),str(folder/'protected.pdf')]
        subprocess.run(['qpdf','@-'],input=('\n'.join(args)+'\n').encode(),check=True)


def encrypted():
    name='protected.pdf'
    if not (src/name).exists():
        print('SKIP password fixture needs qpdf')
        return
    stamp=files.revision(src/name)
    def manage(answer):
        with patch.object(pdf_access,'prompt',return_value=answer):
            return pdf_access.manage(files.validated,wid,fid(name),stamp)['status']
    def locked():
        for operation in (files.read_file,files.outline_file,files.view_file,files.search_file):
            try:
                operation(wid,fid(name),**({'query':'abc'} if operation==files.search_file else {}))
            except ValueError as e:
                assert 'PDF_LOCKED' in str(e) and PASSWORD not in str(e), str(e)
            else:
                raise AssertionError('protected file exposed')
    try:
        locked()
        assert manage(None)=='cancelled'
        try:
            manage('wrong')
        except ValueError as e:
            assert '密码不正确' in str(e)
        else:
            raise AssertionError('accepted invalid password')
        assert manage(PASSWORD)=='unlocked'
        assert files.search_file(wid,fid(name),query='abc')['engine']=='python'
        assert files.outline_file(wid,fid(name))['page_count']==12
        assert files.view_file(wid,fid(name),page=3,region=[0,0,800,600])['data']
        assert '67000' in read(name,count=1)['units'][0]['text']
        assert not pdf_access._read(pdf_access._target(uuid.uuid4().hex,src/name,stamp))
        assert not pdf_access._read(pdf_access._target(wid,src/name,'different'))
        assert manage(None)=='locked'
        locked()
        assert all(PASSWORD.encode() not in f.read_bytes() for f in home.rglob('*') if f.is_file())
        print('PASS protected PDF, cancel/wrong password, read, view, grant isolation, relock, no password in workspace')
    finally:
        pdf_access._forget(pdf_access._target(wid,src/name,stamp))


def layout():
    # A page with a recurring numeric grid and one missing middle value.
    rows=[[(1100,'A'),(3200,'17'),(5500,'6'),(7600,'12.5')] for _ in range(8)]
    rows.append([(1100,'B'),(3200,'77'),(7600,'27.13')])
    boxes=[([x-300,0,x,200],980,t) for line in rows for x,t in line]
    text='\n'.join('\t'.join(t for x,t in line) for line in rows)
    result=ocr.aligned_text(dict(boxes=boxes,text=text))
    assert result.endswith('B\t77\t\t27.13')
    assert ocr.aligned_text(dict(boxes=boxes[:-1],text=text))==text
    assert ocr.aligned_text(dict(boxes=boxes[:12],text=text))==text
    edge=dict(score=.99,low=1,lines=100,rejected=0,region=[50,15,90,55])
    def review(glyph):
        return ocr._review(dict(edge,boxes=[([520,200,800,475],710,glyph)]))
    assert not review('o') and review('0') and review('ID') and review('表')
    edge['region']=[50,120,90,160]
    assert review('o')
    frames=[Image.new('RGB',(1600,2000),'white') for _ in range(3)]
    frames[1].putpixel((9,10),(100,100,100))
    ImageDraw.Draw(frames[2]).rectangle((100,120,200,205),fill='black')
    queue=[['page',None,('sample',i),im] for i,im in enumerate(frames)]
    with patch.object(ocr,'recognize',return_value=[{'text':''} for im in frames]):
        units=list(ocr._flush(queue))
    assert units[0][2]['blank'] and units[1][2]['blank'] and units[2][2]['ocr_failed']
    print('PASS sparse numeric grid, blank, scanner dust and unreadable pages')


def check():
    layout()
    assert ocr.available()
    start=time.perf_counter()
    outline=files.outline_file(wid,fid('mixed.pdf'),start=597)
    assert outline['page_count']==600 and [p['scan'] for p in outline['entries']]==[False]*3+[True]
    print('600 pages, jump to 597, ms',round((time.perf_counter()-start)*1000),flush=True)
    begin=time.perf_counter()
    for name,n in [('scans.pdf',12),('mixed.pdf',600)]:
        cursor=dict(start=1)
        units=[]
        while cursor:
            result=read(name,count=50,max_chars=16000,**cursor)
            assert result['units']
            units.extend(result['units'])
            cursor=result['next']
        assert len(units)==n and [u['unit'] for u in units]==list(range(1,n+1))
        for i,u in enumerate(units):
            if n==12 or i%50==49:
                assert str(67000+(i if n==12 else i//50)) in u['text'] and 'ocr' in u, u
            else:
                assert u['text']=='ALPHA 4362' and 'ocr' not in u
        print('PASS',n,'pages, 12 scans, seconds',round(time.perf_counter()-begin,3),flush=True)
        begin=time.perf_counter()
    with patch.object(ocr,'recognize',side_effect=AssertionError('cache miss')):
        assert '67011' in read('mixed.pdf',start=600)['units'][0]['text']
    assert read('scans.pdf',ocr='off')['units'][0]['visual']
    assert '67000' in read('scan.png')['units'][0]['text']
    image=src/'scan.png'
    old=image.stat()
    original=image.read_bytes()
    # The last byte changes while the PNG's image payload stays decodable.
    image.write_bytes(original[:-1]+bytes([original[-1]^1]))
    os.utime(image,ns=(old.st_atime_ns,old.st_mtime_ns))
    with patch.object(ocr,'recognize',wraps=ocr.recognize) as rerun:
        assert '67000' in read('scan.png')['units'][0]['text'] and rerun.called
    image.write_bytes(original)
    print('PASS same-size same-mtime OCR invalidation')
    assert len(read('scans.tiff')['units'])==3
    for f in ['letter.docx','book.xlsx','slides.pptx','letter.wps','book.et','slides.ppsx','od.odt','od.ods','od.odp']:
        img=read(f,ocr='images')
        assert '67000' in img['units'][0]['text'],f
        assert files.view_file(wid,fid(f),asset=1,region=[0,0,700,600])['data']
    assert read('letter.docx')['image_count']==read('book.xlsx')['image_count']==1
    print('PASS cache, layer only, PNG, 3 TIFF frames, 9 embedded-image packages and cropped view')
    encrypted()


async def soak():
    import workspace_server as server
    from workspace_artifacts import artifact, read_docx
    from statistics import median
    source=fid('many.pdf')
    version=files.revision(src/'many.pdf')
    job=str(uuid.uuid4())
    timings=[]
    actual=[]
    start=time.perf_counter()
    cursor=dict(start=1)
    review=0
    try:
        while cursor:
            t=time.perf_counter()
            d=await server.worker('read',dict(workspace_id=wid,file_id=source,expected_revision=version,
                                               count=50,max_chars=16000,**cursor))
            timings.append(time.perf_counter()-t)
            assert d['units'] and all(u['complete'] and u['ocr']=='PP-OCRv6' for u in d['units'])
            review+=sum(bool(u['review']) for u in d['units'])
            actual.extend(d['units'])
            cursor=d['next']
            artifact(wid,'append',key=job,index=len(timings)-1,text='\n'.join(u['text'] for u in d['units']),
                     cursor=cursor,label='scans')
            if len(timings)%10==0:
                print('scans',len(actual),'elapsed',round(time.perf_counter()-start,2),flush=True)
    finally:
        await server.close_pool()
    result=artifact(wid,'publish',parts=[dict(kind='job',id=job,count=len(timings),verbatim=True)],
                    title='OCR sample',sources=[dict(id=source,revision=version)])
    output,_=files.validated(wid,result['file_id'])
    assert '\n'.join(r[1] for r in read_docx(output)[1:])=='\n'.join(v['text'] for v in actual)
    assert [u['unit'] for u in actual]==list(range(1,241))
    correct=sum(str(67000+i) in u['text'] for i,u in enumerate(actual))
    print('240 scans, pages in order, IDs correct',correct,'review flags',review,'batches',len(timings),
          'median s',round(median(timings),3),'total s',round(time.perf_counter()-start,2),flush=True)
    assert correct>=235


PASSWORD=secrets.token_hex(20)
with tempfile.TemporaryDirectory() as temp:
    home=Path(temp)/'store'
    home.mkdir()
    src=Path(temp)/'samples'
    src.mkdir()
    fixtures(src)
    os.environ['PAGEPILOT_WORKSPACES']=str(home)
    wid=uuid.uuid4().hex
    grants=[dict(id=uuid.uuid4().hex,kind='file',path=str(f)) for f in src.iterdir()]
    (home/(wid+'.json')).write_text(json.dumps(dict(id=wid,sources=grants)),encoding='utf8')
    def fid(name):
        return next(x['id']+':' for x in grants if Path(x['path']).name==name)
    def read(name,**args):
        return files.read_file(wid,fid(name),**args)
    if '--cold' in sys.argv:
        cold_start()
    check()
    if '--soak' in sys.argv:
        import asyncio
        sys.path.insert(0,str(Path(sys.argv[1]).resolve()/'bridge'))
        asyncio.run(soak())

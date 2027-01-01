"""Offline, opt-in large-file probe. Pass a playable local MP4 as the only argument."""
from io import BytesIO
from pathlib import Path
import json
import os
import struct
import sys
import tempfile
import time
import uuid
from zipfile import ZipFile
from unittest.mock import patch
import win32api
import win32process
from PIL import Image
from docx import Document
from pptx import Presentation
from openpyxl import Workbook

sys.path.insert(0,str(Path(__file__).resolve().parent))
from workspace_regression import files,pdf
MIB=1024*1024


def peak():
    return round(win32process.GetProcessMemoryInfo(win32api.GetCurrentProcess())['PeakWorkingSetSize']/MIB,1)


def pictured(path, folder, template):
    # Two real 4096 x 4608, 24-bit BMP resources, each just under 64 MiB.
    with ZipFile(template) as original, ZipFile(path,'w') as dest:
        for part in original.namelist():
            if not part.startswith(folder+'/media/'):
                dest.writestr(part,original.read(part))
                continue
            with dest.open(part,'w') as fp:
                amount=4096*4608*3
                fp.write(struct.pack('<2sIHHIIiiHHIIiiII',b'BM',amount+54,0,0,54,40,4096,4608,1,24,0,amount,0,0,0,0))
                for _ in range(amount//MIB):
                    fp.write(os.urandom(MIB))


def spreadsheet(path):
    template=BytesIO()
    book=Workbook()
    book.active.append([1])
    book.save(template)
    with ZipFile(template) as original, ZipFile(path,'w') as dest:
        for part in original.namelist():
            if part!='xl/worksheets/sheet1.xml':
                dest.writestr(part,original.read(part))
                continue
            with dest.open(part,'w') as fp:
                fp.write(b'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:H500000"/><sheetData>')
                for i in range(1,500001):
                    values=''.join(f'<c r="{k}{i}"><v>{i*17+j}</v></c>' for j,k in enumerate('ABCDEFGH'))
                    fp.write(f'<row r="{i}">{values}</row>'.encode())
                fp.write(b'</sheetData></worksheet>')


def run(base,clip):
    home=base/'profile'
    home.mkdir()
    os.environ['PAGEPILOT_WORKSPACES']=str(home)
    refs=base/'refs'
    refs.mkdir()
    folder=dict(id=uuid.uuid4().hex,path=str(refs),kind='folder')
    wid=uuid.uuid4().hex
    (home/(wid+'.json')).write_text(json.dumps(dict(id=wid,sources=[folder])),encoding='utf8')
    def check(path,expected=None):
        size=path.stat().st_size
        assert size>100*MIB
        fid=files.file_id(folder,path.name)
        assert not files.list_files(wid,folder['id']+':')['entries'][0]['overLimit']
        start=time.perf_counter()
        if expected:
            result=files.read_file(wid,fid,count=2,ocr='off')
            assert expected in str(result['units']),result['units'][:1]
        else:
            result=files.view_file(wid,fid,at_seconds=.2)
            assert result['sample_seconds']==[.2]
        elapsed=time.perf_counter()-start
        prefs=home/'preferences.json'
        prefs.write_text('{"maxFileMB":100}')
        try:
            files.validated(wid,fid)
        except ValueError:
            pass
        else:
            raise AssertionError('ignored legacy cap')
        prefs.unlink()
        assert path.stat().st_size==size
        print(json.dumps(dict(name=path.name,mib=round(size/MIB,2),ms=round(elapsed*1000,1),
                              process_peak_mib=peak())),flush=True)
        path.unlink()

    path=refs/'large.pdf'
    pdf(path)
    # Add a sparse unused stream before xref. Keep all object offsets valid.
    original=path.read_bytes()
    xref=original.index(b'xref')
    size=128*MIB
    with path.open('wb') as f:
        f.write(original[:xref]+f'7 0 obj\n<< /Length {size} >>\nstream\n'.encode())
        f.seek(size,1)
        f.write(b'\nendstream\nendobj\n')
        new=f.tell()
        tail=original[xref:].replace(b'0 7\n',b'0 8\n').replace(b'trailer',f'{xref:010d} 00000 n \ntrailer'.encode())
        f.write(tail.replace(b'/Size 7',b'/Size 8').replace(f'startxref\n{xref}'.encode(),f'startxref\n{new}'.encode()))
    check(path,'Research')
    path=refs/'large.mp4'
    with path.open('wb') as f:
        f.write(clip.read_bytes())
        f.write(struct.pack('>I4s',1100*MIB,b'free'))
        f.seek(1100*MIB-9,1)
        f.write(b'\0')
    check(path)
    doc=Document()
    doc.add_paragraph('Book marker')
    slides=Presentation()
    slide=slides.slides.add_slide(slides.slide_layouts[5])
    slide.shapes.title.text='Slide marker'
    slide.notes_slide.notes_text_frame.text='Notes marker'
    for color in ('blue','red'):
        pic=BytesIO()
        Image.new('RGB',(8,8),color).save(pic,format='BMP')
        doc.add_picture(pic)
        slide.shapes.add_picture(pic,0,0)
    for name,folder_name,source,token in [('large.docx','word',doc,'Book marker'),('large.pptx','ppt',slides,'Notes marker')]:
        buf=BytesIO()
        source.save(buf)
        path=refs/name
        pictured(path,folder_name,buf)
        if folder_name=='word':
            import docx_merge
            second=base/'also.docx'
            tail=Document()
            tail.add_paragraph('Tail marker')
            tail.save(second)
            target=base/'merged.docx'
            start=time.perf_counter()
            plan=docx_merge.prepare(dict(source_filenames=[str(path),str(second)],target_filename=str(target)))
            result=plan.commit()
            assert result['verified'] and result['audit']['drawings']==2 and plan.streaming
            with ZipFile(target) as z:
                assert b'Tail marker' in z.read('word/document.xml')
            print('PASS streaming merge',round(time.perf_counter()-start,3),'s',peak(),'MiB',plan.timings,flush=True)
            target.unlink()
        original_open=ZipFile.open
        def checked(self,name,*a,**kw):
            assert '/media/' not in getattr(name,'filename',name)
            return original_open(self,name,*a,**kw)
        with patch.object(ZipFile,'open',checked):
            check(path,token)
    path=refs/'large.xlsx'
    spreadsheet(path)
    import workspace_excel
    fid=files.file_id(folder,path.name)
    for address in ('D2:H3','D499999:H500000'):
        start=time.perf_counter()
        result=workspace_excel.read(wid,fid,cell_range=address)
        row=2 if address.startswith('D2') else 499999
        assert result['values']==[[17*n+k for k in range(3,8)] for n in (row,row+1)]
        print('PASS Excel range',address,round(time.perf_counter()-start,3),'s',peak(),'MiB',flush=True)
    check(path,'H2=41')
    print('PASS large direct grants, legacy cap, sparse PDF/MP4, lazy Office media and 4M numeric cells')


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as d:
        run(Path(d),Path(sys.argv[1]))

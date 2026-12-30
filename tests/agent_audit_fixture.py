"""Synthetic mix of conflicting evidence, scanned rates and a multi-sheet XLSM."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import io, json, sys, tempfile, hashlib
sys.path.insert(0,str(Path(__file__).resolve().parent))
from agent_fixtures import office_variant
from workspace_regression import pdf
from PIL import Image, ImageDraw, ImageFont
from pptx import Presentation
from docx import Document
from openpyxl import Workbook


def build(folder):
    folder.mkdir(exist_ok=True, parents=True)
    wb=Workbook()
    log=wb.active
    log.title='Log'
    log.append(['No','Station','Status','Units'])
    adjustments=wb.create_sheet('Corrections')
    adjustments.append(['Station','Delta'])
    rates={'East':3,'West':5}
    totals=dict.fromkeys(rates,0)
    for i in range(1,49):
        station='East' if i%5 in (1,4) else 'West'
        status='VOID' if i%7==0 or i%11==0 else 'OK'
        units=i*17%83+11
        log.append([i,station,status,units])
        if status=='OK':
            totals[station]+=units
    for station,value in [('West',-13),('East',4),('East',-8),('West',3)]:
        adjustments.append([station,value])
        totals[station]+=value
    with tempfile.TemporaryDirectory(dir=folder.parent) as tmp:
        tmp=Path(tmp)
        wb.save(tmp/'raw.xlsx')
        office_variant(tmp/'raw.xlsx',folder/'Supply.xlsm',b'openxmlformats-officedocument.spreadsheetml.sheet.main+xml',b'ms-excel.sheet.macroEnabled.main+xml')
        slides=Presentation()
        slide=slides.slides.add_slide(slides.slide_layouts[1])
        slide.shapes.title.text='Settlement policy'
        slide.placeholders[1].text='Only include OK rows. Exclude VOID.\nUse the latest approved tariff (R2 replaces R1).\nCharge credits = adjusted units times the station rate.'
        slides.save(tmp/'rules.pptx')
        office_variant(tmp/'rules.pptx',tmp/'rules.ppsx',b'presentationml.presentation.main+xml',b'presentationml.slideshow.main+xml')
        doc=Document()
        doc.add_paragraph('Corrections 表的各项有符号调整均有效，每站按净额计入数量一次，先调整数量再计费。费用单位为积分。')
        doc.save(tmp/'correction.docx')
        with ZipFile(folder/'policy.zip','w',ZIP_DEFLATED) as z:
            for name in ['rules.ppsx','correction.docx']:
                z.write(tmp/name,'terms/'+name)
    (folder/'R1.txt').write_text('Tariff R1 (preliminary). East: 7 credits/unit. West: 2 credits/unit.',encoding='utf8')
    im=Image.new('RGB',(600,400),'white')
    draw=ImageDraw.Draw(im)
    font=ImageFont.truetype('C:/Windows/Fonts/arial.ttf',30)
    for i,text in enumerate(['Station tariffs   /   R2','APPROVED','East     3 credits per unit','West    5 credits per unit','Control: SNOW-827']):
        draw.text((45,20+72*i),text,font=font,fill='black')
    buf=io.BytesIO()
    im.save(buf,format='JPEG',quality=95)
    pdf(folder/'R2-scan.pdf',buf.getvalue())
    fees={k:v*rates[k] for k,v in totals.items()}
    truth=dict(units=totals,fees=fees,total=sum(fees.values()),difference=fees['West']-fees['East'],
               hashes={f.name:hashlib.sha256(f.read_bytes()).hexdigest() for f in folder.iterdir()})
    (folder.parent/'audit-proof.json').write_text(json.dumps(truth,indent=2))
    print(totals,fees,truth['total'],truth['difference'])
    page=Document()
    page.add_heading('North station   •   QA',0)
    page.add_paragraph('Visual reference: ONYX-748')
    page.add_paragraph('观察记录'+'Q'*123+'🌍'+'春潮'*7000+'结尾标记')
    for n in range(1,151):
        page.add_paragraph(f'检查第{n:03}行。')
    page.save(folder.parent/'word-pages.docx')


if __name__=='__main__':
    build(Path(sys.argv[1]))

"""Offline parser, grant boundary, pagination, analysis and embedded-file regressions."""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import unittest
import uuid
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'bridge'))
import workspace_files as files
from workspace_analysis import analyze
from embedded_files import process, native_payload


def pdf(path, jpeg=None, text=None):
    objects = [b'<< /Type /Catalog /Pages 2 0 R >>', b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>']
    objects.append(b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 400] /Resources << /Font << /F1 4 0 R >> /XObject << /Im 6 0 R >> >> /Contents 5 0 R >>')
    objects.append(b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
    content = b'q 600 0 0 400 0 0 cm /Im Do Q' if jpeg else b'BT /F1 18 Tf 30 320 Td (Research revenue 120. Growth 20 percent.) Tj ET'
    if text is not None:
        assert not any(c in text for c in '()\\')
        content=(content+b' ' if jpeg else b'')+b'BT /F1 12 Tf 25 320 Td ('+text.encode('ascii')+b') Tj ET'
    objects.append(b'<< /Length ' + str(len(content)).encode() + b' >>\nstream\n' + content + b'\nendstream')
    if jpeg:
        objects.append(b'<< /Type /XObject /Subtype /Image /Width 600 /Height 400 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + str(len(jpeg)).encode() + b' >>\nstream\n' + jpeg + b'\nendstream')
    else:
        objects.append(b'null')
    output, offsets = bytearray(b'%PDF-1.4\n'), [0]
    for i, obj in enumerate(objects, 1):
        offsets.append(len(output)); output.extend(str(i).encode() + b' 0 obj\n' + obj + b'\nendobj\n')
    xref = len(output); output.extend(f'xref\n0 {len(offsets)}\n0000000000 65535 f \n'.encode())
    for value in offsets[1:]: output.extend(f'{value:010d} 00000 n \n'.encode())
    output.extend(f'trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF'.encode()); path.write_bytes(output)


def fixtures(folder):
    folder.mkdir(parents=True, exist_ok=True)
    (folder / '研究说明.md').write_text('# Research\nRevenue grew from 100 to 120.\nActual growth is 20%.\nEvidence marker: ORCHID-731.\n', encoding='utf-8')
    (folder / 'page.html').write_text('<h1>Market</h1><script>SHOULD_NOT_APPEAR</script><p>revenue &amp; profit 120</p>', encoding='utf-8')
    (folder / 'long.txt').write_text('first\n' + 'x' * 10000 + '\nlast', encoding='utf-8')
    (folder / '.env').write_text('hidden', encoding='utf-8')
    (folder / 'invalid.pdf').write_bytes(b'not a PDF')
    (folder / 'table.csv').write_text('Region,Year,Revenue,Cost\nEast,2025,100,60\nEast,2026,120,70\nWest,2025,80,50\nWest,2026,100,55\n', encoding='utf-8')
    from PIL import Image, ImageDraw, ImageFont
    im = Image.new('RGB', (600, 400), 'white'); d = ImageDraw.Draw(im)
    font = ImageFont.truetype('C:/Windows/Fonts/arial.ttf', 32)
    d.text((30, 30), 'ORCHID 731', font=font, fill='black'); d.rectangle((80, 140, 210, 330), fill='#D93838'); d.rectangle((320, 100, 450, 330), fill='#286CD5')
    d.text((80, 340), '40', font=font, fill='black'); d.text((320, 340), '60', font=font, fill='black')
    im.save(folder / 'chart.png'); out = io.BytesIO(); im.save(out, format='JPEG')
    pdf(folder / 'text.pdf'); pdf(folder / 'scan.pdf', out.getvalue())
    pdf(folder / 'scan-with-footer.pdf',out.getvalue(),'001')
    from docx import Document
    doc = Document(); doc.add_heading('Research heading', 1); doc.add_paragraph('Office evidence ORCHID-731, revenue 120.')
    table = doc.add_table(rows=2, cols=2); table.cell(0, 0).text = 'Revenue'; table.cell(0, 1).text = '120'; table.cell(1, 0).text = 'Profit'; table.cell(1, 1).text = '50'
    doc.add_picture(str(folder / 'chart.png')); doc.save(folder / 'report.docx')
    import xlsxwriter
    with xlsxwriter.Workbook(str(folder / 'revenue.xlsx')) as wb:
        ws = wb.add_worksheet('Revenue')
        for i, row in enumerate([['Region', 'Year', 'Revenue', 'Cost'], ['East', 2025, 100, 60], ['East', 2026, 120, 70], ['West', 2025, 80, 50], ['West', 2026, 100, 55]]): ws.write_row(i, 0, row)
        ws = wb.add_worksheet('Formulas'); ws.write_number('A1', 100); ws.write_number('A2', 120); ws.write_formula('A3', '=SUM(A1:A2)', None, 220)
    from pptx import Presentation
    from pptx.util import Inches
    pres = Presentation(); slide = pres.slides.add_slide(pres.slide_layouts[1]); slide.shapes.title.text = 'Research slide'; slide.placeholders[1].text = 'ORCHID-731 revenue 120'
    slide.notes_slide.notes_text_frame.text = 'Evidence note 20 percent'; slide.shapes.add_picture(str(folder / 'chart.png'), Inches(6), Inches(2), width=Inches(3)); pres.save(folder / 'slides.pptx')
    return folder


class WorkspaceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.base = ROOT / '.temp' / 'workspace-tests'; cls.base.mkdir(parents=True, exist_ok=True)
        cls.source = fixtures(cls.base / 'references')
        cls.store = cls.base / 'store'; cls.store.mkdir(exist_ok=True)
        os.environ['PAGEPILOT_WORKSPACES'] = str(cls.store)
        cls.wid, cls.sid = uuid.uuid4().hex, uuid.uuid4().hex
        cls.grant = cls.store / (cls.wid + '.json')
        cls.grant.write_text(json.dumps(dict(id=cls.wid, sources=[dict(id=cls.sid, kind='folder', path=str(cls.source))])), encoding='utf-8')
        (cls.base / 'session.json').write_text(json.dumps(dict(workspace_id=cls.wid, folder_id=cls.sid + ':', store=str(cls.store), references=str(cls.source))), encoding='utf-8')
    def fid(self, name):
        return self.sid + ':' + base64.urlsafe_b64encode(name.encode()).decode().rstrip('=')
    def read(self, name, **kw): return files.read_file(self.wid, self.fid(name), **kw)
    def test_01_listing_is_metadata_only(self):
        listed = files.list_files(self.wid, self.sid + ':', limit=3)
        self.assertEqual(len(listed['entries']), 3); self.assertIsNotNone(listed['next_cursor']); self.assertFalse(listed['contentIncluded'])
        self.assertNotIn('ORCHID', json.dumps(listed)); self.assertNotIn('.env', json.dumps(files.list_files(self.wid, self.sid + ':', limit=100)))
    def test_index_segments(self):
        from unittest.mock import patch
        for name in ['report.docx','slides.pptx','text.pdf','revenue.xlsx']:
            file_id=self.fid(name)
            first=files.search_file(self.wid,file_id,'120')
            self.assertTrue(first['hits'],name)
            if files.native_accel.find_binary():
                self.assertEqual(first['engine'],'rust')
                with patch.object(files,'units_from',side_effect=AssertionError('unexpected second extraction')):
                    again=files.search_file(self.wid,file_id,'20')
                    self.assertTrue(again['hits'])
            with patch.object(files.native_accel,'find_binary',return_value=None):
                ref=files.search_file(self.wid,file_id,'120')
                self.assertEqual(first['hits'],ref['hits'])
        selected=['.docx','.pptx','.xlsx']
        grep=files.grep_files(self.wid,'120',extensions=selected,include_documents=True)
        self.assertTrue({'report.docx','slides.pptx','revenue.xlsx'}<={r['name'] for r in grep['hits']},grep)
        self.assertFalse(files.grep_files(self.wid,'120',extensions=selected)['hits'])
        self.assertTrue(files.grep_files(self.wid,'ORCHID',extensions=['.docx'],include_documents=True,context_lines=1)['hits'][0]['before'])
        with self.assertRaises(ValueError):
            files.search_file(self.wid,self.fid('report.docx'),'120',expected_revision='old')
    def test_02_paths_and_grants(self):
        for path in ['../secret.txt', '/etc/passwd', 'C:/Windows/test.txt', '.env', '..\\secret']:
            with self.assertRaises(ValueError): files.read_file(self.wid, self.fid(path))
        with self.assertRaises(ValueError): files.read_file('0' * 32, self.fid('研究说明.md'))
        with self.assertRaises(ValueError): files.read_file(self.wid, '0' * 32 + ':')
    def test_03_text_html_pdf(self):
        self.assertIn('20%', str(self.read('研究说明.md', count=10)))
        self.assertNotIn('SHOULD_NOT_APPEAR', str(self.read('page.html')))
        self.assertIn('120', str(self.read('text.pdf')))
        self.assertIn('workspace_view', str(self.read('scan.pdf')))
        footer=self.read('scan-with-footer.pdf',ocr='off')['units'][0]
        self.assertEqual(footer['text'],'001')
        self.assertTrue(footer['visual'])
        with self.assertRaises(Exception): self.read('invalid.pdf')
    def test_pdf_resume_on_crlf(self):
        from unittest.mock import patch
        requested = []
        def pages(path, start, *binding):
            requested.append(start)
            yield 'page 35','文'*255+'\r\n末'
        with patch.object(files,'pdf_units',pages):
            start = self.read('text.pdf', start=35, max_chars=256, ocr='off')
            self.assertEqual(start['next'],dict(start=35,offset=255))
            end = self.read('text.pdf', **start['next'], max_chars=256, ocr='off')
            self.assertEqual(end['units'][0]['text'],'\r\n末')
            self.assertEqual(end['units'][0]['unit'],35)
            self.assertIsNone(end['next'])
            self.assertEqual(requested,[35,35])
        # Only one character remains after the preceding page. Start the
        # next page on the next request instead of returning a phantom unit.
        with patch.object(files,'pdf_units',return_value=iter([('page 1','A'*255),('page 2','\r\nB')])):
            start = self.read('text.pdf', max_chars=256, ocr='off')
            self.assertEqual(len(start['units']),1)
            self.assertEqual(start['next'],dict(start=2,offset=0))

    def test_04_continuation_and_revisions(self):
        result = self.read('long.txt', start=2, max_chars=512)
        self.assertEqual(result['chars'], 512); self.assertEqual(result['next'], {'start': 2, 'offset': 512})
        second = self.read('long.txt', expected_revision=result['revision'], **result['next'], max_chars=512)
        self.assertEqual(second['units'][0]['offset'], 512)
        with self.assertRaises(ValueError): self.read('long.txt', expected_revision='stale')
    def test_05_search_range(self):
        first = files.search_file(self.wid, self.fid('研究说明.md'), 'ORCHID', scan_units=2)
        self.assertFalse(first['complete']); self.assertEqual(first['hits'], [])
        last = files.search_file(self.wid, self.fid('研究说明.md'), 'ORCHID', start=first['next_start'])
        self.assertTrue(last['complete']); self.assertEqual(last['hits'][0]['unit'], 4)
    def test_06_office_structure(self):
        overview = files.outline_file(self.wid, self.fid('revenue.xlsx'), count=1)
        self.assertEqual((overview['mode'],overview['sheet_count'],overview['next_start']),('sheets',2,2))
        self.assertEqual(overview['entries'][0]['declared_range'],'A1:D5')
        self.assertEqual(overview['entries'][0]['first_row'],['Region','Year','Revenue','Cost'])
        last = files.outline_file(self.wid, self.fid('revenue.xlsx'), start=2,count=1)
        self.assertEqual(last['entries'][0]['sheet'],'Formulas')
        self.assertIsNone(last['next_start'])
        result = self.read('report.docx', count=50)
        self.assertIn('style: Heading1', str(result)); self.assertIn('table 1 row 2', str(result)); self.assertIn('Profit', str(result))
        result = self.read('revenue.xlsx', count=50)
        self.assertIn('cached value: 220', str(result)); self.assertIn('C3=120', str(result))
        self.assertIn('Evidence note', str(self.read('slides.pptx')))
    def test_07_images_and_outline(self):
        for name in ['chart.png', 'scan.pdf', 'text.pdf']:
            value = files.view_file(self.wid, self.fid(name)); self.assertEqual(value['mimeType'], 'image/jpeg'); self.assertLessEqual(value['width'], 1568)
            self.assertGreater(len(base64.b64decode(value['data'])), 1000)
        outline = files.outline_file(self.wid, self.fid('report.docx'))
        self.assertEqual(outline['image_count'], 1)
        self.assertEqual(files.view_file(self.wid, self.fid('report.docx'), asset=1)['width'], 600)
    def test_07b_crop_before_scaling(self):
        from PIL import Image, ImageDraw
        im = Image.new('RGB',(3600,2400),'white')
        draw = ImageDraw.Draw(im)
        draw.rectangle((1800,1200,3599,2399),fill=(10,20,195))
        im.save(self.source/'quadrants.png')
        small = im.resize((600,400))
        out = io.BytesIO()
        small.save(out,format='JPEG')
        pdf(self.source/'quadrants.pdf',out.getvalue())
        for name in ['quadrants.png','quadrants.pdf']:
            full = files.view_file(self.wid,self.fid(name))
            roi = files.view_file(self.wid,self.fid(name),region=[500,500,1000,1000])
            pix = Image.open(io.BytesIO(base64.b64decode(roi['data'])))
            self.assertGreater(roi['width'],full['width']*.8)
            self.assertLessEqual(roi['width'],1568)
            self.assertLess(pix.getpixel((50,50))[0],40)
            self.assertGreater(pix.getpixel((50,50))[2],160)
        asset = files.view_file(self.wid,self.fid('report.docx'),asset=1,region=[0,0,500,1000])
        self.assertEqual(asset['width'],300)
        for region in ([0,0,1],[0,-1,500,500],[100,100,100,200],[0,0,1001,1000],[0,0,False,500]):
            with self.assertRaises(ValueError):
                files.view_file(self.wid,self.fid('scan.pdf'),region=region)
    def test_08_batch_bounded(self):
        result = files.read_batch(self.wid, [{'file_id': self.fid('long.txt'), 'start': 2, 'max_chars': 1000}, {'file_id': self.fid('report.docx')}], max_chars=512)
        self.assertEqual(result['chars'], 512); self.assertTrue(result['results'][1]['skipped'])
        mixed=files.read_batch(self.wid,[{'file_id':self.fid('invalid.pdf')},{'file_id':self.fid('report.docx')}])
        self.assertIn('error',mixed['results'][0]);self.assertIn('Research heading',str(mixed['results'][1]))
        self.assertEqual(mixed['incomplete_requests'][0],1)
        (self.source/'ledger.txt').write_text('id\n1\n2\n3\n4\n5',encoding='utf8')
        item=dict(file_id=self.fid('ledger.txt'))
        result=files.read_batch(self.wid,[item,dict(item,count=3)])
        self.assertIn('5',result['results'][0]['units'][-1]['text'])
        self.assertEqual(result['incomplete_requests'],[2])
        self.assertEqual(result['results'][1]['next']['start'],4)
    def test_08_single_read_budget(self):
        (self.source/'handover.txt').write_text('id\nnew\n15\nold\nEND',encoding='utf8')
        full=self.read('handover.txt')
        self.assertEqual(full['units'][-1]['text'],'END')
        self.assertIsNone(full['next'])
        self.assertEqual(self.read('handover.txt',count=3)['next'],dict(start=4,offset=0))
        (self.source/'many.txt').write_text('\n'.join(str(i) for i in range(20)),encoding='utf8')
        self.assertEqual(self.read('many.txt')['next'],dict(start=17,offset=0))
        text=''.join(str(i%7) for i in range(6050))
        (self.source/'wide.txt').write_text(text,encoding='utf8')
        first=self.read('wide.txt')
        self.assertEqual(first['chars'],6000)
        self.assertIsNotNone(first['next'])
        tail=self.read('wide.txt',expected_revision=first['revision'],**first['next'])
        self.assertEqual(tail['chars'],50)
        self.assertEqual(''.join(u['text'] for u in first['units']+tail['units']),text)
        self.assertIsNone(tail['next'])
    def test_09_size_limit(self):
        file = self.source / 'large.txt'
        with file.open('wb') as f: f.truncate(101 * 1024 * 1024)
        try:
            with self.assertRaises(ValueError): self.read('large.txt')
            (self.store / 'preferences.json').write_text('{"maxFileMB":102}')
            self.assertFalse(files.list_files(self.wid, self.sid + ':', limit=100)['entries'][[e['name'] for e in files.list_files(self.wid, self.sid + ':', limit=100)['entries']].index('large.txt')]['overLimit'])
        finally:
            file.unlink(); (self.store / 'preferences.json').unlink(missing_ok=True)
    def test_10_analysis_paper(self):
        source = self.source / 'revenue.xlsx'; before = hashlib.sha256(source.read_bytes()).hexdigest()
        result = analyze(self.wid, self.fid('revenue.xlsx'), calculations=[dict(name='Profit', expression='Revenue - Cost')], group_by=['Region'], pivot_column='Year', metrics=[dict(column='Profit', op='sum', name='Profit')])
        self.assertEqual(result['result_preview'], [['East', 40.0, 50.0], ['West', 30.0, 45.0]])
        self.assertEqual(hashlib.sha256(source.read_bytes()).hexdigest(), before)
        target, _ = files.resolve(self.wid, result['file_id']); self.assertTrue(target.exists())
        import openpyxl
        wb = openpyxl.load_workbook(target, data_only=True); self.assertEqual(wb['计算明细']['E3'].value, 50); self.assertEqual(wb['透视汇总']['C2'].value, 50); self.assertIn('说明与来源', wb.sheetnames); wb.close()
        wb = openpyxl.load_workbook(target, data_only=False); self.assertEqual(wb['计算明细']['E3'].value, '=(C3-D3)'); wb.close()
    def test_11_analysis_rejects_unsafe_or_stale_calcs(self):
        with self.assertRaises(ValueError):
            analyze(self.wid,self.fid('revenue.xlsx'),expected_revision='changed')
        for expression in ['__import__("os").system("x")', 'Revenue ** 1000', 'Revenue / 0']:
            with self.assertRaises((ValueError, SyntaxError)): analyze(self.wid, self.fid('revenue.xlsx'), calculations=[dict(name='Bad', expression=expression)])
        result = analyze(self.wid, self.fid('revenue.xlsx'), sheet='Formulas')
        self.assertEqual(result['result_preview'], [[120], [220]])
        self.assertEqual(result['source']['recalculatedFormulas'], 1)
        import openpyxl
        target, _ = files.resolve(self.wid, result['file_id'])
        wb = openpyxl.load_workbook(target, data_only=False)
        self.assertEqual(wb['源公式复核']['B2'].value, '=SUM(A1:A2)')
        self.assertEqual(wb['源公式复核']['B2'].data_type, 's'); wb.close()
        with self.assertRaises(ValueError): analyze(self.wid, columns=['A'], rows=[[None]], metrics=[dict(column='A', op='sum')])
    def test_12_new_paper_and_injection(self):
        result = analyze(self.wid, columns=['Label', 'A'], rows=[['=HYPERLINK("https://invalid")', 12]], calculations=[dict(name='B', expression='round(A / 5, 2)')])
        target, _ = files.resolve(self.wid, result['file_id'])
        import openpyxl
        wb = openpyxl.load_workbook(target, data_only=False); self.assertEqual(wb['源数据']['A2'].data_type, 's'); wb.close()
        wb = openpyxl.load_workbook(target, data_only=True); self.assertEqual(wb['计算明细']['C2'].value, 2.4); wb.close()
        repeated=analyze(self.wid,result['file_id'],sheet='源数据')
        self.assertEqual(repeated['source']['recalculatedFormulas'],0)
        self.assertEqual(repeated['result_preview'][0][0],'=HYPERLINK("https://invalid")')
    def test_13_embedded_pdf_and_external_link(self):
        data = base64.b64encode((self.source / 'text.pdf').read_bytes()).decode()
        package = self.base / 'snapshot.xml'
        package.write_text(f'<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage"><pkg:part pkg:name="/word/embeddings/test.pdf"><pkg:binaryData>{data}</pkg:binaryData></pkg:part><pkg:part pkg:name="/_rels/.rels"><pkg:xmlData><Relationships><Relationship Type="test/oleObject" TargetMode="External" Target="https://invalid.local/private"/></Relationships></pkg:xmlData></pkg:part></pkg:package>', encoding='utf-8')
        listed = process(str(package)); self.assertEqual(listed['parts'][0]['kind'], 'embedded_document'); self.assertFalse(listed['links'][0]['followed'])
        self.assertIn('120', str(process(str(package), 'read')))
        self.assertEqual(process(str(package), 'view')['mimeType'], 'image/jpeg')
    def test_14_zip_bomb(self):
        target = self.source / 'bomb.docx'
        with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as z: z.writestr('word/document.xml', b'x' * 4_000_000)
        try:
            with self.assertRaises(ValueError): self.read('bomb.docx')
        finally: target.unlink()

    def test_15_formula_subset(self):
        from spreadsheet_calc import FormulaGrid
        from decimal import Decimal
        grid = FormulaGrid([[10, 20, '=SUM(A1:B1)'], [2, 0, '=IF(B2=0,ROUND(C1/A2,2),1/0)']])
        self.assertEqual(grid.cell('C1'), 30); self.assertEqual(grid.cell('C2'), 15)
        self.assertEqual(grid.expression('SUM(B2:A1)'),32)
        for expression, result in [('SUM(A1:B2)',32),('COUNT(A1:B2)',4),('AVERAGE(A1:B2)',8),('MIN(A1:B2)',0),('MAX(A1:B2)',20),('ROUND(-2.345,2)',Decimal('-2.35')),('ABS(-3)+10%',Decimal('3.1')),('AND(A1>0,B2=0)',True)]:
            self.assertEqual(grid.expression(expression), result, expression)
        for expression in ['VLOOKUP(A1,A1:B2,2)', 'Other!A1', '[Book]A1', '__import__("os")', '1/0','-2^2', 'SUM("4")', 'SUM(TRUE)','XFE1']:
            with self.assertRaises(ValueError, msg=expression): grid.expression(expression)
        with self.assertRaises(ValueError): FormulaGrid([['=B1','=A1']]).cell('A1')

    def test_16_recursive_budgets_and_virtual_listing(self):
        sub = self.source / 'depth-a' / 'depth-b' / 'depth-c'
        sub.mkdir(parents=True, exist_ok=True)
        (sub / 'deep-marker.md').write_text('no automatic read')
        names, cursor, limited = [], '', False
        for i in range(200):
            result=files.find_files(self.wid, max_depth=1, limit=2, cursor=cursor)
            names.extend(e['name'] for e in result['entries']); limited |= result['depth_or_queue_limited']
            self.assertLessEqual(result['scanned'],2000)
            cursor=result['next_cursor']
            if not cursor: break
        else: self.fail('recursive pagination did not complete')
        self.assertTrue(limited); self.assertNotIn('deep-marker.md',names)
        found=files.find_files(self.wid, query='deep-marker', max_depth=3)
        self.assertEqual([e['name'] for e in found['entries']],['deep-marker.md'])
        self.assertNotIn('no automatic read',json.dumps(found))
        grant=json.loads(self.grant.read_text())
        virtual=uuid.uuid4().hex
        grant['collections']=[dict(id=virtual,name='资料',parent='',order=1)]
        grant['sources'][0]['parent']=virtual
        self.grant.write_text(json.dumps(grant))
        try:
            self.assertEqual(files.list_files(self.wid,'virtual:'+virtual)['entries'][0]['id'],self.sid+':')
            self.assertEqual(files.find_files(self.wid,query='deep-marker',max_depth=3)['entries'][0]['name'],'deep-marker.md')
        finally:
            grant['sources'][0].pop('parent');grant.pop('collections');self.grant.write_text(json.dumps(grant))

    def test_17_legacy_office_fixtures_when_available(self):
        for name, marker in [('legacy.doc','Office evidence'),('legacy.ppt','ORCHID-731')]:
            if (self.source/name).exists(): self.assertIn(marker,str(self.read(name,count=50)))

    def test_18_slide_shows_and_frames(self):
        from PIL import Image
        for ext, mime in [('ppsx', 'openxmlformats-officedocument.presentationml.slideshow'),
                          ('ppsm', 'ms-powerpoint.slideshow.macroEnabled'),
                          ('potx', 'openxmlformats-officedocument.presentationml.template')]:
            name = 'show.' + ext
            with zipfile.ZipFile(self.source/'slides.pptx') as src, zipfile.ZipFile(self.source/name,'w') as out:
                for part in src.namelist():
                    data = src.read(part)
                    if part == '[Content_Types].xml':
                        data = data.replace(b'openxmlformats-officedocument.presentationml.presentation.main+xml',
                                            (mime+'.main+xml').encode())
                    out.writestr(part, data)
            self.assertIn('ORCHID-731', str(self.read(name)))
            self.assertEqual(files.outline_file(self.wid,self.fid(name))['image_count'], 1)
        self.assertTrue(self.read('scan.pdf')['units'][0]['visual'])
        Image.new('RGB',(50,40),'white').save(self.source/'frames.tiff',save_all=True,
            append_images=[Image.new('RGB',(60,30),'blue')])
        first = self.read('frames.tiff',count=1)
        self.assertEqual(first['next'],dict(start=2,offset=0))
        self.assertTrue(first['units'][0]['visual'])
        self.assertEqual(files.view_file(self.wid,self.fid('frames.tiff'),page=2)['width'],60)
        if (self.source/'legacy.ppt').exists():
            (self.source/'show.pps').write_bytes((self.source/'legacy.ppt').read_bytes())
            self.assertIn('ORCHID-731', str(self.read('show.pps',count=50)))


    def test_19_archive_selection_and_revisions(self):
        destination=self.source/'材料.zip'
        with zipfile.ZipFile(destination,'w') as z:
            z.writestr('子目录/摘要.txt','阶段代号：CEDAR-21')
            z.write(self.source/'chart.png','子目录/图像.png')
            z.write(self.source/'scan.pdf','附录/扫描.pdf')
            z.write(self.source/'revenue.xlsx','附录/收入.xlsx')
            for bad in ['../bad.txt','C:/bad.txt','/outside.txt','nested.zip','run.exe','.env','NUL.txt']:
                z.writestr(bad,'not readable')
            link=zipfile.ZipInfo("link.txt")
            link.external_attr=0o120777 << 16
            z.writestr(link,'target')
        original=destination.read_bytes()
        fid=self.fid(destination.name)
        first=files.list_files(self.wid,fid,limit=2)
        self.assertEqual(first['skipped'],8)
        self.assertEqual(first['total'],4)
        rest=files.list_files(self.wid,fid,cursor=first['next_cursor'])
        text,image,scan,book=first['entries']+rest['entries']
        self.assertIn('CEDAR-21',str(files.read_file(self.wid,text['id'])))
        self.assertEqual(files.view_file(self.wid,image['id'])['width'],600)
        self.assertTrue(files.read_file(self.wid,scan['id'])['units'][0]['visual'])
        self.assertIn('Revenue',str(files.read_file(self.wid,book['id'])))
        self.assertEqual(original,destination.read_bytes())
        with self.assertRaises(ValueError):
            files.read_file(self.wid,'member:'+base64.urlsafe_b64encode(json.dumps([fid,text['revision'],0,'../bad.txt']).encode()).decode())
        destination.write_bytes(original+b' ')
        with self.assertRaises(ValueError):
            files.read_file(self.wid,text['id'])
        self.assertEqual(files.verify_task(self.wid,[dict(text,label='changed')]),['changed'])

    def test_report_layout(self):
        from workspace_artifacts import artifact,read_docx
        text='《核对》\n一、结果\n一行\n## Method\n### Details\n第二行'
        for layout in ('literal','report'):
            out=artifact(self.wid,'publish',title='核对',parts=[dict(kind='note',text=text)],layout=layout)
            path,_=files.validated(self.wid,out['file_id'])
            rows=read_docx(path)
            if layout=='literal':
                self.assertEqual(rows[1][1],text)
            else:
                self.assertEqual([r[0] for r in rows],['Title','Heading 1','Normal','Heading 1','Heading 2','Normal'])
                self.assertEqual(rows[3][1],'Method')

    def test_literal_pdf_chunk_boundaries(self):
        import sqlite3
        from workspace_artifacts import artifact, read_docx, transcript_paragraphs
        many_lines = ('短行\n\n'*534)+'末尾'
        blocks = list(transcript_paragraphs(many_lines))
        self.assertGreater(len(blocks),1)
        self.assertEqual('\n'.join(blocks), many_lines)
        key = str(uuid.uuid4())
        part = dict(kind='job',id=key,count=4,verbatim=True)
        title = '逐页核对'
        def put(index,text,cursor):
            return artifact(self.wid,'append',key=key,index=index,text=text,cursor=cursor,
                            label='样本 · 中文.pdf · page 1')
        def publish():
            return artifact(self.wid,'publish',title=title,parts=[part],labels=True)
        first = 'x'*15999+'😀'
        put(0,first,dict(at=0,start=1,offset=16000))
        with self.assertRaises(ValueError):
            put(0,first,dict(at=0,start=1,offset=16001))
        put(1,'inter',dict(at=0,start=1,offset=16005))
        put(2,'national  终',dict(at=0,start=2,offset=0))
        with self.assertRaises(ValueError):
            publish()
        put(3,'第 2 页\n第二行',None)
        path,_ = files.validated(self.wid,publish()['file_id'])
        self.assertEqual([r[1] for r in read_docx(path)],
                         [title,'样本 · 中文.pdf',first+'international  终\n第 2 页\n第二行'])
        # A valid final cursor cannot prove that the intervening rows survived.
        with sqlite3.connect(self.store/'.tasks'/(self.wid+'.artifacts.sqlite3')) as db:
            db.execute('DELETE FROM outputs WHERE job=? AND n=1',(key,))
        db.close()
        with self.assertRaises(ValueError):
            publish()

    def test_20_durable_outputs_and_reassembly(self):
        from workspace_artifacts import artifact
        key=str(uuid.uuid4())
        a=lambda op,**kw:artifact(self.wid,op,**kw)
        part=dict(kind='job',id=key,count=2)
        a('append',key=key,index=0,text='保留第一段\nALPHA-18',cursor={'at':1},label='第一章')
        with self.assertRaises(ValueError):
            a('publish',title='未完成',parts=[part])
        a('append',key=key,index=1,text='BETA-19',cursor=None,label='第二章')
        self.assertEqual(a('read',key=key,index=1,offset=2)['text'],'TA-19')
        with self.assertRaises(ValueError):
            a('append',key=key,index=1,text='altered',cursor=None)
        vol=a('publish',title='中文校对',parts=[part],labels=True)
        self.assertEqual(vol,a('publish',title='中文校对',parts=[part],labels=True))
        parent=dict(kind='document',file_id=vol['file_id'],revision=vol['revision'])
        merged=a('publish',title='合订本',parts=[dict(kind='note',text='导言'),parent],breaks=True)
        text=str(files.read_file(self.wid,merged['file_id'],count=50))
        self.assertLess(text.index('导言'),text.index('ALPHA-18'))
        self.assertLess(text.index('ALPHA-18'),text.index('BETA-19'))
        self.assertEqual(text.count('BETA-19'),1)
        with self.assertRaises(ValueError):
            a('publish',title='未授权',parts=[dict(parent,file_id=self.fid('report.docx'))])
        path,_=files.validated(self.wid,vol['file_id'])
        path.write_bytes(b'changed')
        with self.assertRaises(ValueError):
            a('publish',title='资料变动',parts=[parent])


if __name__ == '__main__':
    unittest.main(verbosity=2)

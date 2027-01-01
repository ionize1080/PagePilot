"""Test sparse, shared and formula-containing XLSX previews on both paths."""
from pathlib import Path
import json
import os
import sys
import tempfile
from unittest.mock import patch
import uuid
from zipfile import ZipFile
import xlsxwriter

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'bridge'))
import workspace_files as files
import workspace_excel as excel
import workspace_strings as pages


def run(base):
    home=base/'profile'
    home.mkdir()
    os.environ['PAGEPILOT_WORKSPACES']=str(home)
    path=base/'probe.xlsx'
    wid=uuid.uuid4().hex
    source=dict(id=uuid.uuid4().hex,kind='file',path=str(path))
    (home/(wid+'.json')).write_text(json.dumps(dict(id=wid,sources=[source])),encoding='utf8')
    fid=source['id']+':'
    tmp=base/'fixture.xlsx'
    with xlsxwriter.Workbook(tmp) as book:
        sheet=book.add_worksheet('Probe')
        for i in range(16000):
            sheet.write_string(i,0,f'数据 {i} '+('x'*600))
            sheet.write_number(i,1,i)
        sheet.write_string(15999,2,'数据 1 '+'x'*600)
        sheet.add_table('D1:E3',{'name':'TableProbe','data':[[1,2],[3,4]]})
        chart=book.add_chart({'type':'column'})
        chart.add_series({'values':'=Probe!$B$1:$B$6'})
        sheet.insert_chart('F1',chart)
    with ZipFile(tmp) as z,ZipFile(path,'w') as output:
        for n in z.namelist():
            data=z.read(n)
            if n=='xl/worksheets/sheet1.xml':
                for i in (1234,1235):
                    old=f'<c r="B{i}"><v>{i-1}</v></c>'.encode()
                    formula='ref="B1234:B1235" si="1">1+A1234</f>' if i==1234 else 'si="1"/>'
                    assert old in data
                    data=data.replace(old,f'<c r="B{i}"><f t="shared" {formula}<v>17</v></c>'.encode())
            output.writestr(n,data)
    with files.workbook(path) as book:
        shared=book['Probe']._shared_strings
        assert isinstance(shared,pages.SharedStrings) and not shared.pages
        assert shared[1].startswith('数据 1 ') and not shared.pages
        for i in (127,128,15999,12000,2,1024,5000,1023,0):
            assert shared[i].startswith(f'数据 {i} ')
        assert len(shared.hot)<=8
    def read(region):
        return excel.read(wid,fid,sheet='Probe',cell_range=region)
    for region in ('A1:D4','A1235:C1236','A15999:C16000','B16001:B16003'):
        result=read(region)
        with patch.dict(os.environ,PAGEPILOT_DISABLE_RUST='1'):
            assert result==read(region)
        assert result['sheets'][0]['charts']==1 and result['sheets'][0]['tables']==['TableProbe']
        if region=='A1235:C1236':
            assert result['formulas']==[dict(cell='B1235',formula='=1+A1235')] and result['values'][0][1]==17
        if region=='A15999:C16000':
            assert result['values'][-1][2].startswith('数据 1 ')
        if region=='B16001:B16003':
            assert result['values']==[[None],[None],[None]]
    print('PASS lazy XLSX shared strings, random references, shared formula fallback, cache, sparse rows, tables and charts')

if __name__=='__main__':
    with tempfile.TemporaryDirectory() as d:
        run(Path(d))

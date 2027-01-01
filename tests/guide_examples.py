"""Replay the public synthetic guide fixtures. No user documents or server calls.

Run under the bundled Python. --excel uses a new private hidden process.
"""
from collections import Counter
from contextlib import nullcontext
import json
import math
import os
from pathlib import Path
import re
import runpy
import sys
import tempfile
import uuid

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'bridge'))
import workspace_analysis as analysis
import workspace_excel as excel
import excel_objects

guide = runpy.run_path(str(ROOT/'scripts/Build-Guide.py'))
catalog = guide['catalog']()
use_native = '--excel' in sys.argv
totals = Counter()


def equal(actual, expected):
    if isinstance(expected, list):
        assert isinstance(actual, (list, tuple)) and len(actual)==len(expected), (actual,expected)
        for x,y in zip(actual,expected,strict=True):
            equal(x,y)
    elif isinstance(expected, (float,int)):
        assert math.isclose(actual,expected,abs_tol=1e-6,rel_tol=1e-9),(actual,expected)
    else:
        assert actual==expected,(actual,expected)


def typed(tool, params, fragment=False):
    contract=catalog[tool]['inputSchema']
    if not fragment:
        assert not (set(contract.get('required',()))-params.keys()-{'workspace_id'}),tool
    for key,value in params.items():
        field=contract['properties'][key]
        types={type(None):'null',dict:'object',str:'string',list:'array',int:'integer',float:'number',bool:'boolean'}
        assert any(x.get('type')==types[type(value)] or x.get('type')=='number' and type(value) is int
                   for x in field.get('anyOf',[field])),(key,value,field)


def read_check(text):
    return json.JSONDecoder().raw_decode(text)[0]


def composition(detail, app):
    if detail.startswith('Layout example '):
        layout=read_check(detail.removeprefix('Layout example '))
        typed('pagepilot_text_layout',layout,fragment=True)
        assert layout['end']>=layout['start']>=1
        assert not {'first_line','first_line_chars'}<=layout.keys()
        totals['layout fragments']+=1
        return
    prefix='Report example with fictional inputs. '
    assert detail.startswith(prefix),detail
    encoded,check=detail.removeprefix(prefix).split(' Readback — ')
    steps=json.loads(encoded)
    for name,params in steps.items():
        if name in catalog and 'inputSchema' in catalog[name]:
            typed(name,params,fragment=True)
    if 'agent_publish' in steps:
        assert steps['agent_publish']['parts']==['note:'+n['key'] for n in steps['notes']]
    if 'word_live_add_table' in steps:
        table=steps['word_live_add_table']
        grid=table['data']
        assert len(grid)==table['rows'] and all(len(row)==table['cols'] for row in grid)
        if formulas:=steps['pagepilot_table_layout'].get('formulas'):
            expected=read_check(check.split('Expect ')[1])
            assert len(formulas)==len(expected)
            for cell in formulas:
                r,c=cell['row'],cell['col']
                assert grid[r-1][c-1]==''
                fn,axis=re.fullmatch(r'=(\w+)\((ABOVE|LEFT|B2:C5)\)',cell['formula']).groups()
                values=([row[c-1] for row in grid[1:r-1]] if axis=='ABOVE' else
                        grid[r-1][1:c-1] if axis=='LEFT' else [v for row in grid[1:5] for v in row[1:3]])
                calc=dict(SUM=sum,COUNT=len,MIN=min,MAX=max,AVERAGE=lambda x:sum(x)/len(x))
                equal(calc[fn](values),expected[f'R{r}C{c}'])
                totals['Word formula destinations']+=1
    if 'source_preview' in steps:
        def data(rows):
            return rows[0],[dict(zip(rows[0],r,strict=True)) for r in rows[1:]]
        _,joined=excel.transform(*data(steps['source_preview']),steps['actions'][2],data(steps['mapping_preview']))
        assert [row[-1] for row in joined]==['A','B']*4
        totals['lookup results']+=1
    if 'workspace_excel_edit' in steps and app:
        book=app.Workbooks.Add(-4167)
        try:
            book.Worksheets(1).Name='Sheet1'
            for step in steps['workspace_excel_edit']['actions']:
                if step['op']=='verify':
                    continue
                result=excel.execute(book,app,step,'excel2010',[])
                if step['op']=='pivot_chart':
                    assert result['pivot_sheet']=='Summary' and result['pivot_name']=='ByGroup'
                    assert result['field_buttons'] is False
                    expected=read_check(check.split('category totals with ')[1])
                    chart=book.Worksheets('Dashboard').ChartObjects('Volumes').Chart
                    series=chart.SeriesCollection(1)
                    assert dict(zip(series.XValues,series.Values,strict=True))==expected
                    totals['Excel PivotCharts']+=1
                if step['op']=='chart':
                    assert result['series_count']==3
                    chart=book.Worksheets('Dashboard').ChartObjects('ActualAndRatio').Chart
                    series=chart.SeriesCollection(3)
                    assert series.AxisGroup==2 and series.ChartType==4
                    equal([round(x,5) for x in series.Values],read_check(check.split('approximately ')[1]))
                    totals['Excel combo charts']+=1
        finally:
            book.Close(False)
    totals['report fragments']+=1


def check(tool, sample, expected, app, wid):
    typed(tool,sample,fragment=tool=='pagepilot_object_create')
    if tool=='workspace_analyze':
        result=analysis.analyze(wid,**sample)
        assert result['saved'] and result['preview_complete']
        equal(result['result_preview'],read_check(expected.split('≈ ')[1]))
        totals['offline papers']+=1
    elif tool=='workspace_excel_edit':
        source,op,*rest=sample['actions']
        assert source['op']=='write_range' and source['sheet']=='Sheet1'
        head,*data=source['values']
        headers=[dict(zip(head,row,strict=True)) for row in data]
        if op['op']=='formula':
            expr=excel.validate_formula(op['formula'])
            assert rest==[dict(op='verify',sheet='Sheet1',range=op['range'])]
            if app:
                target=app.Worksheets(1)
                excel.write_values(target,'A1',source['values'])
                excel.execute(app,app.Application,op,'excel2010',[])
                target.Calculate()
                observed=[r[0] for r in excel.matrix(target.Range(op['range']))]
                equal(observed,read_check(expected.split('≈ ')[1]))
                totals['Excel results']+=1
            totals['formulas']+=1
        elif op['op']=='pivot':
            assert set(op['rows']+op.get('columns',[]))<=set(head)
            assert op['source_range']=='A1:D9'
            for v in op['values']:
                assert v['aggregate'] in excel.AGGREGATES and v['field'] in head
                assert v.get('show_as','normal') in excel_objects.CALC
            if app and (totals['pivot specs']<11 or '--all-pivots' in sys.argv):
                # Separate book for each fixture to avoid stale caches/AutoSort.
                book=app.Application.Workbooks.Add(-4167)
                try:
                    book.Worksheets(1).Name='Sheet1'
                    excel.write_values(book.Worksheets(1),'A1',source['values'])
                    result=excel.execute(book,app.Application,op,'excel2010',[])
                    assert result['native'] and result['name']==op['name']
                    totals['Excel pivots']+=1
                finally:
                    book.Close(False)
            totals['pivot specs']+=1
        elif op['op']=='transform':
            _,values=excel.transform(head,headers,op)
            equal(values,read_check(expected.split('rows to ')[1]))
            totals['transforms']+=1
        else:
            raise ValueError(op)
    else:
        assert sample['kind']=='chart'
        payload=sample['parameters']
        assert 1<=len(payload['categories'])<=256
        assert 1<=len(payload['series'])<=8
        assert all(len(s['values'])==len(payload['categories']) for s in payload['series'])
        if payload['type']=='combo':
            assert len(payload['series'])>=2
        if payload['type']=='scatter':
            assert all(type(x) in (float,int) for x in payload['categories'])
        if payload['type']=='pie':
            assert len(payload['series'])==1
        totals['Word chart specs']+=1


def run():
    with tempfile.TemporaryDirectory() as folder, (excel.application() if use_native else nullcontext()) as app:
        wid=uuid.uuid4().hex
        os.environ['PAGEPILOT_WORKSPACES']=folder
        (Path(folder)/(wid+'.json')).write_text(json.dumps(dict(id=wid,sources=[])),encoding='utf8')
        book=None
        try:
            if app:
                book=app.Workbooks.Add(-4167)
                book.Worksheets(1).Name='Sheet1'
            for kind,line in guide['articles']():
                alias,names,body=line.decode().split('|')
                short,detail,_=body.split('\t')
                if kind!='case':
                    continue
                if not detail.startswith('Fictional example '):
                    try:
                        composition(detail,app)
                    except Exception:
                        print('FAIL',alias,detail,flush=True)
                        raise
                    continue
                if '--composition-only' in sys.argv:
                    continue
                encoded,expected=detail.removeprefix('Fictional example ').split(' Expected check — ')
                try:
                    check(names.split()[0],json.loads(encoded),expected,book,wid)
                except Exception:
                    print('FAIL',alias,encoded,expected,flush=True)
                    raise
        finally:
            if book is not None:
                book.Close(False)
    if '--composition-only' not in sys.argv:
        assert totals['offline papers']>=500 and totals['formulas']>=600
    assert totals['report fragments']==768 and totals['layout fragments']==168
    if use_native:
        assert totals['Excel PivotCharts']==totals['Excel combo charts']==32
    print('PASS',dict(totals))


if __name__=='__main__':
    run()

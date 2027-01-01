"""Private synthetic document controlled only by WordCorrections.exe --compose."""
import os,sys,json,zipfile,io
from pathlib import Path
from lxml import etree as ET
from openpyxl import load_workbook
root=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root/'tests'))
from mcp_client import Client
qa=Path(os.environ['PP_PROOF'])
assert qa.parent==root/'.temp' and qa.name.startswith('word-corrections-')
file=qa/'proof.docx'
client=Client(root/'dist',dict(pipe=os.environ['PAGEPILOT_PIPE'],token=os.environ['PAGEPILOT_TOKEN']))
def call(name,fail=False,**args):
 r=client.call(name,args)
 if fail:
  assert r.get('isError') and '[PP_NO_COMMIT]' in str(r),r
  print('PASS rejected before mutation',name)
  return
 assert not r.get('isError'),r
 v=json.loads(r['content'][0]['text'])
 assert 'error' not in v and v.get('status') not in ['not_applied','recovery_required'],v
 if name in ['word_live_insert_paragraphs','word_live_add_table','word_live_format_table'] or name.endswith('_layout'):
  assert v['verified'] is True and v['operation']==name and v['count']>0 and Path(v['backup']).is_file(),v
 print('PASS',name,args.get('kind',''))
 return v
def context():
 d=call('pagepilot_context')['document']
 assert Path(d['path'])==file
 return d
def objects(kind,**kwargs):return call('pagepilot_objects',kind=kind,document=str(file),**kwargs)['objects']
merged='--merged' in sys.argv
def drawing():
 schema=call('pagepilot_objects',kind='schema',document=str(file))
 assert 'vector' in schema['createKinds'] and 'smartart' in schema['createKinds'] and 'drawing' in schema
 def figure(title,kind,params,fail=False):
  paras=context()['paragraphs']
  idx=next(i for i,p in enumerate(paras) if p['text'].strip()==title)
  start=paras[idx+1]['start']
  return call('pagepilot_object_create',fail,document=str(file),scope=dict(start=start,end=start),kind=kind,parameters=params)
 figure('版面配色与线条','vector',dict(width=320,height=90,items=[dict(type='path',points=[[1,2],[22,1200]])]),True)
 figure('版面配色与线条','vector',dict(width=320,height=90,items=[dict(type='ellipse',x=1,y=1,width=32,height=26,style={'unknown_style':42})]),True)
 parts=[]
 for i,(text,fg,bg) in enumerate([('正文','134075','D6E9FF'),('注释','006C69','B5F3E1'),('重点','894D0C','FFDB9C')]):
  left=5+i*142
  style=dict(fill=dict(kind='linear',angle=20,stops=[dict(at=0,color='FFFFFF'),dict(at=.65,color=bg),dict(at=1,color=bg)]),stroke=fg,weight=.8,bold=True,size=12,color=fg,east_asia='微软雅黑')
  parts.append(dict(type='roundRect',x=left,y=4,width=125,height=34,text=text,style=style))
  parts.append(dict(type='path',points=[[left,63],[left+30,34,left+82,83,left+125,54]],style=dict(stroke=fg,weight=1.9,dash=['solid','dash','dot'][i])))
 figure('版面配色与线条','vector',dict(width=420,height=84,items=parts))
 figure('审校流程','flowchart',dict(mermaid='flowchart TD; A{审校通过} -->|是| B[确认终稿]; A -->|否| C[退回修改]; B --> D(发布归档); C --> E(重新送审)',node_style={'east_asia':'微软雅黑','size':11}))
 figure('编辑团队','smartart',dict(layout='hierarchy',nodes=['主编',dict(text='文字编辑',level=2),dict(text='美术编辑',level=2),dict(text='校对',level=2)]))
 art=objects('smartart')[0]
 assert art['properties']['nodeCount']==4
 inline=objects('inline')[0]
 call('pagepilot_object_edit',document=str(file),handle=inline['handle'],operation='set',properties={'LockAspectRatio':0})
 inline=objects('inline')[0]
 call('pagepilot_object_edit',document=str(file),handle=inline['handle'],operation='set',properties={'Width':440,'Height':112})
 visible=objects('shape')
 assert sorted(item['properties']['itemCount'] for item in visible)==[6,11]
 call('word_live_save',filename=str(file))
 with zipfile.ZipFile(file) as z:
  xml=ET.fromstring(z.read('word/document.xml'))
  assert any(f.startswith('word/diagrams/data') for f in z.namelist())
  for name,n in [('wpc',2),('stCxn',4),('endCxn',4),('gradFill',3),('cubicBezTo',3)]:
   assert len(xml.xpath(f'//*[local-name()="{name}"]'))>=n,name
 print('PASS DrawingML gradient, cubic paths, connectors and SmartArt')

def repair_suite():
 # A private copy of the already completed report, not a new model run.
 from docx import Document
 def contents():
  d=Document(file)
  return [p.text for p in d.paragraphs],[[[c.text for c in r.cells] for r in t.rows] for t in d.tables],len(d.inline_shapes)
 original=contents()
 assert len(original[1])==4 and original[2]==1
 for i,n in enumerate([128,28,35,96],1):
  receipt=call('pagepilot_table_layout',document=str(file),table_index=i,reset_body=True,repeat_header=True,keep_rows=True)
  assert receipt['body_cells']==n and min(receipt['column_widths'])>=34
 # The original fallback also left non-heading body prose styled as
 # Heading 1. Match only known paragraphs outside this fixture's tables.
 paragraphs=call('pagepilot_context',count=500,max_chars=60000)['document']['paragraphs']
 assert len(original[0])==32
 def body_index(i):
  # Match the local fixture without putting its business text in the repo.
  text=original[0][i-1]
  matches=[p['index'] for p in paragraphs if p['text'].rstrip('\r')==text]
  assert text and len(matches)==1,i
  return matches[0]
 for i in (14,15,17,19,23,26,28,30,31,32):
  call('word_live_format_text',start_paragraph=body_index(i),style_name='Normal')
 for p in paragraphs:
  if p['level']==1 and p['text']=='\r':
   call('word_live_format_text',start_paragraph=p['index'],style_name='Normal',font_size=3)
 call('word_live_format_text',start_paragraph=2,style_name='Normal',paragraph_alignment='center')
 for i in (3,7,13,16,22,25,29):
  call('pagepilot_text_layout',document=str(file),start=body_index(i),font_size_pt=15,
       line_spacing='at_least 20pt',space_before='10pt',space_after='5pt',keep_with_next=True)
 for i in (14,15,19,26,30):
  call('pagepilot_text_layout',document=str(file),start=body_index(i),keep_together=True,keep_with_next=i in (14,26))
 call('pagepilot_text_layout',document=str(file),start=1,font_size_pt=16,line_spacing='at_least 22pt',space_after='6pt',alignment='center')
 call('word_live_format_text',start_paragraph=body_index(21),style_name='Caption')
 call('word_live_save',filename=str(file))
 assert context()['saved'] and contents()==original
 call('pagepilot_export_pdf',document=str(file))
 print('PASS full Suite1 paragraph and table texts, chart count, save and PDF')

def table_suite():
 # Optionally replay the exact 287 cell values. Never open or write the
 # original document. The standalone regression uses the same dimensions.
 from docx import Document
 sizes=[(16,8),(4,7),(5,7),(16,6)]
 source=os.environ.get('PP_VNC_DELIVERABLES')
 if source:
  with zipfile.ZipFile(source) as z:
   ref=Document(io.BytesIO(z.read('Suite1_Reg_Reconciliation.docx')))
  grids=[[[cell.text for cell in row.cells] for row in table.rows] for table in ref.tables]
  assert [(len(g),len(g[0])) for g in grids]==sizes
 else:
  grids=[[['项目'+str(i) if j==0 else '请复核本行字段和口径' if j==cols-1 else '12,345.67'
           for j in range(cols)] for i in range(rows)] for rows,cols in sizes]
 insert='word_live_insert_paragraphs'
 fmt='word_live_format_text'
 call(insert,paragraphs=['对账核验'],position='end')
 call(fmt,True,start_paragraph=1,style_name='Unknown style 99887',bold=True)
 result=call(fmt,start_paragraph=1,style_name='Heading 1',paragraph_alignment='center')
 assert result['verified'] and result['revision']==context()['revision']
 call(fmt,start=0,end=2,bold=True,font_color='#104080',font_size=14)
 call('word_live_save',filename=str(file))
 assert context()['saved']
 for i,data in enumerate(grids,1):
  call(insert,paragraphs=['核对表 '+str(i)],style='标题 2',position='end')
  table=call('word_live_add_table',data=data)
  call(fmt,True,start=table['start'],end=table['start']+1,style_name='Heading 1')
  call('word_live_format_table',table_index=i,cell_bold=[[1,0,True]])
  call('pagepilot_table_layout',document=str(file),table_index=i,repeat_header=True)
  call(insert,paragraphs=['表后正文 '+str(i)],position='end')
 call(insert,paragraphs=['Final after second save'],position='end')
 assert not context()['saved']
 result=call('pagepilot_export_pdf',document=str(file))
 assert Path(result['path']).is_file()
 call('word_live_save',filename=str(file))
 assert context()['saved']
 output=Document(file)
 for table,grid in zip(output.tables,grids,strict=True):
  assert [[c.text for c in row.cells] for row in table.rows]==grid
  assert all(p.style.style_id==output.styles['Normal'].style_id for row in table.rows for c in row.cells for p in c.paragraphs)
 print('PASS localized styles, exact cell readback, table boundary, PDF and save/edit/save')
 previous=file.read_bytes()
 call('word_live_save',True,save_as=str(file))
 call('word_live_save',True,save_as='unknown.bad')
 copy=qa/'other.docx'
 receipt=call('word_live_save',save_as=copy.name)
 assert receipt['verified'] and receipt['saved'] and Path(receipt['path'])==copy
 assert Path(call('pagepilot_context')['document']['path'])==copy
 call(insert,paragraphs=['Save As follow-up'],position='end')
 receipt=call('word_live_save')
 assert receipt['saved'] and Path(receipt['path'])==copy and file.read_bytes()==previous
 assert any('Save As follow-up' in p.text for p in Document(copy).paragraphs)
 print('PASS save as, rebind, edit, save, original unchanged')

def batch_suite():
 from docx import Document
 inputs=[]
 for i in range(1,13):
  source=qa/f'{i:02}.docx'
  d=Document()
  d.add_heading(f'Source {i:02}',level=1)
  d.add_paragraph('Body '+str(i))
  d.save(source)
  inputs.append(str(source))
 target=qa/'combined.docx'
 args=dict(target_filename=str(target),source_filenames=inputs)
 result=call('merge_documents',**args)
 assert result['verified'] and result['count']==12 and result['audit']['orderedBody']
 assert [p.text for p in Document(target).paragraphs if p.text.startswith('Source ')]==[f'Source {i:02}' for i in range(1,13)]
 call('merge_documents',True,**args)
 insert='word_live_insert_paragraphs'
 call(insert,True,filename=str(qa/'unrelated'/file.name),paragraphs=['Do not redirect'],position='end')
 call(insert,True,paragraphs=['Ambiguous'],position='end',target_paragraph_index=0)
 call(insert,True,paragraphs=['Invalid'],position='end',style='No such style 198')
 call(insert,True,paragraphs=['Split\rparagraph'],position='end')
 expected=['Title','Subtitle']
 for label in expected:
  call(insert,filename=file.name,style=label,paragraphs=[label],position='end')
 for i in range(1,18):
  title=f'第 {i} 章'
  items=[f'批次 {i} 甲',f'批次 {i} 乙']
  call(insert,position='end',paragraphs=[title],style='Heading 1')
  call(insert,filename=str(file),paragraphs=items,target_paragraph_index=len(expected),style='Normal')
  expected.extend([title,*items])
 assert [p['text'].rstrip('\r') for p in context()['paragraphs']]==expected
 call('word_live_save',filename=str(file))
 assert [p.text for p in Document(file).paragraphs]==expected
 print('PASS 36 insertions, 53 ordered paragraphs, 12 sources, 17 chapters')

def stress_suite():
 n,points=(16,1024) if os.getenv('PAGEPILOT_TEST_WIDE_CHART')=='1' else (8,256)
 cats=[f'{i:04d} 组 & <A>' for i in range(points)]
 series=[dict(name=f'Team {j}',values=[i+j/10 for i in range(points)]) for j in range(1,n+1)]
 call('pagepilot_object_create',document=str(file),kind='chart',scope=dict(start=3,end=3),
      parameters=dict(type='column',categories=cats,series=series,title=f'Stress {n} × {points}',y_axis=dict(title='Units')))
 for j in range(1,n+1):
  values=[-i*j/10 for i in range(points)]
  series[j-1]=dict(name=f'系列 {j} & <{j}>',values=values)
  if '--burst' in sys.argv:continue
  item=objects('chart',count=1)[0]
  call('pagepilot_object_edit',document=str(file),handle=item['handle'],operation='series_set',parameters=dict(
       index=j,categories=cats,**series[j-1]))
 if '--burst' in sys.argv:
  item=objects('chart',count=1)[0]
  changes=[dict(index=i,**s) for i,s in enumerate(series,1)]
  call('pagepilot_object_edit',document=str(file),handle=item['handle'],operation='series_set',
       parameters=dict(categories=cats,series=changes[::-1]))
 after=objects('chart',count=1)[0]['properties']
 assert after['y_axis']['title']=='Units'
 for s,expected in zip(after['series'],series,strict=True):
  assert s['name']==expected['name'] and s['values']==expected['values'] and s['categories']==cats
 call('word_live_save',filename=str(file))
 with zipfile.ZipFile(file) as z:
  sheet=load_workbook(io.BytesIO(z.read(next(p for p in z.namelist() if p.endswith('.xlsx'))))).active
  rows=list(sheet.values)
  assert rows[0]==(None,*(s['name'] for s in series))
  assert rows[1:]==[(cat,*(s['values'][i] for s in series)) for i,cat in enumerate(cats)]
 print('PASS all',n*points,'edited worksheet values, names, categories and Word series')

def reopened_suite():
 row=objects('chart',count=1)[0]
 args=dict(document=str(file),handle=row['handle'],operation='series_set')
 call('pagepilot_object_edit',True,**args,parameters=dict(index=1,values=[3,4],categories=['x','y']))
 call('pagepilot_object_edit',**args,parameters=dict(categories=['A','B','C','D'],series=[
  dict(index=2,name='Reopened B',values=[1,2,3,4]),
  dict(index=1,name='Reopened A',values=[4,3,2,1],data_labels=True,label_position='outside_end')]))
 after=objects('chart',count=1)[0]['properties']
 assert after['series'][0]['label_position']=='outside_end' and after['series'][1]['values']==[1,2,3,4],after
 assert after['y_axis']['max']==8 and after['x_axis']['title']=='Market'
 args['handle']=objects('chart',count=1)[0]['handle']
 call('pagepilot_object_edit',**args,parameters=dict(index=3,name='New C',values=[5,6,7,8],categories=['A','B','C','D']))
 call('word_live_save')
 with zipfile.ZipFile(file) as z:
  tabs=[load_workbook(io.BytesIO(z.read(n)),read_only=True) for n in z.namelist() if n.endswith('.xlsx')]
  assert len(tabs)==10
  assert any(list(w.active.values)==[(None,'Reopened A','Reopened B','New C'),('A',4,1,5),('B',3,2,6),('C',2,3,7),('D',1,4,8)] for w in tabs)
 print('PASS reopened chart retained axes, updated data labels, cache and embedded sheet')

def charts_suite():
 expanded=os.getenv('PAGEPILOT_TEST_CHART_EDITS')=='1'
 schema=call('pagepilot_objects',kind='schema',document=str(file))['chart']
 props=call('pagepilot_objects',kind='chart_schema',document=str(file))['properties']
 assert 'GapWidth' in props['group'] and 'Formula' not in props['series']
 kinds=['column','line','bar','pie','stacked_column','stacked_bar','doughnut','scatter','area','combo']
 assert set(kinds)<=set(schema['types'])
 def chart():
  item=objects('chart',start=i,count=1)[0]
  assert item['index']==i
  return item
 def edit(op,fail=False,**params):
  return call('pagepilot_object_edit',fail,document=str(file),handle=chart()['handle'],operation=op,parameters=params)
 for i,kind in enumerate(kinds,1):
  cats=[1.5,3,8] if kind=='scatter' else ['China','UK','US']
  series=[dict(name='A',values=[4.5,1.5,3.2])]
  if kind not in ('pie','doughnut'):series.append(dict(name='B',values=[4,3,1]))
  params=dict(type=kind,title=kind,categories=cats,series=series)
  if kind in ('pie','doughnut'):params.update(percentage=True,label_format='0%')
  if kind=='combo':params.update(secondary_y_axis=dict(title='Rate',min=0,max=10))
  if kind=='line':params.update(y_axis=dict(gridlines=True),data_labels=True,legend_position='top')
  if kind=='scatter':params.update(x_axis=dict(min=0,max=9))
  at=context()['paragraphs'][-1]['end']-1
  create=dict(document=str(file),kind='chart',scope=dict(start=at,end=at))
  if kind=='column':
   for bad in [dict(type='scatter'),dict(y_axis=dict(min=8,max=2)),dict(type='combo',series=series[:1]),
               dict(type='pie'),dict(percentage=True),dict(series=[dict(name='=A1',values=[1,2,3])])]:
    call('pagepilot_object_create',True,parameters={**params,**bad},**create)
  print('Creating',kind)
  call('pagepilot_object_create',parameters=params,**create)
  item=chart()
  print('Chart',i,str(item['properties'])[:730])
  if kind=='column':
   edit('chart_format',True,y_axis=dict(min=8,max=2))
   edit('chart_format',True,properties={'series:1':{'Formula':'=bad'}})
   edit('series_style',True,index=1,fill_color='red')
   edit('series_set',True,index=2,values=[1,3],categories=cats)
   if expanded:
    invalid=dict(index=1,name='New',values=[1,2,3])
    for items in [[invalid,invalid],[invalid,dict(invalid,index=2,name='=A1')],[dict(invalid,values=[7])],[]]:
     edit('series_set',True,series=items,categories=cats)
    edit('series_set',True,series=[invalid],categories=['A','B','C'])
   edit('chart_format',title='GDP 2023-24',legend_position='bottom',chart_style=2,x_axis=dict(title='Market'),
        y_axis=dict(min=0,max=8,major_unit=2,title='GDP (%)',gridlines=True,number_format='0.0'),
        series=[dict(index=1,fill_color='#207C64',data_labels=True,label_format='0.00')])
   call('pagepilot_object_edit',True,document=str(file),handle=item['handle'],operation='series_delete',parameters=dict(index=1))
   edit('series_style',index=2,fill_color='3961BB',line_color='305492',data_labels=True)
   changes={'group:1':{'GapWidth':76},'title':{'Font.Size':16},'point:1:2':{'Format.Fill.ForeColor.RGB':'#B46310'}}
   edit('chart_format',properties=changes)
   readback=objects('chart',count=1,scope={'chart_properties':{k:list(v) for k,v in changes.items()}})[0]['properties']['chart_properties']
   assert readback['group:1']['GapWidth']==76 and readback['title']['Font.Size']==16
   assert readback['point:1:2']['Format.Fill.ForeColor.RGB']==0x1063B4
   for j,name,values in [(1,'A2',[5.2,2,3.1]),(2,'B2',[5,1.1,2.7])]:
    edit('series_set',index=j,name=name,values=values,categories=cats)
    after=chart()['properties']
    s=after['series'][j-1]
    print('After edit',after)
    assert s['name']==name and s['values']==values and s['data_labels']
    assert after['y_axis']['max']==8 and after['x_axis']['title']=='Market'
    assert after['series'][0]['fill_color']=='#207C64' and after['series'][1]['line_color']=='#305492'
    if expanded:
     detail=objects('chart',count=1,scope={'chart_properties':{k:list(v) for k,v in changes.items()}})[0]['properties']['chart_properties']
     assert detail==readback,(detail,readback)
    assert objects('inline') and objects('range')
   call('word_live_save',filename=str(file))
   with zipfile.ZipFile(file) as z:
    sheet=load_workbook(io.BytesIO(z.read(next(p for p in z.namelist() if p.endswith('.xlsx'))))).active
    assert list(sheet.values)[:4]==[(None,'A2','B2'),('China',5.2,5),('UK',2,1.1),('US',3.1,2.7)],list(sheet.values)
  elif expanded:
   labels=[0.25,3.5,7.75] if kind=='scatter' else ['一','二 & 三','<Q4>']
   changes=[dict(index=j,name=f'项目 {j}',values=[j/10,2,4.5]) for j in range(1,len(series)+1)]
   edit('series_set',series=changes,categories=labels)
   after=chart()['properties']
   for s,expected in zip(after['series'],changes,strict=True):
    assert s['name']==expected['name'] and s['categories']==labels and s['values']==expected['values'],s
   if kind=='combo':assert after['series'][-1]['axis_group']==2 and after['secondary_y_axis']['max']==10
  call('word_live_insert_paragraphs',position='end',paragraphs=[f'Figure {i} {kind}'],style='Caption')
  if i<10:call('word_live_insert_paragraphs',position='end',paragraphs=[''])
 assert len(objects('chart'))==10
 call('word_live_save',filename=str(file))
 pdf=Path(call('pagepilot_export_pdf',document=str(file))['path'])
 assert pdf.stat().st_size>10000
 with zipfile.ZipFile(file) as z:
  xml=[ET.fromstring(z.read(f'word/charts/chart{i}.xml')) for i in range(1,11)]
  def nodes(i,name):return xml[i-1].xpath('//*[local-name()=$n]',n=name)
  for i,name in enumerate(['bar','line','bar','pie','bar','bar','doughnut','scatter','area','bar'],1):
   assert nodes(i,name+'Chart'),(i,name)
  assert all(nodes(i,'grouping')[0].get('val')=='stacked' for i in [5,6])
  assert nodes(10,'lineChart') and len(nodes(10,'valAx'))==2
  assert nodes(1,'max')[0].get('val')=='8' and nodes(1,'min')[0].get('val')=='0'
  assert all(any(n.get('val')=='1' for n in nodes(i,'showPercent')) for i in (4,7))
  assert nodes(1,'dLbls') and nodes(1,'majorGridlines')
  assert len([p for p in z.namelist() if p.endswith('.xlsx')])==10
 print('PASS native chart XML, ten embedded sheets, captions and PDF')

try:
 context()
 if os.getenv('PAGEPILOT_TEST_LARGE')=='1':
  for i in range(1,9):
   if i%2:
    view=os.getenv('PAGEPILOT_TEST_VIEW')=='1'
    row=objects('paragraph',start=i,count=1,scope={'include_handles':False} if view else {})[0]
    assert bool(row['handle'])!=view
    assert row['properties']['Range.Text'].startswith(f'Record {i} ')
   if os.getenv('PAGEPILOT_TEST_COMPOSE_BATCH')!='1':
    call('word_live_insert_paragraphs',position='end',paragraphs=[f'line-{i}'])
  if os.getenv('PAGEPILOT_TEST_COMPOSE_BATCH')=='1':
   call('word_live_insert_paragraphs',position='end',paragraphs=[f'line-{i}' for i in range(1,9)])
  call('word_live_save',filename=str(file))
  sys.exit(0)
 if '--stress' in sys.argv:
  stress_suite()
  sys.exit(0)
 if '--reopen' in sys.argv:
  reopened_suite()
  sys.exit(0)
 if '--charts' in sys.argv:
  charts_suite()
  sys.exit(0)
 if '--repair' in sys.argv:
  repair_suite()
  sys.exit(0)
 if '--tables' in sys.argv:
  table_suite()
  sys.exit(0)
 if '--batch' in sys.argv:
  batch_suite()
  sys.exit(0)
 if '--draw' in sys.argv:
  drawing()
  sys.exit(0)
 if merged:
  assert len(objects('cell',start=201,count=50))==48
  assert len(objects('table'))==1
  edges=[o['properties']['edge'] for o in objects('border',scope={'table':1,'cell':1})]
  assert len(edges)>=6 and sorted(set(edges),reverse=True)==edges and {-1,-3,-7}<=set(edges)
  fail=dict(document=str(file),table_index=1)
  call('pagepilot_table_layout',True,**fail,formulas=[dict(row=3,col=2,formula='=SUM(ABOVE)')])
  call('word_live_format_table',True,column_widths=[100,90])
  call('word_live_format_table',table_index=1,cell_bold=[[1,0,True]],cell_shading=[[1,0,'#DDDDDD']],cell_alignment=[[0,0,'center']])
  call('pagepilot_table_layout',document=str(file),header_rows=2,keep_rows=True,three_line=True,repeat_header=True,diagonal=[1,1],
       formulas=[dict(row=5,col=2,formula='=AVERAGE(ABOVE)')])
 else:
  def insert(index,pos,items):call('word_live_insert_paragraphs',paragraphs=items,target_paragraph_index=index,position=pos)
  insert(0,'after',['One','Three','Tail'])
  insert(1,'before',['Two'])
  insert(0,'before',['Heading'])
  insert(4,'after',['After','Final'])
  assert [p['text'].rstrip('\r') for p in context()['paragraphs']]==['Heading','One','Two','Three','Tail','After','Final']
  call('pagepilot_text_layout',document=str(file),start=2,end=4,first_line_chars=2,east_asia='宋体',ascii='Times New Roman',different_first_page=True)
  def layout(i,fail=False,**args):
   return call('pagepilot_text_layout',fail,document=str(file),start=i,**args)
  layout(1,True,first_line='2ch',first_line_chars=2)
  layout(1,True,left_indent='4cm',space_after='1.5x')
  layout(1,True,line_spacing='exact 1.5x')
  layout(1,True,line_spacing='twenty')
  layout(1,True,letter_spacing='2line')
  layout(1,True,first_line='2ch',line_spacing='13')
  layout(1,True,space_after='8pt',line_space='1.5x')
  layout(1,True,alignment='',first_line='-2ch',hanging_chars='2')
  layout(1,alignment='center',font_size_pt=16,keep_with_next=True,space_before='auto',space_after='6pt',line_spacing='single')
  layout(2,end=3,left_indent='1.5ch',right_indent='0.5ch',line_spacing='1.25x',space_before='0.5line',space_after='1行',
         letter_spacing='0.5pt',snap_to_grid=False,alignment='justify',keep_together=True,widow_control=True)
  # Switch character/line units to lengths. Old relative values must not win.
  layout(3,first_line='0.5in',left_indent='1.27cm',right_indent='2.54mm',line_spacing='exact 20pt',space_before='3磅',space_after='6pt')
  layout(4,first_line='-1.5字符',left_indent='1.5ch',line_spacing='at_least 18pt',space_before='0pt',letter_spacing='-0.25pt')
  layout(5,first_line='2.25ch',line_spacing='1.5x',space_after='auto',alignment='right')
  layout(6,left_indent='1.27cm',first_line='-0.5cm',letter_spacing='-0.2pt',line_spacing='at_least 18pt')
  layout(6,left_indent='3ch',first_line='-2ch',letter_spacing='normal',line_spacing='double',page_break_before=False,snap_to_grid=True)
  layout(7,left_indent='0.75cm',right_indent='2mm',first_line='4mm',space_after='0.5line',alignment=None)
  layout(7,line_spacing='1.15倍',space_before='0.75line',space_after='0')
  assert [p['text'].rstrip('\r') for p in context()['paragraphs']]==['Heading','One','Two','Three','Tail','After','Final']
  call('word_live_add_table',True,rows=1,cols=1,data=[['overflow','x']])
  call('word_live_add_table',data=[['Group','Order'],['A',13],['B',17]])
  call('word_live_format_table',True,table_index=3,border_style='single')
  call('word_live_format_table',table_index=1,border_style='single',table_alignment='center',cell_bold=[[1,1,True]])
  def figure(kind,p,fail=False):
   anchor=context()['paragraphs'][5]['start']
   return call('pagepilot_object_create',fail,document=str(file),kind=kind,scope=dict(start=anchor,end=anchor),parameters=p)
  figure('flowchart',dict(mermaid='flowchart TD; A --> A'),True)
  figure('flowchart',dict(mermaid='flowchart TD; A[Prepare] --> B[Review] --> C[Submit] --> D[Verify] --> E[Close]'))
  figure('chart',dict(type='line',title='Sales',categories=['=1+1'],series=[dict(name='Test',values=[1])]),True)
  figure('chart',dict(type='line',title='Sales',categories=['2025','2026'],series=[dict(name='Team',values=[50,72])]))
  assert len(objects('chart'))==1
  pdf=Path(call('pagepilot_export_pdf',document=str(file))['path'])
  assert pdf.is_file() and pdf.read_bytes().startswith(b'%PDF-')
 assert not context()['saved']
 call('word_live_save',filename=str(file))
 with zipfile.ZipFile(file) as z:
  xml=ET.fromstring(z.read('word/document.xml'))
  ns=xml.nsmap
  def seen(xpath):return xml.xpath(xpath,namespaces=ns)
  if merged:
   for name in ['tblHeader','cantSplit','gridSpan','vMerge','tl2br','instrText']:print(name,len(seen('//w:'+name)))
   assert len(seen('//w:tblHeader'))==2 and len(seen('//w:cantSplit'))==50
   assert seen('//w:gridSpan') and seen('//w:vMerge') and seen('//w:tl2br')
   assert 'AVERAGE' in str(seen('//w:instrText/text()'))
   for side,size in [('top','12'),('bottom','12'),('bottom','6')]:assert seen(f'//w:{side}[@w:sz="{size}"]')
  else:
   assert seen('//w:ind[@w:firstLineChars="200"]') and seen('//w:titlePg')
   assert seen('//w:rFonts[@w:ascii="Times New Roman" and @w:eastAsia="宋体"]')
   def attr(i,tag,key):
    # A drawing can add its own anchor paragraph between the edited ones.
    name=['Heading','One','Two','Three','Tail','After','Final'][i-1]
    e=seen(f'/w:document/w:body/w:p[w:r/w:t="{name}"]/w:pPr/w:{tag}/@w:{key}')
    return e[0] if e else None
   assert attr(1,'jc','val')=='center' and attr(1,'spacing','beforeAutospacing')=='1'
   assert attr(2,'ind','leftChars')=='150' and attr(2,'ind','rightChars')=='50'
   assert attr(2,'spacing','beforeLines')=='50' and attr(2,'spacing','afterLines')=='100'
   # Some Word templates inherit justification directly from the Normal style.
   assert attr(2,'snapToGrid','val')=='0'
   assert attr(5,'jc','val')=='right'
   assert attr(3,'ind','left')=='720' and attr(3,'ind','right')=='144' and attr(3,'ind','firstLine')=='720'
   assert not attr(3,'ind','firstLineChars') and not attr(3,'spacing','beforeLines')
   assert attr(3,'spacing','before')=='60' and attr(3,'spacing','after')=='120'
   assert attr(6,'ind','hangingChars')=='200' and attr(6,'ind','leftChars')=='300'
   assert attr(7,'ind','firstLine')=='227' and attr(7,'ind','right')=='113'
   assert attr(4,'ind','hangingChars')=='150' and attr(5,'ind','firstLineChars')=='225'
   assert attr(5,'spacing','afterAutospacing')=='1' and attr(7,'spacing','beforeLines')=='75'
   for i,n,rule in [(2,300,'auto'),(3,400,'exact'),(4,360,'atLeast'),(5,360,'auto'),(6,480,'auto'),(7,276,'auto')]:
    assert attr(i,'spacing','line')==str(n) and attr(i,'spacing','lineRule')==rule,i
   assert seen('//w:rPr/w:spacing[@w:val="10"]') and seen('//w:rPr/w:spacing[@w:val="-5"]')
   print('PASS Word spacing, indentation, mixed units, auto, negative tracking and pagination')
   sheet=load_workbook(io.BytesIO(z.read(next(p for p in z.namelist() if p.endswith('.xlsx'))))).active
   assert [sheet['B2'].value,sheet['B3'].value]==[50,72]
   assert len(seen('//*[local-name()="tailEnd" or local-name()="headEnd"]'))>=4
 print('PASS ZIP readback')
finally:client.close()

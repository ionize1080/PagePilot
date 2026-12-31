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

try:
 context()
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

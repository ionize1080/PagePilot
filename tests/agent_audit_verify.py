"""Verify a synthetic run independently and replay the saved notes via report layout."""
import os, shutil, sys, json, hashlib
from pathlib import Path
from openpyxl import load_workbook
from docx import Document
root=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root/'bridge'))
from workspace_artifacts import artifact

base=root/'.temp/word-qa'
work=base/'profile/Workspaces'
os.environ['PAGEPILOT_WORKSPACES']=str(work)
truth=json.loads((base/'audit-proof.json').read_text())
for name,h in truth['hashes'].items():
    assert hashlib.sha256((base/'challenge'/name).read_bytes()).hexdigest()==h
states=[json.loads(p.read_text(encoding='utf-8')) for p in (work/'.tasks').glob('*.json')]
s=next(x for x in states if x['status']=='done' and x.get('outputs') and '极地' in x['outputs'][0]['name'])
wid=s['workspace']
assert len(s['updates'])==2 and all(u['delivered']>u['at'] for u in s['updates'])
assert s['images'] and s['meter']['main']['reported']==s['steps']
paper=work/'results'/wid/next(c['name'] for c in s['actions'] if c.get('file_id','').startswith('results:'))
raw=work/'documents'/wid/s['outputs'][0]['name']
formulas=load_workbook(paper)
cached=load_workbook(paper,data_only=True)
src=load_workbook(base/'challenge/Supply.xlsm',data_only=True)
for name in src.sheetnames:
    assert list(cached[name].values)==list(src[name].values)
    assert not any(c.data_type=='f' for row in formulas[name] for c in row)
log=[r for r in list(src['Log'].values)[1:]]
void=[r[3] for r in log if r[2]=='VOID']
assert len(void)==10 and sum(void)==495
expected=[truth['units']['East'],truth['fees']['East'],truth['units']['West'],truth['fees']['West'],truth['total'],truth['difference'],sum(void)]
for i,value in enumerate(expected,2):
    assert cached['Summary'][f'B{i}'].value==value
    assert formulas['Summary'][f'B{i}'].data_type=='f'
ff=[c.value for sheet in formulas for row in sheet for c in row if c.data_type=='f']
assert all(any(t in expr for expr in ff) for t in ['SUMIFS','Corrections!','VLOOKUP','Calc!'])
assert not any(c.data_type=='e' for sheet in cached for row in sheet for c in row)
def verify_doc(f):
    doc=Document(f)
    text='\n'.join(p.text for p in doc.paragraphs)
    assert all(t in text for t in ['极地两站结算复核','ORBIT-621','SNOW-827','R2-scan.pdf','R1.txt','rules.ppsx','correction.docx','VOID','Summary','Calc',paper.name])
    for n in expected: assert str(n) in text.replace(',','')
    assert '排除项' in text[-550:]
    return doc,text
d,body=verify_doc(raw)
notes={n['key']:n['text'] for n in s['notes']}
parts=[dict(kind='note',text=notes[k[5:]]) for k in s['outputs'][0]['partsFrom']]
result=artifact(wid,'publish',title=d.paragraphs[0].text,parts=parts,layout='report')
new=work/'documents'/wid/result['name']
doc,styled=verify_doc(new)
assert body.replace('《极地两站结算复核》\n','',1)==styled
assert len([p for p in doc.paragraphs if p.style.name=='Heading 1'])==7
assert len([p for p in doc.paragraphs if p.style.name=='Title'])==1
data={k:s[k] for k in ('steps','compactions','pruned','workerCalls','images','meter','updates','views')}
data.update(model='qwen3.8-flash',original=raw.name,layoutReplay=new.name,workbook=paper.name,
    sheets=formulas.sheetnames,formulas=len(ff),summaryB2toB8=expected,unchangedInputs=truth['hashes'],
    reportHeadings=7,reportParagraphs=len(doc.paragraphs))
print('PASS independent XLSM/XLSX and original DOCX verification + report replay',len(ff),expected,len(doc.paragraphs))
if len(sys.argv)>1:
    out=Path(sys.argv[1])
    assert out.is_dir()
    for p in [paper,raw,new]:shutil.copyfile(p,out/p.name)
    (out/'Word-Excel-15-steps.json').write_text(json.dumps(data,indent=2,ensure_ascii=False),encoding='utf8')

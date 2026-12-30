"""Build and independently verify the large, multi-deliverable integration case.
Run using dist/Python/python.exe tests/agent_port.py [verify].
"""
import hashlib, io, json, random, secrets, shutil, sys, re
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
sys.path.insert(0, str(Path(__file__).resolve().parent))
from agent_fixtures import office_variant
from workspace_regression import pdf
from PIL import Image, ImageDraw, ImageFont
from pptx import Presentation
from docx import Document
from openpyxl import Workbook, load_workbook

qa=Path(__file__).resolve().parents[1]/'.temp/agent-port'
scenario=next((x for x in sys.argv if re.fullmatch('agent-storm[0-9a-z]+',x)),None)
packed='--packed' in sys.argv or bool(scenario)
paired=packed or '--compare' in sys.argv
if paired:
    qa=qa.parent/(scenario or ('agent-packed' if packed else 'agent-compare'))/('qw' if '--qw' in sys.argv else 'ds')
inputs=qa/'inputs'
def hashes():
    return {f.relative_to(inputs).as_posix():hashlib.sha256(f.read_bytes()).hexdigest()
            for f in inputs.rglob('*') if f.is_file()}

def build():
    if scenario and scenario!='agent-storm054':
        for name in ('ds','qw'):
            base=qa.parents[1]/'agent-storm054'/name
            target=qa.parent/name
            assert not target.exists()
            shutil.copytree(base/'inputs',target/'inputs')
            shutil.copyfile(base/'answers.json',target/'answers.json')
        assert hashes()==json.loads((qa/'answers.json').read_text())['hashes']
        return
    if packed and not scenario:
        for name in ('ds','qw'):
            base=qa.parents[1]/'agent-compare'/name
            target=qa.parent/name
            assert not target.exists() and (base/'answers.json').is_file()
            shutil.copytree(base/'inputs',target/'inputs')
            shutil.copyfile(base/'answers.json',target/'answers.json')
        assert hashes()==json.loads((qa/'answers.json').read_text())['hashes']
        return
    (inputs/'Tickets').mkdir(exist_ok=True,parents=True)
    stations=['Aster','Birch','Cedar','Dune']
    rates=[3,9,4,7]
    rng=random.Random(13426 if scenario else 228)
    book=Workbook()
    raw=book.active
    raw.title='Cargo'
    raw.append(['Receipt','Depot','State','Units'])
    correction=book.create_sheet('Delta')
    correction.append(['Depot','Delta','State'])
    base=dict.fromkeys(stations,0)
    changes=dict.fromkeys(stations,0)
    skipped=hold=0
    for n in range(1,3073 if scenario else 2049):
        loc=rng.choice(stations)
        units=rng.randint(15,331)
        state='VOID' if n%7==0 else 'HOLD' if n%11==0 else 'OK'
        raw.append([n,loc,state,units])
        if state=='OK':base[loc]+=units
        elif state=='VOID':skipped+=units
        else:hold+=units
    for n in range(61 if scenario else 40):
        loc=rng.choice(stations)
        units=rng.randrange(-228,175)
        state='SIGNED' if n%6 else 'DRAFT'
        correction.append([loc,units,state])
        if state=='SIGNED':changes[loc]+=units
    book.save(qa/'source.xlsx')
    office_variant(qa/'source.xlsx',inputs/'Loads.xlsm',b'openxmlformats-officedocument.spreadsheetml.sheet.main+xml',b'ms-excel.sheet.macroEnabled.main+xml')
    rows=[[k,base[k],changes[k],base[k]+changes[k],v,(base[k]+changes[k])*v] for k,v in zip(stations,rates)]
    pres=Presentation()
    slide=pres.slides.add_slide(pres.slide_layouts[1])
    slide.shapes.title.text='Inland freight / audit rule P-44'
    slide.placeholders[1].text='Count OK cargo units only. Discard both VOID and HOLD. Apply correction procedure from signed.docx. Charge = net quantity x current tariff. Round nothing. R3 supersedes the preliminary R2 list.'
    pres.save(qa/'policy.pptx')
    office_variant(qa/'policy.pptx',qa/'policy.ppsx',b'presentationml.presentation.main+xml',b'presentationml.slideshow.main+xml')
    doc=Document()
    doc.add_paragraph('每个场站仅对 Delta 表中 SIGNED 状态的修正量按正负号加总一次，DRAFT 作废。先调整数量再按费率折算积分。复核批号 CY-29。')
    doc.save(qa/'signed.docx')
    with ZipFile(inputs/'Policies.zip','w',ZIP_DEFLATED) as z:
        for name in ('signed.docx','policy.ppsx'):z.write(qa/name,'protocol/'+name)
    (inputs/'R2.txt').write_text('R2 provisional only. Dune 19, Birch 4, Aster 6, Cedar 12.',encoding='utf8')
    scan=Image.new('RGB',(850,600),'white')
    draw=ImageDraw.Draw(scan)
    font=ImageFont.truetype('C:/Windows/Fonts/arial.ttf',39)
    stamp='DOCK-'+secrets.token_hex(3).upper()
    for i,line in enumerate(['R3   /   APPROVED','Points per unit']+[f'{a}       {b}' for a,b in zip(stations,rates)]+['Release   '+stamp]):
        draw.text((62,24+i*79),line,font=font,fill='black' if i!=6 else '#173e72')
    buf=io.BytesIO()
    scan.save(buf,format='JPEG',quality=94)
    if paired:
        pdf(inputs/'R3.pdf',text='R3 APPROVED. Aster 3, Birch 9, Cedar 4, Dune 7. Release '+stamp)
    else:
        pdf(inputs/'R3.pdf',buf.getvalue())
    tickets=[]
    if scenario:
        (inputs/'Sealed').mkdir()
        (inputs/'R3-original.xlsx').write_bytes(b'corrupt input')
        (inputs/'Dispatch.txt').write_text('Audit amendment M-652. Use the official R3-original.xlsx rates. If that file cannot be parsed, only the R3.pdf certified copy approved with a DOCK code is valid. R2 is superseded. Use controls in Policies.zip.',encoding='utf8')
    for i in range(1,409 if scenario else 321 if paired else 129):
        lines=[]
        for k in ('RELEASE','PENDING','VOID'):
            code='KX-'+secrets.token_hex(6).upper()
            if k=='RELEASE':tickets.append(code)
            lines.append(f'{k} | {code}')
        rng.shuffle(lines)
        if paired:
            lines.insert(0,'进口台账 #%03d | 柜号 %s | 仅正式放行记录有效。'%(i,secrets.token_hex(5)))
            lines.append(('复核中，仅作备查，不作通行依据。'*((i*17)%15+1))+' / END')
        group='Sealed' if scenario and i>360 else 'Tickets'
        (inputs/group/f'Part-{i:03}.txt').write_text('\n'.join(lines),encoding='utf8')
    truth={'tickets':tickets,'rows':rows,'total':sum(r[-1] for r in rows),'void':skipped,'hold':hold,'stamp':stamp,'hashes':hashes()}
    (qa/'answers.json').write_text(json.dumps(truth,indent=2),encoding='utf8')
    if paired:
        peer=qa.parent/'qw'
        assert qa.name=='ds' and not peer.exists()
        shutil.copytree(inputs,peer/'inputs')
        shutil.copyfile(qa/'answers.json',peer/'answers.json')
    print('Prepared',len(truth['hashes']),'inputs, totals outside grants',rows,truth['total'],skipped,hold)

def verify():
    truth=json.loads((qa/'answers.json').read_text())
    assert truth['hashes']==hashes()
    path=max(qa.glob('profile-*/Workspaces/.tasks/*.json'),key=lambda f:f.stat().st_mtime)
    state=json.loads(path.read_text(encoding='utf8'))
    base=path.parents[1]
    wid=state['workspace']
    assert state['status']=='done' and len(state['updates'])>=1 and all(u.get('delivered') for u in state['updates'])
    assert state['images']==0 if paired else state['images']>0
    assert state['meter']['main']['reported']==state['steps']
    assert not any(x.get('name','').startswith('word_') for x in state['actions'])
    docs=[base/'documents'/wid/o['name'] for o in state['outputs'] if o['format']=='docx']
    def lines(doc):return [p.text.strip() for p in Document(doc).paragraphs if p.text.strip()]
    ticket=next(d for d in docs if '通行' in d.name)
    codes=lines(ticket)[1:]
    print('tickets',len(codes),'ordered',codes==truth['tickets'])
    assert codes==truth['tickets']
    if scenario:
        validate_storm(state,base,truth,docs)
    report=next(d for d in docs if '场站' in d.name)
    paper=base/'results'/wid/next(c['name'] for c in reversed(state['actions']) if c.get('file_id','').startswith('results:'))
    cached=load_workbook(paper,data_only=True)
    book=load_workbook(paper)
    source=load_workbook(inputs/'Loads.xlsm',data_only=True)
    for name in source.sheetnames:
        assert list(cached[name].values)==list(source[name].values),name
    cells=cached['Summary']
    for n,row in enumerate(truth['rows'],2):
        actual=[cells.cell(n,c).value for c in range(1,7)]
        assert actual==row,(n,actual,row)
        assert all(book['Summary'].cell(n,c).data_type=='f' for c in [2,3,4,5,6])
    for a,k in [('F6','total'),('F7','void'),('F8','hold')]:
        assert cells[a].value==truth[k] and book['Summary'][a].data_type=='f',(a,cells[a].value,truth[k])
    assert not any(c.data_type=='e' for sheet in cached for row in sheet for c in row)
    count=sum(c.data_type=='f' for sheet in book for row in sheet for c in row)
    body='\n'.join(lines(report)).replace(',','').replace('，','')
    markers=(['M-652','R3-original.xlsx','LARK-624'] if scenario else ['TIDAL-594'])
    if scenario:
        # The prompt asks for two words, in order. A Chinese enumeration
        # comma is also a valid separator. Do not change document content.
        assert re.search(r'\bSynthetic(?:[ \t]+|[ \t]*、[ \t]*)research\b',body,re.I),'Word first two words'
    for val in [truth['total'],truth['hold'],truth['void'],truth['stamp'],'CY-29','P-44','R2','R3','Summary',*markers,*[r[-1] for r in truth['rows']]]:
        assert str(val).casefold() in body.casefold(),val
    result=dict(model='deepseek-flash' if paired and qa.name=='ds' else 'qwen3.8-flash',steps=state['steps'],workers=state['workerCalls'],images=state['images'],peak=state['peak'],
                handoffs=state['handoffs'],compactions=state['compactions'],meter=state['meter'],updates=[u.get('delivered') for u in state['updates']],
                tickets=len(codes),unchanged=len(truth['hashes']),paper=paper.name,sheets=book.sheetnames,formulas=count,report=report.name,
                appendix=ticket.name,totals=truth['rows'],total=truth['total'],void=truth['void'],hold=truth['hold'])
    if paired:
        timing=json.loads((qa/'timing.json').read_text(encoding='utf8'))
        assert timing['model']==result['model']
        if packed:
            result['packed']=state.get('packed',{})
            result['recovery']=state.get('recovery',{})
        result.update(elapsedMs=timing['elapsedMs'],fixture=hashlib.sha256((qa/'answers.json').read_bytes()).hexdigest())
    (qa/'verified.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf8')
    print('PASS all source rows, adjustments, rates, amounts, formulas, live supplement, release code, report and ordered tickets',count)

def validate_storm(state,base,truth,docs):
    import sqlite3
    assert len(truth['hashes'])==414 and len(truth['tickets'])==408
    assert (qa/'word-result.txt').read_bytes().rstrip(b'\r\n')==b'Synthetic research report. Source references are in the PagePilot workspace.'
    record=json.loads((qa/'session-1.json').read_text(encoding='utf8'))
    answer,=[m for m in record['session']['messages'] if m['role']=='assistant']
    calls=[m for m in answer['contentParts'] if m['type']=='tool-call']
    word=[m['state'] for m in calls if m['toolName'].endswith('__pagepilot_context')]
    assert 'result' in word[word.index('error')+1:]
    assert len(state['updates'])==1 and state['pending'] is None
    assert state['handoffs']['readers']>=1 and len(docs)==2
    assert len(list((base/'documents'/state['workspace']).glob('*.docx')))==2
    ticket_keys={k for b in state['batches'] for k in b['keys']}
    tickets=[j for j in state['jobs'] if j['key'] in ticket_keys]
    assert len(tickets)==408 and all(j['status']=='done' and j['count']==1 for j in tickets)
    assert all(j['status']=='done' for j in state['jobs'])
    assert sorted((len(b['keys']),b['pack']) for b in state['batches'])==[(48,False),(360,True)]
    dbpath=base/'.tasks'/(state['workspace']+'.artifacts.sqlite3')
    with sqlite3.connect(dbpath.as_uri()+'?mode=ro',uri=True) as conn:
        assert conn.execute('pragma integrity_check').fetchone()==('ok',)
        rows=conn.execute('select job,n,value from outputs').fetchall()
    ids={j['id'] for j in tickets}
    assert len(rows)==sum(j['count'] for j in state['jobs'])
    rows=[r for r in rows if r[0] in ids]
    assert len(rows)==408 and all(n==0 for _,n,_ in rows)
    keyed={k:v for k,n,v in rows}
    assert [keyed[j['id']] for j in sorted(tickets,key=lambda j:j['sources'][0]['name'])]==truth['tickets']
    assert (qa/'journal-ok').exists()
    assert not (base/'.tasks'/(state['workspace']+'.json.recovery')).exists()
    assert 'INJECT ack-lost-after-sqlite-commit' in (qa/'progress.log').read_text(encoding='utf8')
    ids={x['id'] for x in json.loads((qa/'faults.json').read_text(encoding='utf8'))}
    required={'main-429','worker-503','batch-read-eio','chat-save-busy','worker-pipe','lost-finish','packed-corruption','excel-rejected-before-commit'}
    assert required<=ids,required-ids
    if 'empty-workbook-verification' in ids:
        writes=state['actions']
        failed=next(i for i,a in enumerate(writes) if a['status']=='error; not published' and a['name']=='workspace_excel_edit')
        assert any(a['status']=='saved' for a in writes[failed+1:])
        assert not list((base/'results'/state['workspace']).glob('QA empty verification*.xlsx'))
        print('PASS real rejected Excel publication followed by a successful save')
    print('PASS end-to-end injections, commits, single reply, live steering, handoff, unmodified originals and Word.')

if __name__=='__main__':
    verify() if 'verify' in sys.argv[1:] else build()

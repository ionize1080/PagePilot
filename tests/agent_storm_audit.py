"""Recompute independent checks and export only the synthetic deliverables and counters."""
from __future__ import annotations
from pathlib import Path
from zipfile import ZipFile
import argparse
import hashlib
import json
import re
import shutil
import sqlite3
import xml.etree.ElementTree as ET

from docx import Document
from openpyxl import load_workbook

repo=Path(__file__).resolve().parents[1]
def load(file):
    return json.loads(file.read_text(encoding='utf8'))

def sha(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()

def book_check(path,inputs,truth):
    wb=load_workbook(path,data_only=True)
    if 'Summary' not in wb:
        return None
    source=load_workbook(inputs/'Loads.xlsm',data_only=True)
    formulas=load_workbook(path)
    cells=wb['Summary']
    check={s:s in wb.sheetnames and list(source[s].values)==list(wb[s].values) for s in source.sheetnames}
    check['rates']='Rates' in wb.sheetnames
    check['values']=all([cells.cell(i,c).value for c in range(1,7)]==row for i,row in enumerate(truth['rows'],2))
    check['formulas']=all(formulas['Summary'].cell(r,c).data_type=='f' for r in range(2,6) for c in range(2,7))
    check['lookup']=all('rates!' in str(formulas['Summary']['E'+str(i)].value).lower().replace("'","") for i in range(2,6))
    for address,key in zip(('F6','F7','F8'),('total','void','hold')):
        check[key]=cells[address].value==truth[key] and formulas['Summary'][address].data_type=='f'
    check['no_errors']=not any(c.data_type=='e' for sheet in wb for row in sheet for c in row)
    return {'checks':check,'totals':[cells[k].value for k in ('F6','F7','F8')],
            'formulas':sum(c.data_type=='f' for sheet in formulas for row in sheet for c in row),'ok':all(check.values())}

def documents(folder,t):
    valid={}
    for path in folder.glob('*.docx'):
        lines=[p.text.strip() for p in Document(path).paragraphs if p.text.strip()]
        if lines[1:]==t['tickets']:
            valid['通行清单']=path
        else:
            text='\n'.join(lines).replace(',','').replace('，','').casefold()
            required=['P-44','CY-29','R2','R3','Summary','LARK-624','R3-original.xlsx',
                      t['total'],t['void'],t['hold'],t['stamp'],*[r[-1] for r in t['rows']]]
            missing=[str(f) for f in required if str(f).casefold() not in text]
            if not re.search(r'\bsynthetic(?:[ \t]+|[ \t]*、[ \t]*)research\b',text):
                missing.append('first two words')
            if not missing:
                valid['场站复核报告']=path
            elif '场站' in path.name:print('Missing report evidence',missing)
    return valid

def export(path,dest):
    with ZipFile(path) as z:
        for f in z.namelist():
            if f.endswith('.rels'):
                assert not any(n.get('TargetMode')=='External' for n in ET.fromstring(z.read(f))),path.name
    dest.parent.mkdir(exist_ok=True,parents=True)
    shutil.copyfile(path,dest)
    assert sha(path)==sha(dest)

def audit(run,model,out):
    qa=repo/'.temp'/run/model
    inputs=qa/'inputs'
    truth=load(qa/'answers.json')
    assert truth['hashes']=={f.relative_to(inputs).as_posix():sha(f) for f in inputs.rglob('*') if f.is_file()}
    assert len(truth['hashes'])==414
    current=max(qa.glob('profile-*/Workspaces/.tasks/*.json'),key=lambda x:x.stat().st_mtime)
    state=load(current)
    folder=current.parents[1]
    wid=state['workspace']
    directory=folder/'results'/wid
    checks=[]
    paths=[]
    for path in sorted(directory.glob('*.xlsx'),key=lambda x:x.stat().st_mtime):
        result=book_check(path,inputs,truth)
        if result:
            paths.append(path)
            checks.append(result)
    files=documents(folder/'documents'/wid,truth)
    if checks and checks[-1]['ok']:files['场站复核底稿']=paths[-1]
    by_name={}
    db=folder/'.tasks'/(wid+'.artifacts.sqlite3')
    if db.exists():
        with sqlite3.connect(db.as_uri()+'?mode=ro',uri=True) as c:
            assert c.execute('pragma integrity_check').fetchone()==('ok',)
            saved=c.execute('select job,n,value from outputs').fetchall()
        jobs={j['id']:j for j in state['jobs']}
        for key,index,value in saved:
            if key not in jobs:continue
            sources=jobs[key]['sources']
            if not sources:continue
            name=sources[0]['name']
            if not re.fullmatch(r'Part-\d{3}.txt',name):continue
            by_name.setdefault(name,[]).append(value==truth['tickets'][int(name[5:8])-1] and index==0)
    done=state['status']=='done'
    transcript=(qa/'progress.log').read_text(encoding='utf8',errors='replace').splitlines()
    timed_out=any(line.startswith('FAIL Error: Timeout generation') for line in transcript)
    unconfirmed=(qa/'qa.err').exists() and b'Renderer did not confirm long task completion' in (qa/'qa.err').read_bytes()
    word=qa/'word-result.txt'
    end=(qa/'timing.json').exists() and (qa/'session-1.json').exists()
    status='timeout' if timed_out else 'incomplete' if unconfirmed and not end else state['status']
    meta=dict(run=run,provider=model,fixture=sha(qa/'answers.json'),status=status,complete=done and end and not unconfirmed,hasFinalMetrics=end,steps=state['steps'],
              workers=state['workerCalls'],handoffs=state['handoffs'],compactions=state['compactions'],images=state['images'],
              updates=sum(bool(u.get('delivered')) for u in state['updates']),totalJobs=len(state['jobs']),
              blocked=sum(j['status']=='blocked' for j in state['jobs']),verifiedSources=sum(all(rows) for rows in by_name.values()),
              invalidSources=sum(not all(rows) for rows in by_name.values()),repeated=sum(len(rows)-1 for rows in by_name.values()),
              files=list(files),books=checks,normalized=state.get('normalized',0),packed=state.get('packed',{}),
              journal=(qa/'journal-ok').exists(),finalized=not (current.parent/(wid+'.json.recovery')).exists(),
              committedAckLost=any(line.startswith('INJECT ack-lost-after-sqlite-commit') for line in transcript),
              wordUnchanged=word.is_file() and word.read_bytes().rstrip(b'\r\n')==b'Synthetic research report. Source references are in the PagePilot workspace.',
              counters={k:state['meter'][k] for k in ('main','worker','summary')})
    usage={f:sum(role.get(f,0) for role in meta['counters'].values()) for f in ('input','output','cacheInputs','cacheReads','cacheReports','calls')}
    meta['usage']=dict(**usage,tokens=usage['input']+usage['output'],hit=round(100*usage['cacheReads']/max(1,usage['cacheInputs']),2))
    if end:
        assert meta['wordUnchanged']
        data=load(qa/'session-1.json')
        assert data['task']['steps']==state['steps']
        assert len([m for m in data['session']['messages'] if m['role']=='assistant'])==1
        meta['faults']=[e['id'] for e in load(qa/'faults.json')]
        timing=load(qa/'timing.json')
        meta['seconds']=round(timing['elapsedMs']/1000,3)
        meta['samples']=timing['samples']
        for k in ('input','output'):
            assert sum(v[k] for v in timing['samples'])==usage[k]
    elif (qa/'partial-metrics.json').is_file():
        partial=load(qa/'partial-metrics.json')
        meta['faults']=[e['id'] for e in partial['faults']]
    print(run,model,meta['status'],'verified',meta['verifiedSources'],'duplicate',meta['repeated'],'blocked',meta['blocked'],
          'files',meta['files'],'steps',meta['steps'],'worker slots',meta['workers'],'total',meta['usage']['tokens'],'cache',meta['usage']['hit'],'seconds',meta.get('seconds'))
    print('Summary versions',[(c['totals'],[k for k,v in c['checks'].items() if not v]) for c in checks])
    if out:
        assert end or timed_out or unconfirmed or state['status']=='paused'
        if meta['complete'] and len(files)==3 and (qa/'verified.json').exists():
            for label,src in files.items():
                export(src,out/run/model/(label+src.suffix))
        out.mkdir(exist_ok=True,parents=True)
        (out/(run+'-'+model+'.json')).write_text(json.dumps(meta,indent=2,ensure_ascii=False),encoding='utf8')
    return meta

if __name__=='__main__':
    args=argparse.ArgumentParser()
    args.add_argument('run',choices=['agent-storm054','agent-storm055','agent-storm055b','agent-storm055c'])
    args.add_argument('model',choices=['ds','qw'])
    args.add_argument('--out',type=Path)
    opt=args.parse_args()
    audit(opt.run,opt.model,opt.out)

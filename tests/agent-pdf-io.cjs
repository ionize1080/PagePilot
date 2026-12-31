'use strict';
// Usage: node tests/agent-pdf-io.cjs <local test folder of text PDFs> [portable root].
// The coordinator is deterministic. Exercise the actual workspace bridge,
// SQLite, resume cursor and DOCX output, with no external provider or Word UI.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {agent,api,model,opts,config,step,messages,collect,ws,saved,ctx}=require('./agent-harness.cjs');
const {WorkspaceStore}=require('../chatbox/workspace-main.cjs');
const root=path.resolve(__dirname,'..');
if(!process.argv[2])throw Error('Supply a folder containing 1-500 PDF fixtures');
const src=path.resolve(process.argv[2]),dist=path.resolve(process.argv[3]||path.join(root,'dist'));
const names=fs.readdirSync(src).filter(n=>!n.startsWith('.')).sort((a,b)=>a.localeCompare(b,'zh-CN',{numeric:true}));
assert(names.length>0&&names.length<=500&&names.every(n=>/\.pdf$/i.test(n)&&fs.lstatSync(path.join(src,n)).isFile()));
const store=new WorkspaceStore(path.join(root,'.temp','pdf-qa-'+crypto.randomUUID()),dist);
const {workspace_id,errors}=store.add('s',[src]);
assert.deepEqual(errors,[]);
let doc={id:'A',path:'D:\\synthetic\\a.docx'},reads=0,commits=0,workers=0;
ctx.window.pagepilot.context=async()=>doc;
api.artifact=async(s,w,a)=>{
  if(a.action==='append')commits++;
  return store.worker('artifact',{...structuredClone(a),workspace_id});
};
api.workers=async()=>5;
function tool(action){
  return {execute:async a=>{
    const value=await store.worker(action,{...a,workspace_id});
    if(action==='read')reads++;
    return {content:[{type:'text',text:JSON.stringify(value)}]};
  }};
}
const tools={[ws+'workspace_list']:tool('list'),[ws+'workspace_read']:tool('read')};
const m=model(async function*(input,o){
  if(!o.tools){workers++;throw Error('Unexpected worker');}
  await o.tools[ws+'workspace_list'].execute({});
  doc={id:'B',path:'D:\\synthetic\\b.docx'};
  const key='verbatim';
  let batch=await o.tools.agent_batch.execute({key,directory_id:'G1',mode:'verbatim',goal:'Copy the entire PDF text layer'});
  while(batch.pending){
    assert(!batch.issues.some(j=>j.error),JSON.stringify(batch.issues));
    const before=commits;
    batch=await o.tools.agent_batch.execute({key});
    assert.ok(commits>before,'No cursor progress');
  }
  assert.equal(batch.completed,names.length);
  await o.tools.agent_publish.execute({title:'PDF',parts:['batch:'+key],format:'docx',labels:true,breaks:true});
  yield step(o,[],'stop');
});
const started=Date.now();
collect(agent.stream(m,messages,opts(tools),{...config,windowSize:49152})).then(()=>{
  assert.equal(commits,reads);assert.equal(workers,0);
  const state=saved();
  if(commits>96)assert(state.handoffs.readers>=1);
  const output=path.join(store.folder,'documents',workspace_id,state.outputs[0].name);
  const python=process.platform==='win32'?path.join(dist,'Python','python.exe'):process.env.PAGEPILOT_PYTHON||'python3';
  const elapsed=(Date.now()-started)/1000;
  const result=execFileSync(python,['-X','utf8','-c',String.raw`
import json,sys
from pathlib import Path
from docx import Document
from contextlib import closing
import pypdfium2 as pdf
src,output=map(Path,sys.argv[1:])
names=json.load(sys.stdin)
p=Document(output).paragraphs
assert p[0].style.name=='Title'
sections=[i for i,row in enumerate(p) if row.style.name=='Heading 2']+[len(p)]
assert len(sections)==len(names)+1 and sections[0]==1
count=chars=0
for i,name in enumerate(names):
    assert p[sections[i]].text==name, i
    pages=[]
    with pdf.PdfDocument(src/name) as doc:
        for k in range(len(doc)):
            with closing(doc[k]) as page,closing(page.get_textpage()) as text:
                pages.append(text.get_text_bounded().strip())
    value='\n'.join(pages).replace('\r\n','\n').replace('\r','\n')
    actual='\n'.join(row.text for row in p[sections[i]+1:sections[i+1]])
    assert value==actual,(i,len(value),len(actual),next((j for j,(x,y) in enumerate(zip(value,actual)) if x!=y),None))
    count+=len(pages)
    chars+=len(value)
print(count,'pages',chars,'characters')
`,src,output],{input:JSON.stringify(names),encoding:'utf8',windowsHide:true});
  console.log('PASS',names.length,'files',result.trim(),commits,'segments',workers,'workers',state.handoffs.readers,'handoffs',elapsed,'s');
}).catch(e=>{console.error(e);process.exitCode=1;});

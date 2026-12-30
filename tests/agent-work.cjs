'use strict';
// Real IPC worker implementation & SQLite, deterministic delegates. Run after
// workspace_regression.py so the mixed archive fixture is available.
const path=require('node:path'),fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const {WorkspaceStore}=require('../chatbox/workspace-main.cjs');
const store=new WorkspaceStore(path.join(root,'.temp','job-test-'+crypto.randomUUID()),path.join(root,'dist'));
const session='flow', workspace=store.get(session).id;
const ctx=vm.createContext({window:{pagepilotFiles:{artifact:async(s,w,r)=>{
  assert.equal(s,session);assert.equal(w,workspace);
  return store.worker('artifact',{workspace_id:w,...r});
}},dispatchEvent(){}},crypto,CustomEvent});
vm.runInContext(['context','recovery','research','jobs'].map(n=>fs.readFileSync(path.join(root,'chatbox','agent-'+n+'.js'),'utf8')).join('\n')+
  '\nglobalThis.lib={jobs:pagepilotJobs,r:pagepilotResearch,Budget:pagepilotContextBudget.Budget};',ctx);
const {jobs,r}=ctx.lib;
(async()=>{
  store.add(session,[path.join(root,'.temp/workspace-tests/references/材料.zip')]);
  const zip=(await store.summary(session)).entries[0];
  assert(zip.archive);
  const members=await store.summary(session,zip.id);
  let state={version:1,session,workspace,sources:[],images:0,notes:[{key:'criteria',text:'Group the codes.'}]};
  r.register(state,members);
  let tries=0,calls=0,images=0;
  const run=()=>jobs.create({
    state,count:3,signal:new AbortController().signal,hasVision:true,update(){},
    budget:{window:32768,output:5000,cost:()=>200},
    save:async()=>store.task(session,workspace,state),
    generate:async(prompt,content)=>{
      calls++;
      if(prompt.endsWith('retry')&&tries++===0)throw Error('recoverable');
      if(content.some(v=>v.type==='image')){images++;return 'IMAGE-CODE';}
      if(prompt.endsWith('combine')){
        assert(content.length===3&&JSON.stringify(content).includes('IMAGE-CODE')&&JSON.stringify(content).includes('C-112'));
        return 'JOIN-RESULT';
      }
      assert(JSON.stringify(content).includes('CEDAR-21'));
      return 'C-112';
    }
  },{maxChars:5500,pool:r.readers(3),invoke:async(name,args)=>{
    const v=await store.worker(name.replace('workspace_',''),args);
    if(name!=='workspace_view')return v;
    return {content:[{type:'text',text:JSON.stringify({revision:v.revision})},{type:'image',data:v.data,mimeType:v.mimeType}]};
  }});
  let runner=run();
  await assert.rejects(runner.dispatch({items:[{key:'x',goal:'x',inputs:['job:y']},{key:'y',goal:'y',inputs:['job:x']}]}),/循环/);
  const first=await runner.dispatch({items:[
    {key:'merge',inputs:['job:a','job:b','note:criteria'],goal:'combine',join:true},
    {key:'a',inputs:['F1'],goal:'retry'},{key:'b',inputs:['F3'],mode:'vision',goal:'extract'}
  ]});
  assert.equal(first[1].status,'blocked');assert.equal(first[2].status,'done');assert.equal(first[0].waitingFor[0],'a');
  await assert.rejects(runner.publish({title:'incomplete',parts:['job:merge']}),/未完成/);
  state=store.task(session);runner=run();
  const results=await runner.dispatch({keys:['a','b','merge']});
  assert(results.every(j=>j.status==='done'));assert.equal(calls,4);assert.equal(images,1);
  assert.equal((await runner.memory('merge',0,0)).text,'JOIN-RESULT');
  const p=await runner.publish({title:'摘录',parts:['job:a','job:b'],labels:true});
  const q=await runner.publish({title:'合订本',parts:['job:merge',p.ref],breaks:true});
  const read=await store.worker('read',{workspace_id:workspace,file_id:q.file_id,count:50});
  const text=read.units.map(v=>v.text).join('|');
  assert(text.includes('JOIN-RESULT')&&text.indexOf('JOIN-RESULT')<text.indexOf('C-112')&&text.indexOf('C-112')<text.indexOf('IMAGE-CODE'));
  assert.equal((await runner.publish({title:'合订本',parts:['job:merge',p.ref],breaks:true})).file_id,q.file_id);
  assert.equal(state.outputs.length,2);
  const budget=state0=>new ctx.lib.Budget([{role:'user',content:'test'}],{
    state:state0,windowSize:16000,estimate:s=>s.length/2,artifact:r=>ctx.window.pagepilotFiles.artifact(session,workspace,r)
  });
  const b=budget(state);
  const raw='甲乙'.repeat(4310)+'🌐X'+'B'.repeat(9920)+'end';
  const admitted=await b.admit('mcp__pagepilot_workspace__workspace_read',raw);
  assert(admitted.truncated&&admitted.retention==='task'&&admitted.recall==='R1');
  assert(admitted.preview.length<1601&&!admitted.preview.includes('🌐X'));
  assert(!JSON.stringify(state).includes('🌐X'));
  store.task(session,workspace,state);
  const restored=budget(store.task(session));
  assert.deepEqual([...restored.keys()],['R1']);
  let assembled='',next=0;
  do{
    const page=await restored.read('R1',next);next=page.next;assembled+=page.value;
  }while(next!=null);
  assert.equal(assembled,raw);
  const req={action:'recall_result',key:state.results.R1.id,offset:0,limit:100};
  assert((await store.worker('artifact',{workspace_id:store.get('other').id,...req})).unavailable);
  await assert.rejects(store.worker('artifact',{workspace_id:workspace,...req,key:'../outside'}));
  await assert.rejects(store.worker('artifact',{workspace_id:workspace,...req,action:'store_result',text:'replacement'}));
  assert((await restored.read('R1',0)).value.startsWith('甲乙'));
  const other=await restored.admit('third_party',raw);
  assert.equal(other.retention,'this run only');assert.equal(other.recall,'R2');
  const media={content:[{type:'image',data:'i'.repeat(80000)}]};
  assert.equal(await restored.admit('mcp__pagepilot_workspace__workspace_view',media),media);
  console.log('PASS SQLite result paging after restart, non-BMP, immutable receipt, cross-workspace refusal, third-party and image exclusion');
  store.task(session,workspace,null);
  assert(fs.existsSync(store.resultPath(session,q.file_id)));
  assert(!fs.existsSync(path.join(store.folder,'.tasks',workspace+'.artifacts.sqlite3')));
  console.log('PASS cycle rejection, partial worker failure, restart, no rerun of completed dependency, join, archived PDF vision, durable chunks, idempotent ordered publication, private cache cleanup');
})().catch(e=>{console.error(e);process.exitCode=1;});

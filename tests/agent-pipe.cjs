'use strict';
// Real Python process & SQLite timings. No model, no network, no user directory.
const path=require('node:path'),assert=require('node:assert/strict');
const {WorkspaceStore}=require('../chatbox/workspace-main.cjs');
const root=path.resolve(__dirname,'..');
const store=new WorkspaceStore(path.join(root,'.temp','pipe-'+crypto.randomUUID()),path.join(root,'dist'));
const workspace_id=store.get('a').id,other=store.get('b').id;
const key=crypto.randomUUID(),line='按序回执。💡'.repeat(30);
const args=(i,job=key)=>({workspace_id,action:'append',key:job,index:i,text:line+i,cursor:{position:i+1},label:'Row '+i});
async function sample(method,count){
  const job=crypto.randomUUID(),t=performance.now();
  for(let i=0;i<count;i++){
    assert((await store[method]('artifact',args(i,job))).saved);
    const check=await store[method]('artifact',{workspace_id,action:'read',key:job,index:i});
    assert.equal(check.text,line+i);
  }
  return Math.round(performance.now()-t);
}
(async()=>{
  const pages=await Promise.all(Array.from({length:24},()=>store.worker('list',{workspace_id})));
  assert(pages.every(x=>Array.isArray(x.entries)));
  const first=store.directory;
  const changed=await store.worker('list',{workspace_id:other});
  assert(first.closed&&changed.entries.length===0);
  await assert.rejects(store.directory.request(JSON.stringify({operation:'artifact',arguments:args(0)})),/只读/);
  store.directory.close();
  const count=24;
  const cold=await sample('singleWorker',count),warm=await sample('worker',count);
  const prior=store.pipe;
  assert((await store.worker('artifact',{...args(0),workspace_id:other})).saved);
  assert(prior.closed);
  assert((await store.worker('artifact',{workspace_id,action:'read',key})).missing);
  await assert.rejects(store.worker('artifact',{...args(0),key:'bad'}));
  const items=Array.from({length:500},(_,i)=>args(i));
  const start=performance.now();
  const saved=await Promise.all(items.map(r=>store.worker('artifact',r)));
  assert(saved.every(r=>r.saved));
  const read=await Promise.all(items.map((_,index)=>store.worker('artifact',{workspace_id,action:'read',key,index})));
  assert(read.every((v,i)=>v.text===line+i&&v.cursor.position===i+1));
  const large=Math.round(performance.now()-start);
  const idle=store.pipe;
  await new Promise(r=>setTimeout(r,6850));
  assert(idle.closed);
  assert((await store.worker('artifact',{workspace_id,action:'read',key,index:499})).text===line+499);
  const crash=store.pipe;
  crash.child.kill();
  await new Promise(r=>setTimeout(r,300));
  assert(crash.closed);
  assert((await store.worker('artifact',{workspace_id,action:'read',key,index:0})).text===line+0);
  store.pipe.close();
  console.log('PASS isolated queues, invalid request, ordering, 500 Unicode round trips, idle release, process restart');
  console.log(JSON.stringify({count,oneProcessPerOperationMs:cold,shortLivedPipeMs:warm,queued500WriteReadMs:large}));
})().catch(e=>{console.error(e);process.exitCode=1});

'use strict';
// Real Windows share-mode denial through the Python worker and renderer.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {WorkspaceStore}=require('../chatbox/workspace-main.cjs');
const {agent,model,opts,config,step,messages,collect,ws}=require('./agent-harness.cjs');
const root=path.resolve(__dirname,'..'),base=path.join(root,'.temp','io-'+crypto.randomUUID());
const store=new WorkspaceStore(path.join(base,'store'),path.join(root,'dist'));
const fixture=path.join(base,'locked.txt'),other=path.join(base,'normal.txt');
fs.mkdirSync(base,{recursive:true});
fs.writeFileSync(fixture,'VERIFY-93517');
fs.writeFileSync(other,'OPEN-8512');
const {added,workspace_id}=store.add('qa',[fixture,other]);
function worker(operation,args){
  return new Promise((resolve,reject)=>{
    const p=spawn(path.join(root,'dist/Python/python.exe'),[path.join(root,'bridge/workspace_files.py')],{
      windowsHide:true,env:{...process.env,PAGEPILOT_WORKSPACES:store.folder,PYTHONIOENCODING:'utf8'}});
    let data='';
    p.stdout.on('data',d=>data+=d);
    p.on('error',reject);
    p.on('close',()=>{try{const r=JSON.parse(data);if(r.error)reject(Error(r.error));else resolve(r.result);}catch(e){reject(e);}});
    p.stdin.end(JSON.stringify({operation,arguments:{...args,workspace_id}}));
  });
}
(async()=>{
  const listing=await worker('list',{});
  const ids=added.map(a=>a.id);
  const file=listing.entries.find(e=>e.name==='locked.txt');
  const lock=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    '$h=[System.IO.File]::Open($env:PP_TEST_FILE,"Open","Read","None");try{[Console]::WriteLine("locked");[Console]::ReadLine() |Out-Null}finally{$h.Dispose()}'],
    {windowsHide:true,env:{...process.env,PP_TEST_FILE:fixture}});
  try{
    await new Promise((resolve,reject)=>{lock.once('error',reject);lock.once('exit',()=>reject(Error('lock did not start')));lock.stdout.once('data',d=>String(d).includes('locked')?resolve():reject(Error('lock failed')));});
    const results=await worker('batch',{requests:ids.map(file_id=>({file_id}))});
    assert.match(results.results[0].error,/EBUSY/);
    assert(!results.results[0].error.includes(base));
    assert.equal(results.results[1].units[0].text,'OPEN-8512');
    let reads=0;
    const tools={[ws+'workspace_read']:{execute:async()=>{
      reads++;
      try{return await worker('read',{file_id:file.id,expected_revision:file.revision});}
      catch(e){
        lock.stdin.end('\n');
        assert.match(e.message,/EBUSY/);throw e;
      }
    }}};
    const m=model(async function*(input,o){
      const data=await o.tools[ws+'workspace_read'].execute({});
      assert.equal(data.units[0].text,'VERIFY-93517');yield step(o,[],'stop');
    });
    await collect(agent.stream(m,messages,opts(tools),config));
    assert.equal(reads,2);
    assert.equal(agent.transient.get('s').recovery.recovered,1);
  }finally{if(!lock.stdin.writableEnded)lock.stdin.end('\n');}
  fs.appendFileSync(fixture,'-changed');
  await assert.rejects(worker('read',{file_id:file.id,expected_revision:file.revision}),/变化/);
  console.log('PASS actual Windows sharing violation isolated in batch, locked file retried once after release, revision conflict rejected');
})().catch(e=>{console.error(e);process.exitCode=1});

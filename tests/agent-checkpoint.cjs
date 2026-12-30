'use strict';
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {WorkspaceStore}=require('../chatbox/workspace-main.cjs');
const store=new WorkspaceStore(path.resolve(__dirname,'../.temp/checkpoint-'+crypto.randomUUID()),path.resolve(__dirname,'../dist'));
const session='test',workspace=store.get(session).id;
const state={session,workspace,version:1,steps:11};
const rename=fs.renameSync;
(async()=>{
  await store.checkpoint(session,workspace,state);
  let attempts=0;
  fs.renameSync=function(from,to){
    if(to.endsWith(workspace+'.json') && ++attempts<4){
      assert.equal(store.task(session).steps,11);
      throw Object.assign(Error('Transient file lock'),{code:['EPERM','EACCES','EBUSY'][attempts-1]});
    }
    return rename(from,to);
  };
  await store.checkpoint(session,workspace,{...state,steps:12});
  assert.equal(store.task(session).steps,12);assert.equal(attempts,4);
  fs.renameSync=()=>{attempts++;throw Object.assign(Error('full'),{code:'ENOSPC'});};
  await assert.rejects(store.checkpoint(session,workspace,{...state,steps:13}),/full/);
  assert.equal(attempts,5);assert.equal(store.task(session).steps,12);
  assert.equal(fs.readdirSync(path.join(store.folder,'.tasks')).length,1);
  console.log('PASS three transient Windows sharing failures, prior snapshot retained, disk full fails safely');
  const file=path.join(store.folder,'.tasks',workspace+'.json'),journal=file+'.recovery';
  fs.renameSync=(from,to)=>{
    if(to===file)throw Object.assign(Error('sharing violation'),{code:'EPERM',syscall:'rename',dest:to});
    return rename(from,to);
  };
  await store.checkpoint(session,workspace,{...state,steps:13,pending:{name:'write'}});
  const restarted=new WorkspaceStore(store.folder,path.resolve(__dirname,'../dist'));
  assert.equal(restarted.task(session).pending.name,'write');
  assert.equal(JSON.parse(fs.readFileSync(file)).steps,12);
  await restarted.checkpoint(session,workspace,{...state,steps:14,pending:{name:'write'}});
  assert.equal(restarted.task(session).steps,14);
  fs.renameSync=rename;
  await restarted.checkpoint(session,workspace,{...state,steps:15});
  assert(!fs.existsSync(journal));
  assert.equal(store.task(session).steps,15);
  fs.writeFileSync(journal,'{broken');
  assert.throws(()=>store.task(session),SyntaxError);
  store.task(session,workspace,null);assert(!fs.existsSync(journal));
  console.log('PASS locked checkpoint spills atomically, new process sees pending receipt, recovery consolidates, corrupt journal blocks stale replay');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{fs.renameSync=rename;});

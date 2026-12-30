'use strict';
// Run after tests/agent_port.py --compare. Real per-grant worker and SQLite,
// deterministic source-token extraction in place of a billed provider.
const {agent,api,model,opts,config,step,messages,collect,ws,saved}=require('./agent-harness.cjs');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {WorkspaceStore}=require('../chatbox/workspace-main.cjs');
const root=path.resolve(__dirname,'..'),base=path.join(root,'.temp','agent-compare','ds');
const truth=JSON.parse(fs.readFileSync(path.join(base,'answers.json'),'utf8')).tickets;
const store=new WorkspaceStore(path.join(root,'.temp','bulk-'+crypto.randomUUID()),path.join(root,'dist'));
const {workspace_id}=store.add('s',[path.join(base,'inputs','Tickets')]);
let reads=0,groups=0,modelCalls=0,appends=0;
api.artifact=async(s,w,a)=>{
  assert.equal(s,'s');if(a.action==='append')appends++;
  return store.worker('artifact',{...structuredClone(a),workspace_id});
};
api.workers=async()=>6;
function tool(action){
  return {execute: async a=>{
    if(action==='batch')groups++;
    if(action==='read')reads++;
    const value=await store.worker(action,{...a,workspace_id});
    return {content:[{type:'text',text:JSON.stringify(value)}]};
  }};
}
const tools={[ws+'workspace_list']:tool('list'),[ws+'workspace_read']:tool('read'),[ws+'workspace_read_batch']:tool('batch')};
const m=model(async function*(input,o){
  if(!o.tools){
    const rows=JSON.parse(input.at(-1).content[0].text);modelCalls++;
    assert(Array.isArray(rows)&&rows.length<=6);
    const answer=Object.fromEntries(rows.map(r=>[r.index,r.text.match(/RELEASE\s*\|\s*(KX-[\dA-F]+)/)[1]]));
    yield {type:'text-delta',text:JSON.stringify(answer)};yield step(o,[],'stop');return;
  }
  await o.tools[ws+'workspace_list'].execute({});
  const results=await o.tools.agent_batch.execute({key:'receipts',directory_id:'G1',mode:'text',
    goal:'Extract the RELEASE token',check:'source_token',anchor:'RELEASE',pack:true});
  assert.equal(results.completed,320,JSON.stringify(results.issues));
  yield step(o,[],'stop');
});
collect(agent.stream(m,messages,opts(tools),{...config,windowSize:49152})).then(()=>{
  assert.equal(groups,54);assert.equal(reads,0);assert.equal(modelCalls,54);assert.equal(appends,320);
  assert.deepEqual(Array.from(saved().jobs,j=>j.preview),truth);
  console.log('PASS 54 grouped reads, zero single reads, 320 exact ordered source tokens, 320 SQLite writes, deterministic worker');
}).catch(e=>{console.error(e);process.exitCode=1});

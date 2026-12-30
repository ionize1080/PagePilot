'use strict';
// Run after tests/agent_port.py --compare. No model calls or external data.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {WorkspaceStore}=require('../chatbox/workspace-main.cjs');
const root=path.resolve(__dirname,'..'),dir=path.join(root,'.temp/agent-compare/ds/inputs/Tickets');
const store=new WorkspaceStore(path.join(root,'.temp','io-bench-'+crypto.randomUUID()),path.join(root,'dist'));
async function measure(width,entries,workspace_id){
  const start=performance.now(),out=[];
  let index=0;
  async function run(){
    while(index<entries.length){
      const at=index;index+=width;
      const requests=entries.slice(at,at+width).map(r=>({file_id:r.id,expected_revision:r.revision,count:50,max_chars:3500}));
      const rows=width===1?[await store.worker('read',{workspace_id,...requests[0]})]:
        (await store.worker('batch',{workspace_id,requests,max_chars:24000})).results;
      assert.equal(rows.length,requests.length);
      rows.forEach((row,i)=>{
        assert.equal(row.file_id,requests[i].file_id);assert.equal(row.revision,requests[i].expected_revision);
        assert(!row.error&&!row.next&&row.units.length);
        out[at+i]=row.units;
      });
    }
  }
  await Promise.all([run(),run()]);
  return {ms:Math.round(performance.now()-start),out};
}
(async()=>{
  const {added,workspace_id}=store.add('io',[dir]),entries=[];
  let cursor=0;
  while(cursor!=null){
    const page=await store.worker('list',{workspace_id,directory_id:added[0].id,cursor,limit:100});
    entries.push(...page.entries);cursor=page.next_cursor;
  }
  assert.equal(entries.length,320);
  // Reverse order on the second half to mitigate warm-up drift.
  const a=await measure(1,entries.slice(0,160),workspace_id);
  const b=await measure(6,entries.slice(0,160),workspace_id);
  const c=await measure(6,entries.slice(160),workspace_id);
  const d=await measure(1,entries.slice(160),workspace_id);
  assert.deepEqual(a.out,b.out);assert.deepEqual(c.out,d.out);
  console.log(JSON.stringify({files:entries.length,serialCalls:320,groupedCalls:54,singleMs:a.ms+d.ms,groupedMs:b.ms+c.ms,identity:true}));
})().catch(e=>{console.error(e);process.exitCode=1});

'use strict';
// Recreate a real interleaving: 100 files, two archive members, 220 files.
const assert=require('node:assert/strict');
const {agent,api,model,opts,config,step,messages,collect,ws,saved}=require('./agent-harness.cjs');
const rows=Array.from({length:320},(_,i)=>({kind:'file',name:'Part-'+(i+1)+'.txt',id:'id'+(i+1),supported:true,revision:'v1'}));
const archive={kind:'file',archive:true,supported:true,name:'rules.zip',id:'archive',revision:'r1'};
const members=[{...rows[0],name:'a.docx',id:'member:1'},{...rows[0],name:'b.ppsx',id:'member:2'}];
const assets=new Map(),output=[];
let calls=0,reads=0;
api.artifact=async(s,w,r)=>{
  if(r.action==='append'){assert(!assets.has(r.key));assets.set(r.key,r.text);return;}
  if(r.action==='read')return {missing:true};
  assert.equal(r.action,'publish');
  for(const part of r.parts)output.push(assets.get(part.id));
  return {file_id:'documents:out',name:'out.docx',revision:'v1'};
};
const tools={
 [ws+'workspace_list']:{execute:async({directory_id,cursor=0})=>{
   if(!directory_id)return {entries:[{kind:'folder',id:'grant:',name:'Parts'},archive]};
   if(directory_id==='archive')return {entries:members};
   assert.equal(directory_id,'grant:');
   return {entries:rows.slice(cursor,cursor+100),next_cursor:cursor+100<rows.length?cursor+100:null};
 }},
 [ws+'workspace_read']:{execute:async({file_id})=>{
   reads++;
   return {file_id,revision:'v1',units:[{text:'VALID '+file_id,unit:1,location:'line 1'}],next:null};
 }}
};
const m=model(async function*(input,o){
  if(!o.tools){
    calls++;yield {type:'text-delta',text:JSON.parse(input.at(-1).content[0].text).value[0].text.split(' ')[1]};
    yield step(o,[],'stop');return;
  }
  const list=o.tools[ws+'workspace_list'].execute;
  await list({});await list({directory_id:'G1'});await list({directory_id:'F1'});
  for(const cursor of [100,200,300])await list({directory_id:'G1',cursor});
  const batch=o.tools.agent_batch.execute, definition={goal:'ID after marker',check:'source_token',anchor:'VALID'};
  await assert.rejects(batch({...definition,key:'unsafe',refs:['F2-F321']}),/横跨多个目录/);
  assert.equal(reads,0);
  const a=await batch({...definition,key:'first',refs:['F2-F101','F104-F321']});
  assert.equal(a.completed,318);assert.equal(reads,318);
  await assert.rejects(batch({key:'fix',from_batch:'first',directory_id:'G1',goal:'other'}),/改变任务/);
  const b=await batch({key:'fix',from_batch:'first',directory_id:'G1'});
  assert.equal(b.reused,318);assert.equal(b.completed,320);assert.equal(reads,320);
  await o.tools.agent_publish.execute({title:'manifest',parts:['batch:fix']});
  assert.deepEqual(output,rows.map(f=>f.id));
  assert.equal(calls,320);
  yield step(o,[],'stop');
});
collect(agent.stream(m,messages,opts(tools),{...config,windowSize:32768})).then(()=>{
  assert.equal(saved().handoffs.readers,3);assert.equal(saved().jobs.length,320);
  console.log('PASS mixed 320-file range rejected preflight, 318 reused, 2 missing read, ordered publication, 3 handoffs');
}).catch(e=>{console.error(e);process.exitCode=1});

'use strict';
const assert=require('node:assert/strict');
const {api,agent,model,opts,config,messages,step,collect,ws,word,saved,ctx}=require('./agent-harness.cjs');
const run=(tools,fn)=>collect(agent.stream(model(fn),messages,opts(tools),{...config,windowSize:32768}));
async function repair(){
  const n=32,docs=Array.from({length:n},(_,i)=>({kind:'file',supported:true,id:'file'+i,name:'doc'+i,revision:'v1'}));
  const tools={
    [ws+'workspace_list']:{execute:async()=>({entries:docs})},
    [ws+'workspace_read']:{execute:async({file_id})=>({file_id,revision:'v1',next:null,
      units:[{location:'p1',unit:1,text:'EXPIRED | DECOY-111\nACTIVE | '+file_id+(file_id==='file2'?' extra':'')}]})}
  };
  let stored=new Map(),requests=0;
  api.artifact=async(_s,_w,r)=>{
    if(r.action==='read')return {missing:true};
    assert.equal(r.action,'append');
    assert(!stored.has(r.key));stored.set(r.key,r.text);
    return {saved:true};
  };
  await run(tools,async function*(input,o){
    if(!o.tools){
      requests++;
      const id=JSON.parse(input[1].content[0].text).value[0].text.split('ACTIVE | ')[1].split(' ')[0];
      let text=id==='file0'?'ACTIVE | file0':id==='file1'?'"file1"':id==='file2'?'ACTIVE | file2 extra':
        id==='file3'?'ACTIVE | file2':id==='file4'?'DECOY-111':'|';
      if(JSON.stringify(input).includes('only the value, please'))text=id;
      yield {type:'text-delta',text};yield step(o,[],'stop');return;
    }
    await o.tools[ws+'workspace_list'].execute({});
    const batch=o.tools.agent_batch.execute;
    const first=await batch({key:'records',refs:['F1-F32'],goal:'copy source line',check:'source_token',anchor:'ACTIVE'});
    assert.equal(first.completed,2);
    const issues=await o.tools.agent_memory.execute({key:'issues:records'});
    assert.equal(issues.unfinished,30);
    assert.equal(issues.rows.length,12);
    assert(issues.rows.every(v=>v.status!=='done'&&v.ref!=='F1'&&v.ref!=='F2'));
    assert(!Object.hasOwn(issues,'distinctTokens'));
    assert(first.failedChecks>=6&&first.failedChecks<=8);
    assert.equal(stored.size,2);
    assert.match(first.next,/repair_hint/);
    const partial=requests;
    assert(partial<=26);
    const again=await batch({key:'records'});
    assert.equal(again.completed,2);
    assert.equal(requests,partial);
    const fixed=await batch({key:'subset',refs:['F1-F22'],from_batch:'records'});
    assert.equal(fixed.reused,2);assert.equal(fixed.linked,20);
    assert.equal(requests,partial);
    await assert.rejects(batch({key:'records',goal:'other',repair_hint:'change meaning'}),/同名/);
    const finish=await batch({key:'records',repair_hint:'only the value, please'});
    assert.equal(finish.completed,32);
    assert.equal(finish.audit.distinctTokens,32);
    assert.equal(finish.audit.duplicateTokens,0);
    assert.equal(requests,partial+30);
    assert.equal((await batch({key:'subset'})).completed,22);
    assert.equal(stored.size,32);
    assert.deepEqual([...stored.values()].sort(),docs.map(d=>d.id).sort());
    yield step(o,[],'stop');
  });
  assert.equal(saved().status,'done');assert.equal(saved().jobs.length,n);assert.equal(saved().normalized,2);
  delete api.artifact;
  console.log('PASS unique literal recovery, ambiguous and cross-source refusal, halt systemic invalid retries, repair in place, shared identities');
}
async function transient(){
  const previous=api.checkpoint, prior=api.context, old=ctx.window.pagepilot.context;
  let writes=0,reads=0,checks=0,edits=0;
  api.checkpoint=async(...args)=>{
    await previous(...args);
    if(args[2].pending&&!writes++)throw Error('EIO late snapshot ack');
  };
  api.context=async(...args)=>{if(++reads===2)throw Error('EBUSY brief context lock');return prior(...args);};
  ctx.window.pagepilot.context=async()=>{if(++checks===2)throw Error('EPIPE temporary host timeout');return old();};
  try{
    await run({[word+'pagepilot_object_edit']:{execute:async()=>{edits++;return {status:'completed'};}}},async function*(input,o){
      await o.tools[word+'pagepilot_object_edit'].execute({handle:'test-only'});
      const running=agent.active.get('s');
      await running.handoff('readers');
      yield step(o,[],'stop');
    });
    assert.equal(edits,1);assert.equal(writes,2);
    assert.equal(saved().handoffs.readers,1);assert.equal(saved().pending,null);
    assert.equal(saved().status,'done');assert(reads>=3&&checks>=3);
    console.log('PASS late checkpoint acknowledgement, transient handoff and Word identity, one write only');
  }finally{api.context=prior;api.checkpoint=previous;ctx.window.pagepilot.context=old;}
}
async function interrupted(){
  let commits=0,workers=0;
  api.artifact=async(s,w,r)=>{
    if(r.action==='publish')return {name:'test.docx',file_id:'documents:abc',revision:'r1',saved:true};
    if(r.action==='append'){
      assert.equal(r.text,'A partial result continued.');
      assert.equal(r.sources[0].id,'documents:abc');
      assert.equal(r.sources[0].revision,'r1');commits++;return {saved:true};
    }
    throw Error('unexpected '+r.action);
  };
  const tools={[ws+'workspace_read']:{execute:async args=>{
    assert.equal(args.file_id,'documents:abc');assert.equal(args.expected_revision,'r1');
    return {file_id:args.file_id,revision:'r1',units:[{location:'paragraph 1',text:'SYNTHETIC FILE TEXT'}],next:null};
  }}};
  await run(tools,async function*(input,o){
    if(!o.tools){
      workers++;
      assert(JSON.stringify(input).includes('SYNTHETIC FILE TEXT'));
      if(workers===1){yield {type:'text-delta',text:'A partial result '};yield step(o,[],'length');}
      else{assert.equal(workers,2);assert(JSON.stringify(input).includes('Continue exactly'));
        yield {type:'text-delta',text:'continued.'};yield step(o,[],'stop');}
      return;
    }
    await o.tools.agent_note.execute({key:'draft',text:'test'});
    const doc=await o.tools.agent_publish.execute({title:'test',parts:['note:draft']});
    const dispatch=o.tools.agent_tasks.execute;
    await assert.rejects(dispatch({items:[{goal:'verify',key:'bad',inputs:['D3']}]}),/找不到/);
    const result=await dispatch({items:[{goal:'verify',key:'proof',inputs:[doc.ref]}]});
    assert.equal(result[0].status,'done');
    yield step(o,[],'stop');
  });
  assert.equal(commits,1);assert.equal(workers,2);
  assert.equal(saved().meter.worker.calls,2);
  delete api.artifact;
  console.log('PASS versioned D reference, continued worker output, atomic single commit after both responses');
}
async function receipts(){
  for(const name of ['workspace_analyze','workspace_excel_edit']){
    let calls=0;
    const key=ws+name;
    await run({[key]:{execute:async()=>{
      if(++calls===1)throw Error("Error calling tool '"+name+"': [PP_NO_COMMIT] EIO");
      if(calls===2)return {file_id:'results:new',name:'result.xlsx',revision:'n1',saved:true};
      throw Error('[PP_UNCONFIRMED] invalid parameter');
    }}},async function*(_,o){
      const edit=o.tools[key].execute;
      await assert.rejects(edit({actions:[1]}),/PP_NO_COMMIT/);
      assert.equal(saved().pending,null);
      assert.equal(saved().actions.at(-1).status,'error; not published');
      assert.equal((await edit({actions:[2]})).paper_ref,'W1');
      await assert.rejects(edit({actions:[3]}),/PP_UNCONFIRMED/);
      await assert.rejects(edit({actions:[4]}),/结果不明/);
      yield step(o,[],'stop');
    });
    assert.equal(calls,3);assert(saved().pending);assert.equal(saved().status,'paused');
  }
  console.log('PASS corrected rejected writes, unconfirmed publication blocks replay for both paper tools');
}
(async()=>{await repair();await transient();await interrupted();await receipts()})().catch(e=>{console.error(e);process.exitCode=1;});

'use strict';
const assert=require('node:assert/strict');
const {agent,model,opts,config,step,messages,collect,word,ws,pair,saved,ctx,api}=require('./agent-harness.cjs');
const run=(tools,fn,extra={})=>collect(agent.stream(model(fn),messages,opts(tools),{...config,windowSize:32768,...extra}));
const context=word+'pagepilot_context',edit=word+'pagepilot_object_edit',merge=word+'merge_documents';
const first={id:'A',path:'C:\\test\\first.docx'},other={id:'B',path:'C:\\test\\second.docx'};
let active=first,revision='r1',reads=0,writes=0;
const tools={
  [context]:{execute:async a=>{
    reads++;assert.equal(active,first);
    return {document:{path:first.path,revision,totalParagraphs:1,paragraphs:[{index:1}]}};
  }},
  [edit]:{execute:async()=>{writes++;assert.equal(active,first);return {status:'completed'};}}
};
ctx.window.pagepilot.context=async()=>active;

async function windowChange(){
  const records=new Map();
  let checks=0;
  const docs=Array.from({length:105},(_,i)=>({id:'doc'+i,name:i+'.txt',kind:'file',supported:true,revision:'v1'}));
  api.artifact=async(s,w,r)=>{
    if(r.action==='read')return {missing:true};
    assert.equal(r.action,'append');assert(!records.has(r.key));records.set(r.key,r.text);
  };
  const prior=api.verifyTask;
  api.verifyTask=async()=>{checks++;assert.equal(records.size,96);return [];};
  const catalog={...tools,
    [ws+'workspace_list']:{execute:async()=>({entries:docs})},
    [ws+'workspace_read']:{execute:async({file_id})=>({file_id,revision:'v1',units:[{text:file_id,unit:1,location:'line 1'}],next:null})}
  };
  let n=0;
  try{
    await run(catalog,async function*(input,o){
      if(!o.tools){
        yield {type:'text-delta',text:JSON.parse(input.at(-1).content[0].text).value[0].text};
        yield step(o,[],'stop');return;
      }
      if(++n===1){
        await o.tools[context].execute({});
        active=other;
        await assert.rejects(o.tools[edit].execute({handle:'x'}),/已切换/);
        await o.tools[ws+'workspace_list'].execute({});
        const b=await Promise.all(['F1-F50','F51-F105'].map((ref,i)=>
          o.tools.agent_batch.execute({key:'batch'+i,refs:[ref],goal:'Read each source'})));
        assert.equal(b[0].completed+b[1].completed,105);
        assert.equal(reads,1);assert.equal(writes,0);
        await assert.rejects(o.tools[context].execute({}),/已切换/);
        active=first;
        await assert.rejects(o.tools[edit].execute({handle:'x'}),/重新读取/);
        await o.tools[context].execute({});
        await assert.rejects(o.tools[edit].execute({handle:'x'}),/重新读取/);
        yield step(o,pair('read','verified'));return;
      }
      await o.tools[edit].execute({handle:'new'});
      yield step(o,[],'stop');
    });
  }finally{api.verifyTask=prior;delete api.artifact;}
  assert.equal(writes,1);assert.equal(checks,1);
  assert.equal(saved().workerCalls,105);assert.equal(saved().handoffs.readers,1);
  assert.equal(saved().jobs.filter(j=>j.status==='done').length,105);assert.equal(saved().pending,null);
  console.log('PASS 105 work items, two batches, one 96-reader checkpoint off-target, no Word edits until original returns and fresh read is seen');
}

async function barriers(){
  const before=writes;
  await run(tools,async function*(input,o){
    const r=agent.active.get('s');
    await o.tools[context].execute({});
    revision='r2';
    await r.handoff('readers');
    await assert.rejects(o.tools[edit].execute({handle:'old'}),/快照已变化/);
    assert.equal(writes,before);assert.equal(r.state.pending,null);
    yield step(o,[],'stop');
  });
  const old=api.checkpoint;
  api.checkpoint=async(...args)=>{await old(...args);if(args[2].pending)active=other;};
  try{
    await run(tools,async function*(input,o){
      await assert.rejects(o.tools[edit].execute({handle:'before-switch'}),/已切换/);
      assert.equal(agent.active.get('s').state.pending,null);
      assert.equal(writes,before);
      yield step(o,[],'stop');
    });
  }finally{api.checkpoint=old;active=first;}
  for(const issue of ['pending','workspace']){
    const handler=api.context;
    try{
      await assert.rejects(run(tools,async function*(){
        const r=agent.active.get('s');
        if(issue==='pending')r.state.pending={name:'word_live_save'};
        else api.context=async()=>({workspace_id:'other'});
        await r.handoff('readers');
      }),issue==='pending'?/未确认/:/工作区已变化/);
    }finally{api.context=handler;}
  }
  console.log('PASS revision mismatch, switch after preflight, pending write and revoked workspace block unsafe dispatch');
}

async function legacy(){
  const prior=api.task;
  await assert.rejects(run(tools,async function*(input,o){
    await o.tools[context].execute({});
    const r=agent.active.get('s');
    r.state.jobs=[{status:'partial',count:1,key:'job1',sources:[{ref:'F1',id:'x'}]}];
    r.state.workerCalls=96;
    throw Error('old checkpoint');
  }),/old checkpoint/);
  const snapshot=saved();
  const history=[...config.history,{role:'assistant',id:'a'},{...config.history[0],id:'next',contentParts:[{type:'text',text:'继续'}]}];
  active={...first,id:'reopened'};
  try{
    api.task=async()=>structuredClone(snapshot);
    const chunks=await run(tools,async function*(input,o){
      assert(!o.tools[context]&&!o.tools[edit]&&!o.tools.agent_insert);
      assert.equal((await o.tools.agent_tools.execute({query:'pagepilot_object_edit'})).total,0);
      assert(o.tools.agent_batch);
      assert.equal(agent.active.get('s').state.documentId,first.id);
      yield step(o,[],'stop');
    },{history,answer:'b',currentTools:async()=>tools});
    assert.match(chunks[0].text,/仅接续资料/);
    for(const change of [{pending:{name:'edit'}},{actions:[{name:'edit'}]},{jobs:[]}]){
      api.task=async()=>({...structuredClone(snapshot),...change});
      await assert.rejects(run(tools,async function*(){assert.fail();},{history,answer:'c'}),/旧 Word 快照/);
    }
  }finally{api.task=prior;active=first;}
  console.log('PASS paused file jobs recovered without binding another Word instance or inheriting any write receipt');
}

async function output(){
  let calls=0,n=0,otherCalls=0;
  const text='Successfully merged 2 documents into example.docx';
  const original=({output})=>('content' in output&&Array.isArray(output.content))?{type:'content',value:output.content}:{type:'json',value:output};
  assert.throws(()=>original({output:text}),TypeError);
  const key=ws+'workspace_find',catalog={
    [merge]:{execute:async()=>{calls++;return {content:[{type:'text',text}]};},toModelOutput:original},
    [key]:{execute:async a=>{otherCalls++;assert.deepEqual(Array.from(a.extensions),['docx','doc']);return {entries:[]};}}
  };
  await run(catalog,async function*(input,o){
    if(!n++){
      await o.tools[key].execute({extensions:'["docx","doc"]'});
      await o.tools.agent_tools.execute({query:'merge_documents'});
      yield step(o,pair('discover','merge_documents'));return;
    }
    const t=o.tools[merge],args={target_filename:'example.docx',source_filenames:['a.docx','b.docx']};
    const v=await t.execute(args);
    assert.equal(v,text);assert.equal((await t.toModelOutput({output:v})).value,text);
    for(const a of [null,0,false,'',42])assert.equal((await t.toModelOutput({output:a})).value,a);
    for(const a of [{content:[{type:'image',data:'AA=='}]},{status:'completed'}])assert.deepEqual(await t.toModelOutput({output:a}),original({output:a}));
    await assert.rejects(t.execute(args),/不能自动重放/);
    yield step(o,[],'stop');
  });
  assert.equal(saved().pending,null);assert.equal(saved().status,'done');assert.equal(calls,1);assert.equal(otherCalls,1);
  console.log('PASS MCP plain text merge receipt, scalars, images, JSON and JSON-encoded extension arrays; write dispatched exactly once');
}

(async()=>{await windowChange();await barriers();await legacy();await output();})().catch(e=>{console.error(e);process.exitCode=1;});

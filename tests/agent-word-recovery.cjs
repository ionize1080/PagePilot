// The renderer must distinguish rejection before dispatch from a lost write.
'use strict';
const assert=require('node:assert/strict');
const {agent,model,opts,config,step,messages,collect,word,pair,saved,ctx,recovery}=require('./agent-harness.cjs');
const key=word+'pagepilot_replace_batch',read=word+'pagepilot_context';
const run=(tools,fn)=>collect(agent.stream(model(fn),messages,opts(tools),{...config,windowSize:32768}));
const args={expected_revision:'one',replacements:[{paragraph:2,old:'1',new:'2'}]};
function failure(o,error){
  const body=pair('e','');
  for(const msg of body)msg.content.at(-1).toolName=key;
  body[1].content[0].output={type:'error-text',value:error.message};
  return step(o,body);
}
async function conflict(){
  let reads=0,writes=0,rounds=0;
  const doc=await ctx.window.pagepilot.context();
  await run({[key]:{execute:async a=>{
    if(++writes===1)throw Error("Error calling tool 'pagepilot_replace_batch': [PP_NO_COMMIT] WORD_CHANGED");
    assert.equal(a.expected_revision,'two');
    return {status:'completed',count:1};
  }},[read]:{execute:async a=>{
    reads++;assert.equal(a.start,2);
    return {document:{...doc,revision:'two',paragraphs:[{index:2,text:'fresh test'}]}};
  }}},async function*(input,o){
    const edit=o.tools[key].execute;
    if(++rounds===1){
      const error=await edit(args).catch(e=>e);
      assert.equal(saved().pending,null);
      assert.equal(saved().actions[0].reason,'CHANGED');
      await assert.rejects(edit(args),/先用 pagepilot_context/);
      yield {type:'tool-error',toolCallId:'e',toolName:key,error};
      yield failure(o,error);return;
    }
    assert.match(JSON.stringify(input),/fresh test/);
    await edit({...args,expected_revision:'two'});
    yield step(o,[],'stop');
  });
  assert.equal(rounds,2);assert.equal(reads,1);assert.equal(writes,2);
  assert.equal(saved().status,'done');assert(!saved().pending);assert(!saved().wordReview);
  console.log('PASS typed conflict, fail closed within the same step, one bounded refresh then a newly planned edit');
}
async function uncertainReadback(){
  let rounds=0,writes=0,reads=0;
  const doc=await ctx.window.pagepilot.context();
  const chunks=await run({
    [key]:{execute:async()=>{writes++;throw Error('ECONNRESET');}},
    [read]:{execute:async()=>{reads++;return {document:{...doc,paragraphs:[{text:'retained evidence'}]}};}},
    external:{execute:async()=>{throw Error('untrusted');}}
  },async function*(input,o){
    if(++rounds===1){
      const error=await o.tools[key].execute(args).catch(e=>e);
      yield {type:'tool-error',toolName:key,toolCallId:'e',error};
      yield failure(o,error);return;
    }
    assert(!o.tools[key]&&!o.tools.external&&!o.tools.agent_insert&&!o.tools.agent_publish);
    assert(saved().pending);
    if(rounds===2){
      assert.match(JSON.stringify(input),/Read-only now/);
      const body=pair('verify',await o.tools[read].execute({}));
      for(const msg of body)msg.content.at(-1).toolName=read;
      yield step(o,body);return;
    }
    assert.match(JSON.stringify(input),/retained evidence/);
    yield {type:'text-delta',text:'checked independent material'};
    yield step(o,[],'stop');
  });
  assert.equal(reads,1);assert.equal(writes,1);assert.equal(rounds,3);
  assert.equal(saved().status,'paused');assert(saved().pending);
  assert(chunks.some(c=>c.text==='checked independent material'));
  console.log('PASS ambiguous Word write isolates all mutations, permits verification and keeps the pending receipt');
}
async function denial(){
  let count=0;
  await run({[key]:{execute:async()=>{count++;throw Error('[PP_NO_COMMIT] WORD_DENIED');}}},
  async function*(_,o){
    await assert.rejects(o.tools[key].execute(args),/DENIED/);
    await assert.rejects(o.tools[key].execute({...args,expected_revision:'two'}),/未批准/);
    assert.equal(saved().pending,null);
    yield step(o,[],'stop');
  });
  assert.equal(count,1);assert.equal(saved().actions.at(-1).status,'denied');
  console.log('PASS rejection blocks a fresh approval attempt');
}
async function unknown(){
  for(const message of ['ECONNRESET','invalid range','quoted [PP_NO_COMMIT] WORD_CHANGED',
    "Error calling tool 'workspace_analyze': [PP_NO_COMMIT] WORD_CHANGED",'[PP_NO_COMMIT] WORD_CHANGED extra',
    '[PP_UNCONFIRMED] WORD_CHANGED','recovery_required']){
    let rounds=0,count=0;
    const chunks=await run({[key]:{execute:async()=>{
      count++;
      if(message==='recovery_required')return {status:message,error:'[PP_NO_COMMIT] WORD_CHANGED'};
      throw Error(message);
    }}},async function*(_,o){
      assert.equal(++rounds,1);
      const error=await o.tools[key].execute(args).catch(e=>e);
      assert(saved().pending);
      yield {type:'tool-error',toolName:key,toolCallId:'e',error};
      yield failure(o,error);
    });
    assert.equal(count,1);assert.equal(saved().status,'paused');
    assert.match(saved().pauseReason,/未确认/);
    assert.equal(chunks.filter(c=>c.type==='finish').length,1);
  }
  console.log('PASS lost, ambiguous, forged or incomplete receipts stop at the first step, zero extra model calls');
}
(async()=>{
  assert.equal(recovery.classify('Document or selection changed during approval; read context and try again.'),'changed');
  const indexed=Error('[PP_NO_COMMIT] WORD_AMBIGUOUS@12');
  assert.equal(recovery.wordRejection(indexed,'pagepilot_replace_batch'),'AMBIGUOUS');
  assert.equal(recovery.wordRejection(indexed,'word_live_save'),undefined);
  assert.match(recovery.hint(indexed,false,key).message,/第 12 项/);
  await conflict();await denial();await unknown();await uncertainReadback();
})().catch(e=>{console.error(e);process.exitCode=1;});

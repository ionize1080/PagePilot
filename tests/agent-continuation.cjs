'use strict';
const assert=require('node:assert/strict');
const {agent,model,opts,config,messages,step,pair,collect,ws,word,saved,ctx}=require('./agent-harness.cjs');
const stream=(fn,tools={},extra={})=>collect(agent.stream(model(fn),messages,opts(tools),{...config,windowSize:32768,...extra}));
function finish(o,text,reason='stop',history=[]){
  const response=text?[...history,{role:'assistant',content:[{type:'text',text}]}]:history;
  o.pagepilotStep({text,response:{messages:response},finishReason:reason,usage:{inputTokens:220,outputTokens:11}});
  return {type:'finish',finishReason:reason,totalUsage:{inputTokens:220,outputTokens:11}};
}
async function limits(){
  const profile=(maxOutput,maxTokens)=>({
    settings:{provider:'prod',model:'configured-alias',maxTokens},
    global:{providers:{prod:{models:[{modelId:'configured-alias',contextWindow:24576,maxOutput}]}}},
    windowSize:undefined
  });
  for(const [limit,pref,expected] of [[4500,undefined,4500],[4500,3200,3200],[4500,6000,4500],[0,2048,2048]]){
    await stream(async function*(input,o){
      assert.equal(o.pagepilotOutput,expected);
      assert.equal(agent.active.get('s').state.window,24576);
      yield finish(o,'ok');
    },{},profile(limit,pref));
  }
  assert.equal(ctx.lib.recovery.classify('max_chars must be 128..60000'),'input');
  console.log('PASS configured model and session generation limits even with provider alias, Word validation error');
}
async function recover(){
  let n=0;
  const result=await stream(async function*(input,o){
    assert(++n<=12);const text='part '+n+' ';
    if(n>1)assert.match(JSON.stringify(input),/Continue exactly/);
    yield {type:'text-delta',text};yield finish(o,text,n===10?'stop':'length');
  });
  assert.equal(result.filter(c=>c.type==='finish').length,1);
  assert.equal(result.filter(c=>c.type==='text-delta').length,10);
  assert.equal(saved().status,'done');
  n=0;
  await stream(async function*(input,o){assert(++n<5);yield finish(o,'repeated paragraph','length');});
  assert.equal(n,2);assert.equal(saved().status,'paused');
  n=0;
  await stream(async function*(input,o){assert(++n<5);yield finish(o,'');});
  assert.equal(n,3);assert.match(saved().pauseReason,/可用正文/);
  n=0;
  await stream(async function*(input,o){assert(++n<3);yield finish(o,'','content-filter');});
  assert.equal(n,1);assert.match(saved().pauseReason,/限制/);
  n=0;
  const prefix='A section already delivered in full, followed by a network interruption. ';
  const chunks=await stream(async function*(input,o){
    if(++n===1){yield {type:'text-delta',text:prefix};throw Error('ECONNRESET');}
    assert.match(JSON.stringify(input),/section already delivered/);
    yield {type:'text-delta',text:'continued'};yield finish(o,'continued');
  });
  assert.equal(n,2);assert.equal(chunks.filter(c=>c.type==='text-delta').map(c=>c.text).join(''),prefix+'continued');
  console.log('PASS 10 progressive chunks, duplicate tail cutoff, empty output, filter boundary and interrupted text continuation');
}
async function repair(){
  let n=0;
  await stream(async function*(input,o){
    const data=JSON.stringify(input);
    if(++n===1){
      const call=pair('read_error','bad');
      call[1].content[0].output={type:'error-text',value:'工作表不存在'};
      yield {type:'tool-error',toolName:ws+'workspace_excel_read',toolCallId:'read_error',error:Error('工作表不存在')};
      yield step(o,call);
    }else if(n===2){
      assert(data.includes('workspace_excel_info'));
      yield finish(o,'I encountered an error.');
    }else if(n===3){
      assert(data.includes('unresolved work'));yield step(o,pair('corrected','valid cell 47'));
    }else{assert.equal(n,4);yield finish(o,'Verified cell = 47.');}
  });
  assert.equal(n,4);assert.equal(saved().status,'done');
  n=0;
  await stream(async function*(input,o){
    if(++n===1){yield finish(o,'','tool-calls',[pair('orphan','no')[0]]);return;}
    assert(!JSON.stringify(input).includes('orphan'));assert.match(JSON.stringify(input),/incomplete/);
    yield finish(o,'I verified the status.');
  });
  assert.equal(n,2);
  n=0;
  await stream(async function*(input,o){
    if(++n===1){
      const refused=pair('reject','');
      refused[1].content[0].output={type:'error-text',value:'用户已取消'};
      yield step(o,refused);
    }else{assert.equal(n,2);yield finish(o,'Canceled.');}
  });
  assert.equal(n,2);
  console.log('PASS recover from premature answer, specific Excel feedback, no orphan pair, no retry after refusal');
}
async function late(){
  let n=0,reads=0;
  const name=ws+'workspace_list';
  const live={[name]:{execute:async()=>{reads++;return {entries:[]};}},['mcp__third__unrequested']:{execute:()=>{throw Error('not allowed');}}};
  await stream(async function*(input,o){
    if(!n++){
      assert(!o.tools[name]);const page=await o.tools.agent_tools.execute({query:'workspace_list'});
      assert(page.matches.includes(name));yield step(o,pair('first','new tool'));
    }else{
      assert(!o.tools['mcp__third__unrequested']);
      await assert.rejects(o.tools[name].execute({workspace_id:'wrong'}),/不匹配/);
      await o.tools[name].execute({});yield finish(o,'ok');
    }
  },{},{currentTools:()=>live});
  assert.equal(reads,1);
  const p={toolName:'workspace_read',input:'{"file_id":"F1"}'};
  assert.equal((await ctx.lib.tools.repair({toolCall:p,tools:{[ws+p.toolName]:{}}})).toolName,ws+p.toolName);
  assert.equal(await ctx.lib.tools.repair({toolCall:{toolName:'pagepilot_object_edit'},tools:{[word+'pagepilot_object_edit']:{}}}),null);
  console.log('PASS late MCP discovery reuses scope guard, no external tool activation, exact read-only alias repair');
}
async function failureEvidence(){
  let calls=0;
  const folder=ws+'workspace_list',read=ws+'workspace_read';
  await stream(async function*(input,o){
    await o.tools[folder].execute({});
    const get=o.tools[read].execute;
    await assert.rejects(get({file_id:'F1',start:1}),/损坏/);
    await assert.rejects(get({start:1,file_id:'F1'}),/相同参数/);
    assert.equal(calls,1);
    const run=agent.active.get('s');
    assert.equal(run.state.sources[0].parseFailure.attempts,1);
    await get({file_id:'F1',start:2});
    assert.equal(calls,2);assert(!run.state.sources[0].parseFailure);
    yield finish(o,'read next section');
  },{[folder]:{execute:async()=>({entries:[{name:'bad.pdf',id:'test',kind:'file',revision:'rev',supported:true}]})},
     [read]:{execute:async({file_id,start})=>{calls++;if(start===1)throw Error('损坏');return {file_id,revision:'rev',units:[{unit:2,location:'p2',text:'verified'}]};}}});
  const state={compactions:0,summary:''};
  const budget=new ctx.lib.context.Budget(messages,{windowSize:8192,estimate:x=>Math.ceil(x.length/2),state});
  const exchange=pair('huge','ok');
  exchange[0].content[1].input={payload:'z'.repeat(42000)};
  budget.add(exchange);
  const prepared=await budget.pack({},()=>JSON.stringify({last:'saved'}));
  assert(prepared.estimated+prepared.reserve<8192);
  assert(!JSON.stringify(prepared.messages).includes('"tool-call"'));
  assert.equal(state.compactions,1);assert(budget.keys().includes('R1'));
  assert(!JSON.stringify(budget.read('R1',0)).includes('reason-huge'));
  console.log('PASS same revision rejection, different range permitted, oversized exchange offload without orphaned messages');
}
(async()=>{await limits();await recover();await repair();await late();await failureEvidence()})().catch(e=>{console.error(e);process.exitCode=1});

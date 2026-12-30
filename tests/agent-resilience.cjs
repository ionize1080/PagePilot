'use strict';
const assert=require('node:assert/strict');
const {agent,api,ctx,model,opts,config,step,messages,collect,ws,word,pair,saved,recovery:r}=require('./agent-harness.cjs');
const main=(gen,tools={},ctrl=new AbortController())=>collect(agent.stream(model(gen),messages,opts(tools,ctrl.signal),{...config,windowSize:32768}));
async function policy(){
  for(const [e,type] of [[{statusCode:403},'access'],[{statusCode:429},'throttle'],[{status:502},'network'],[{cause:{code:'ECONNRESET'}},'network'],
    ['permission denied','access'],['file used by another process','busy'],['WinError 32','busy'],['-2147418111','busy'],
    ['database is locked','busy'],['任务已取消','canceled'],['ENOSPC','space'],['ENOENT','source'],
    ['文档已切换','changed'],['不支持视觉','vision'],['invalid handle','input'],['BadZipFile','format'],['unrecognized','unknown']])
    assert.equal(r.classify(e),type);
  assert(!r.clean('Bearer 123456 sk-secret12345').includes('123'));
  assert(r.hint("Model tried to call unavailable tool 'mcp__pagepilot_workspace__agent_publish'.").next.includes('agent_publish'));
  assert.equal(r.classify('写入宽度不匹配；本批次未保存。'),'input');
  const rollback=r.hint("Error calling tool 'workspace_excel_edit': [PP_NO_COMMIT] 核对区域为空或包含 Excel 错误，本批次未保存。请先检查指定区域和公式。",false,'workspace_excel_edit');
  assert.equal(rollback.type,'input');assert.match(rollback.next,/workspace_excel_read/);
  assert.equal(r.classify('用户已取消操作'),'canceled');
  assert.equal(r.classify({code:'EIO'}),'io');
  let failures=0;
  const io=r.create({state:{steps:1},signal:new AbortController().signal,update(){}},async()=>{});
  assert.equal(await io.safe('workspace_read',async()=>{if(!failures++)throw Error('I/O device error');return 8;}),8);
  assert.equal(failures,2);
  assert(r.delayFor({responseHeaders:{'retry-after':'3'}},'throttle',0)>=3000);
  let c=0;
  const recovery=r.create({state:{steps:1},signal:new AbortController().signal,update(){}},async()=>{});
  await assert.rejects(recovery.safe('main',async()=>{c++;throw {statusCode:429,responseHeaders:{'Retry-After':'180'}};},true));
  assert.equal(c,1);
  const cap=r.create({state:{steps:1},signal:new AbortController().signal,update(){}},async()=>{});
  c=0;
  for(let i=0;i<50;i++)await assert.rejects(cap.safe('worker',async()=>{c++;throw {statusCode:503};},true));
  assert.equal(c,9);
  const cancel=new AbortController();
  const op=r.create({state:{steps:1},signal:cancel.signal,update(){}});
  c=0;
  const pending=op.safe('read',async()=>{c++;throw Error('EBUSY');});
  setTimeout(()=>cancel.abort(),15);
  await assert.rejects(pending,{name:'AbortError'});assert.equal(c,1);
  console.log('PASS failure classification, secret redaction, Retry-After, shared outage cap, cancellable backoff');
}
async function streamFailures(){
  let c=0;
  await main(async function*(input,o){
    if(++c===1)throw Error('ECONNRESET');
    yield step(o,[],'stop');
  });
  assert.equal(c,2);
  assert.equal(agent.transient.get('s').recovery.recovered,1);
  c=0;
  const chunks=await main(async function*(){c++;yield {type:'text-delta',text:'partial'};throw Error('ETIMEDOUT');});
  assert.equal(c,1);assert.equal(saved().status,'paused');
  assert.equal(chunks.at(-1).type,'finish');assert.match(chunks.at(-2).text,/保留进度/);
  let writes=0;
  c=0;
  const key=word+'pagepilot_object_edit';
  await main(async function*(input,o){
    if(++c===1){
      const value=await o.tools[key].execute({handle:'bound'});
      const response=pair('applied',value);
      for(const item of response)item.content.at(-1).toolName=key;
      step(o,response);
      throw Error('connection lost');
    }
    assert.match(JSON.stringify(input),/completed/);
    yield step(o,[],'stop');
  },{[key]:{execute:async()=>{writes++;return {status:'completed'};}}});
  assert.equal(writes,1);assert.equal(c,2);assert.equal(saved().recovery.events[0].outcome,'committed');
  const bad=pair('lost','x');bad[1].content[0].toolCallId='other';
  assert(!r.completeStep({finishReason:'tool-calls',response:{messages:bad}}));
  writes=0;
  await main(async function*(input,o){
    await assert.rejects(o.tools[key].execute({handle:'target'}),/ECONNRESET/);
    await assert.rejects(o.tools[key].execute({handle:'other'}),/结果不明/);
    yield step(o,[],'stop');
  },{[key]:{execute:async()=>{writes++;throw Error('ECONNRESET');}}});
  assert.equal(writes,1);assert(saved().pending);assert.equal(saved().status,'paused');
  console.log('PASS pre-response retry, no partial replay, completed pair salvage, missing receipt blocks writes');
}
async function toolErrors(){
  let tries=0,round=0,modified=0;
  await main(async function*(input,o){
    if(++round===1){
      const listed=await o.tools[ws+'workspace_list'].execute({});
      assert.equal(listed.entries.length,0);
      const err=new Error('工作表不存在');
      yield {type:'tool-error',toolCallId:'e',toolName:'lookup',error:err};
      const result=pair('e','');
      result[1].content[0].output={type:'error-text',value:'stack'.repeat(900)};
      yield step(o,result);
    }else{
      const body=JSON.stringify(input);
      assert.match(body,/工作表不存在/);assert.match(body,/不同参数/);assert(!body.includes('stackstack'));
      yield step(o,[],'stop');
    }
  },{[ws+'workspace_list']:{execute:async()=>++tries===1?{isError:true,content:[{type:'text',text:'WinError 32'}]}:{entries:[]}}});
  assert.equal(tries,2);assert.equal(round,2);
  await main(async function*(input,o){
    const edit=o.tools[ws+'workspace_excel_edit'].execute;
    await assert.rejects(edit({actions:[1]}),/参数/);
    const answer=await edit({actions:[2]});assert.equal(answer.saved,true);
    assert.equal((await o.tools.agent_memory.execute({key:'W1'})).name,'table.xlsx');
    yield step(o,[],'stop');
  },{[ws+'workspace_excel_edit']:{execute:async()=>{if(!modified++)throw Error('参数无效');return {saved:true,status:'saved',file_id:'results:table',name:'table.xlsx'};}}});
  assert.equal(modified,2);
  console.log('PASS transient MCP error, compact model feedback and independent parameter repair');
}
async function packed(){
  const entries=Array.from({length:15},(_,i)=>({id:'id'+i,name:i+'.txt',revision:'r1',kind:'file',supported:true}));
  const persisted=new Map();let reads=0,bulk=0,appends=0,groups=0,singles=0,lost=true;
  api.artifact=async(s,w,a)=>{
    if(a.action==='read')return persisted.get(a.key)||{missing:true};
    if(a.action==='append'){
      appends++;
      assert(!persisted.has(a.key));
      persisted.set(a.key,{text:a.text,cursor:a.cursor});
      if(lost){lost=false;throw Error('connection closed');}
      return {saved:true};
    }
    throw Error(a.action);
  };
  const tools={
    [ws+'workspace_list']:{execute:async()=>({entries})},
    [ws+'workspace_read_batch']:{execute:async({requests})=>{
      bulk++;
      if(requests[0].file_id==='id6')throw Error('BadZipFile');
      return {results:requests.map(({file_id})=>({file_id,revision:file_id==='id12'?'stale':'r1',
        units:[{text:'NEW '+(file_id==='id12'?'incorrect':file_id),unit:1,location:'line 1'}],
        next:file_id==='id14'?{start:2}:null})).reverse()};
    }},
    [ws+'workspace_read']:{execute:async({file_id})=>{
      reads++;
      if(file_id==='id7')throw Error('BadZipFile');
      const scan=file_id==='id8';
      return {file_id,revision:'r1',units:[{text:scan?'[No extractable text.]':'OLD oldID\nNEW '+file_id,visual:scan,unit:1,location:'page 1'}],next:null};
    }}};
  const m=model(async function*(input,o){
    if(!o.tools){
      const data=JSON.parse(input[1].content[0].text);
      let text;
      if(Array.isArray(data)){
        const answer=Object.fromEntries(data.map(({text},i)=>[i,text.split('NEW ')[1]]));
        groups++;
        if(data[0].text.endsWith('NEW id0')){answer[1]=answer[2];delete answer[3];}
        text=JSON.stringify(answer);
      }else{singles++;text=data.value[0].text.split('NEW ')[1];}
      yield {type:'text-delta',text};yield step(o,[],'stop');return;
    }
    await o.tools[ws+'workspace_list'].execute({});
    const run=o.tools.agent_batch.execute;
    const checked=await run({key:'records',refs:['F1-F15'],goal:'copy ID',check:'source_token',anchor:'NEW',mode:'text',pack:true});
    assert.equal(checked.pending,2);assert.equal(checked.completed,13);
    const get=key=>o.tools.agent_memory.execute({key});
    for(const key of ['batch:records','records','job:records']){
      const b=await get(key);assert.equal(b.complete,13);assert.equal(b.next,12);assert.equal(b.rows[7].status,'blocked');
    }
    for(const key of ['job:records_F2','records_F2'])assert.equal((await get(key)).text,'id1');
    await assert.rejects(run({key:'records',pack:false}),/同名/);
    await assert.rejects(o.tools.agent_publish.execute({title:'bad',parts:['batch:records']}),/未完成/);
    yield step(o,[],'stop');
  });
  m.isSupportVision=()=>false;
  try{await collect(agent.stream(m,messages,opts(tools),{...config,windowSize:32768}));}finally{delete api.artifact;}
  assert.equal(groups,3);assert.equal(singles,2);assert.equal(appends,13);
  assert.equal(saved().packed.verified,11);assert.equal(saved().packed.fallback,2);
  assert.equal(saved().status,'paused');assert.match(saved().pauseReason,/2 个子任务/);
  assert.equal(saved().images,0);assert.equal(saved().jobs.filter(j=>j.status==='done').length,13);
  assert(saved().jobs[8].error.includes('视觉'));assert.equal(reads,10);assert.equal(bulk,3);
  assert.equal(saved().jobs[12].preview,'id12');
  console.log('PASS per-source isolation, blocked ZIP and scan, no images, wrong/missing answers retried singly, ambiguous append resolved by read, batch lookup');
}
async function visionBoundary(){
  for(const explicit of [false,true]){
    const id=explicit?'custom-test-model':'deepseek-flash';
    const m=model(async function*(input,o){
      assert(!Object.hasOwn(o.tools,ws+'workspace_view'));
      assert(!Object.hasOwn(o.tools,word+'pagepilot_view'));
      assert(!JSON.stringify(input).includes('TEST_IMAGE_DATA'));
      assert(JSON.stringify(input).includes('Vision unavailable'));
      await assert.rejects(o.tools[ws+'workspace_read'].execute({}),/不支持视觉/);
      yield step(o,[],'stop');
    });
    m.modelId=id;
    const media={type:'image',image:'TEST_IMAGE_DATA',data:'TEST_IMAGE_DATA',mimeType:'image/png'};
    const previous=pair('picture',{content:[media]});
    const original=[messages[0],...previous,{role:'user',content:[...messages[1].content,media]}];
    const tools={[ws+'workspace_read']:{execute:async()=>({content:[media]})},
      [ws+'workspace_view']:{execute:async()=>{throw Error('should not execute');}},
      [word+'pagepilot_view']:{execute:async()=>{throw Error('should not execute');}}};
    await collect(agent.stream(m,original,opts(tools),{...config,windowSize:32768,settings:{model:id,provider:'test'},
      global:explicit?{providers:{test:{models:[{modelId:id,capabilities:['tool_use']}]}}}:{}}));
    assert(JSON.stringify(original).includes('TEST_IMAGE_DATA'));
  }
  console.log('PASS no image tools, pixels or old image results in text-only chats despite ambiguous provider metadata');
}
(async()=>{await policy();await streamFailures();await toolErrors();await packed();await visionBoundary()})().catch(e=>{console.error(e);process.exitCode=1});

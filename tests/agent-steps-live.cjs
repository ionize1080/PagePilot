'use strict';
// Opt-in paid test: node tests/agent-steps-live.cjs <key-file>
// Pass --deepseek-profile in place of <key-file> to use local DeepSeek.
// --paired fixes generated file contents for both providers.
// A real one-page-at-a-time tool loop. The SDK adapter exposes only
// workspace_list with this fixture's grant and page size bound by the test.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {WorkspaceStore}=require('../chatbox/workspace-main.cjs');
const {key,model:modelId,apiHost,thinking}=require('./agent-provider.cjs')(process.argv[2]);
const root=path.resolve(__dirname,'..'),base=path.join(root,'.temp','pages-'+crypto.randomUUID());
console.log('Metrics',path.basename(base),modelId);
const folder=path.join(base,'records'),store=new WorkspaceStore(path.join(base,'store'),path.join(root,'dist'));
fs.mkdirSync(folder,{recursive:true});
const marathon=process.argv.includes('--marathon');
const cache=process.argv.includes('--cache')||marathon,stress=process.argv.includes('--stress')||cache;
const count=marathon?257:cache?36:stress?129:125;
const paired=process.argv.includes('--paired'),hash=crypto.createHash('sha256');
for(let i=1;i<=count;i++){
  const hex=(field,len)=>paired?crypto.createHash('sha256').update('pp-page-1/'+field+'/'+i).digest('hex').slice(0,len*2):crypto.randomBytes(len).toString('hex');
  const filename='record-'+String(i).padStart(3,'0')+'-'+hex('name',4)+'.txt';
  const data=stress?'OBSOLETE '+hex('old',5)+'\n'+'现场记录保留完整，撤销的单号不得采纳。'.repeat((i*37)%(cache?34:78)+1)+'\nVALID Z'+hex('valid',4):'sample';
  fs.writeFileSync(path.join(folder,filename),data);
  hash.update(filename+'\0'+data+'\0');
}
const fixture=hash.digest('hex');
const session='paging',seed=store.add(session,[folder]),workspace=seed.workspace_id;
const api={workers:async()=>0,context:async()=>({workspace_id:workspace}),checkpoint:(...a)=>store.checkpoint(...a),
  verifyTask:async()=>store.worker('verify_task',{workspace_id:workspace,sources:store.task(session).sources.map(v=>({id:v.id,label:v.name,revision:v.revision}))})};
const z=new Proxy({},{get:()=>()=>z});
const ctx=vm.createContext({window:{pagepilotFiles:api,pagepilot:{context:async()=>null},dispatchEvent(){}},z$P:z,
  crypto,CustomEvent,TextEncoder,setTimeout,clearTimeout,pagepilotContexts:new Map(),pagepilotReadOnly:new Set(),
  estimateTokens:s=>Math.ceil(s.length/2.5),asSchema:()=>({jsonSchema:{type:'object'}})});
vm.runInContext(['context','recovery','steering','research','jobs','tools','harness'].map(f=>fs.readFileSync(path.join(root,'chatbox','agent-'+f+'.js'),'utf8')).join('\n')+
  '\nglobalThis.agent=pagepilotAgent',ctx);
const name='mcp__pagepilot_workspace__workspace_list';
const tools={[name]:{description:'Visit a page',execute:async({cursor})=>{
  const page=await store.worker('list',{workspace_id:workspace,directory_id:seed.added[0].id,limit:1,cursor});
  if(stress){
    const file=page.entries[0];
    const read=await store.worker('read',{workspace_id:workspace,file_id:file.id,expected_revision:file.revision,count:10});
    page.body=read.units.map(u=>u.text).join('\n');
  }
  return page;
}}};
const definition={type:'function',function:{name,description:'Inspect one page in the selected test directory. Start with cursor 0. Then use the returned next_cursor exactly. When null, use the final record to answer the user.',
  parameters:{type:'object',properties:{cursor:{type:'integer',minimum:0}},required:['cursor'],additionalProperties:false}}};
function wire(messages){
  return messages.flatMap(m=>{
    if(typeof m.content==='string')return m;
    if(m.role==='tool')return m.content.map(c=>({role:'tool',tool_call_id:c.toolCallId,content:JSON.stringify(c.output.value)}));
    const obj={role:m.role,content:m.content.filter(c=>c.type==='text').map(c=>c.text).join('\n')};
    const calls=m.content.filter(c=>c.type==='tool-call');
    if(calls.length)obj.tool_calls=calls.map(c=>({id:c.toolCallId,type:'function',function:{name:c.toolName,arguments:JSON.stringify(c.input)}}));
    return obj;
  });
}
const seen=[],files=[],started=Date.now(),wireUsage=[],cacheLog=[];
let previous;
let lastValid;
let requests=0,answer='',main=0,totals=0;
const model={modelId,isSupportVision:()=>false,isSupportSystemMessage:()=>true,isSupportToolUse:()=>true,
  async *chatStream(messages,o){
    if(++requests>(marathon?300:cache?52:175))throw Error('Test cost ceiling');
    const body={model:modelId,messages:wire(messages),temperature:0,...thinking,max_tokens:450};
    const primary=!!o.tools&&!o.pagepilotSummary;
    if(o.tools)body.tools=[definition];
    if(o.pagepilotSummary)assert(Object.values(o.tools).every(t=>!t.execute));
    if(primary)main++;
    const prefix=previous?JSON.stringify(body.messages.slice(0,previous.length))===JSON.stringify(previous):null;
    if(primary)previous=body.messages;
    const before=Date.now();
    const res=await fetch(apiHost+'/chat/completions',{
      method:'POST',redirect:'error',headers:{'Content-Type':'application/json','User-Agent':'Chatbox/1.20.3 PagePilot-QA',Authorization:'Bearer '+key},
      body:JSON.stringify(body),signal:AbortSignal.timeout(90000)});
    if(!res.ok)throw Error(modelId+' HTTP '+res.status);
    const data=await res.json(),msg=data.choices[0].message;
    const remoteMs=Date.now()-before;
    const parts=[],outputs=[];
    if(msg.content){parts.push({type:'text',text:msg.content});yield {type:'text-delta',text:msg.content};}
    for(const call of msg.tool_calls||[]){
      assert(primary,'no tools may run while summarizing');
      assert.equal(call.function.name,name);
      const args=JSON.parse(call.function.arguments);
      const item={type:'tool-call',toolName:name,toolCallId:call.id,input:args};
      parts.push(item);yield item;
      const page=await o.tools[name].execute({workspace_id:workspace,cursor:args.cursor});
      seen.push(args.cursor);files.push(page.entries[0]?.name);
      const value={next_cursor:page.next_cursor,entries:page.entries.map(({ref,name})=>({ref,name}))};
      if(stress){
        value.body=page.body;
        lastValid=value.body.match(/VALID (Z[a-f0-9]+)/)?.[1];
        assert(lastValid);
      }
      const result={type:'tool-result',toolName:name,toolCallId:call.id,output:{type:'json',value}};
      outputs.push(result);yield {...result,output:value};
    }
    const response=[{role:'assistant',content:parts}];
    if(outputs.length)response.push({role:'tool',content:outputs});
    else if(primary)answer=msg.content||'';
    const cached=data.usage.prompt_tokens_details?.cached_tokens??data.usage.prompt_cache_hit_tokens??null;
    const usage={inputTokens:data.usage.prompt_tokens,outputTokens:data.usage.completion_tokens,cachedInputTokens:cached};
    if(primary)wireUsage.push(usage);
    cacheLog.push({main,primary,prefix,input:usage.inputTokens,output:usage.outputTokens,cached,remoteMs,elapsedMs:Date.now()-started});
    fs.appendFileSync(path.join(base,'usage.ndjson'),JSON.stringify(cacheLog.at(-1))+'\n');
    totals+=data.usage.total_tokens;
    const finishReason=outputs.length?'tool-calls':data.choices[0].finish_reason;
    o.pagepilotStep({response:{messages:response},usage,text:msg.content,finishReason});
    if(main%10===0||main>=count-2||!outputs.length)console.log(JSON.stringify({main,requests,pages:seen.length,latest:seen.at(-1),tokens:totals,elapsed:Math.round((Date.now()-started)/1000)}));
    yield {type:'finish',finishReason,totalUsage:usage};
  }};
const text=stress?'Read the series of inspection reports completely. The directory tool returns the full report for each cursor. Call it exactly once per step starting at 0. Never skip any page. Always follow next_cursor, continuing until next_cursor is null. Then return only the VALID code starting with Z from the final report, never its obsolete ID or filename. No other commentary.':
  'Audit the selected folder one page at a time, to test sequential pagination. Start cursor=0, call workspace_list exactly once per step, always follow the latest next_cursor until it is null. Continue without asking. Do not skip or repeat a page. Only when next_cursor is null, reply with just the exact last file name.';
const user={id:'goal',role:'user',contentParts:[{type:'text',text}],pagepilotWorkspace:{workspace_id:workspace}};
(async()=>{
  let finishes=0;
  for await (const c of ctx.agent.stream(model,[{role:'user',content:user.contentParts}],{sessionId:session,tools,signal:new AbortController().signal},
    {session,history:[user],global:{compactionThreshold:cache ? .82 : .52},settings:{},answer:'result',windowSize:marathon?32768:cache?16384:8192})){
    if(c.type==='finish')finishes++;
  }
  const {steps,status,handoffs,compactions,workerCalls,meter}=store.task(session);
  fs.writeFileSync(path.join(base,'meter.json'),JSON.stringify(meter,null,2));
  assert.deepEqual(meter.history.map(h=>[h.input,h.output,h.cached]),wireUsage.slice(-160).map(h=>[h.inputTokens,h.outputTokens,h.cachedInputTokens]));
  assert.equal(meter.main.input,wireUsage.reduce((n,t)=>n+t.inputTokens,0));
  const summary={modelId,fixture,steps,status,requests,handoffs,compactions,workerCalls,pages:seen.length,unique:new Set(files).size,elapsedMs:Date.now()-started,
    ordered:seen.every((n,i)=>n===i),answerMatches:answer.trim()===(stress?lastValid:files.at(-1)),finishes,totalTokens:totals,seconds:Math.round((Date.now()-started)/1000)};
  const reported=cacheLog.filter(t=>t.primary&&t.cached!=null);
  Object.assign(summary,{appendOnly:cacheLog.filter(t=>t.primary&&t.prefix).length,reported:reported.length,cacheReads:reported.reduce((n,t)=>n+t.cached,0),cacheInputs:reported.reduce((n,t)=>n+t.input,0)});
  console.log(JSON.stringify(summary));fs.writeFileSync(path.join(base,'summary.json'),JSON.stringify({summary,cacheLog},null,2));
  console.log('Metrics',path.basename(base));
  assert.equal(status,'done');assert.equal(finishes,1);assert.equal(steps,count+1);assert.equal(handoffs.steps,Math.floor((steps-1)/120));
  assert.equal(summary.unique,count);assert(summary.ordered&&summary.answerMatches);assert.equal(workerCalls,0);
  console.log('PASS',count,'real tool calls, one answer,',handoffs.steps,'automatic step handoffs, all usage values matched');
})().catch(e=>{console.error(String(e.message||e).replaceAll(key,'[redacted]'));process.exitCode=1;});

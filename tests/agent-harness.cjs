'use strict';
// Deterministic stress, overflow and cancellation at the real renderer seam.
const fs=require('node:fs'), vm=require('node:vm'), path=require('node:path'), assert=require('node:assert/strict');
const workspace='w', session='s', doc={id:'doc1',path:'C:\\qa\\paper.docx'};
let saved, stale=[], activeDocument=doc, saves=0;
const api={ workers:async()=>3, context:async()=>({workspace_id:workspace}), task:async()=>structuredClone(saved),
  verifyTask:async()=>stale, checkpoint:async(s,w,v)=>{assert.equal(s,session);assert.equal(w,workspace);saved=structuredClone(v);saves++;} };
const z=new Proxy({},{get:()=>()=>z});
const ctx=vm.createContext({AbortController,setTimeout,clearTimeout,window:{pagepilotFiles:api,pagepilot:{context:async()=>activeDocument},dispatchEvent:()=>{}},
  pagepilotContexts:new Map(),pagepilotReadOnly:new Set(['pagepilot_context','pagepilot_objects']),crypto,CustomEvent,TextEncoder,estimateTokens:s=>Math.ceil(s.length/2.4),asSchema:()=>({jsonSchema:{type:'object'}}),
  z$P:z, getProviderModelContextWindowSync:()=>8192});
const modules=require('../chatbox/agent-source.cjs').bundle();
vm.runInContext(modules+'\nglobalThis.lib={agent:pagepilotAgent,context:pagepilotContextBudget,research:pagepilotResearch,tools:pagepilotAgentTools,recovery:pagepilotRecovery};',ctx);
const {agent,context,research}=ctx.lib;
const text=(role,text)=>({role,content:[{type:'text',text}]});
const messages=[{role:'system',content:'SYSTEM CONSTRAINT'},text('user','PINNED GOAL')];
const usr=(id,content)=>({id,role:'user',pagepilotWorkspace:{workspace_id:workspace},contentParts:[{type:'text',text:content}]});
const config={session,answer:'a',global:{},settings:{},history:[usr('u','PINNED GOAL')]};
const ws='mcp__pagepilot_workspace__', word='mcp__pagepilot_word__';
function model(chatStream){return{modelId:'test',isSupportToolUse:()=>true,isSupportVision:()=>true,isSupportSystemMessage:()=>true,chatStream};}
function opts(tools={}, signal=new AbortController().signal){return {sessionId:session,tools,signal};}
function step(o,response,reason='tool-calls'){
  o.pagepilotStep({response:{messages:response},finishReason:reason,usage:{inputTokens:300}});
  return {type:'finish',finishReason:reason,totalUsage:{inputTokens:300,outputTokens:50}};
}
async function collect(x){const result=[];for await(const c of x)result.push(c);return result;}
function pair(id, value) {
  return [{role:'assistant',content:[{type:'reasoning',text:'reason-'+id},{type:'tool-call',toolName:'lookup',toolCallId:id,input:{id}}]},
    {role:'tool',content:[{type:'tool-result',toolName:'lookup',toolCallId:id,output:{type:'json',value}}]}];
}
async function stress(){
  const target=process.argv.includes('--endurance')?2401:261;
  let rounds=0,rollups=0,peak=0;
  const raw=JSON.stringify(messages);
  const m=model(async function*(input,o){
    if(!o.tools){rollups++;assert(!JSON.stringify(input).includes('reason-'));yield {type:'text-delta',text:'kept progress'};yield step(o,[],'stop');return;}
    assert.equal(o.maxSteps,1);
    assert.equal(input[0].content,'SYSTEM CONSTRAINT');
    assert(JSON.stringify(input).includes('PINNED GOAL'));
    assert(!input.slice(1).some(x=>x.role==='system'));
    const ids=new Set();
    for(const m of input)for(const p of Array.isArray(m.content)?m.content:[]){
      if(p.type==='tool-call')ids.add(p.toolCallId);
      if(p.type==='tool-result')assert(ids.delete(p.toolCallId),'paired calls');
    }
    assert.equal(ids.size,0);
    const n=agent.active.get('s').state;
    assert(n.estimated+n.reserve<=n.window);
    peak=Math.max(peak,n.estimated);
    if(++rounds<target){yield step(o,pair('id'+rounds,'编号'+rounds+'a'.repeat(rounds%11?1600:56000)));return;}
    yield {type:'text-delta',text:'DONE'};yield step(o,[text('assistant','DONE')],'stop');
  });
  const chunks=await collect(agent.stream(m,messages,opts(),config));
  assert.equal(rounds,target);assert(rollups>0 && rollups<saved.compactions/2);assert.equal(saved.steps,target);
  assert.equal(saved.handoffs.steps,Math.floor((target-1)/120));assert.equal(saved.status,'done');
  assert.equal(saved.meter.history.length,160);
  assert.equal(chunks.filter(c=>c.type==='finish').length,1);
  assert.equal(JSON.stringify(messages),raw);assert(!JSON.stringify(saved).includes('reason-'));
  assert.equal(chunks.at(-1).totalUsage.inputTokens,300*(rollups+target));
  assert.equal(agent.active.size,0);
  console.log('PASS',target,'steps,',saved.handoffs.steps,'automatic continuations, 8192 token window, peak estimate',peak,'compactions',saved.compactions,'summary calls',rollups,'paired history, immutable user and no reasoning in checkpoint');
}
async function recover(){
  let attempts=0, applied=0;
  const m=model(async function*(input,o){
    if(!o.tools){yield {type:'text-delta',text:'saved'};yield step(o,[],'stop');return;}
    const a=++attempts;
    if(a===1){
      await o.tools[word+'pagepilot_object_edit'].execute({handle:'h'});
      yield step(o,pair('ok','applied'));
    }else if(a===2){throw Error('maximum context length exceeded');}
    else{assert(agent.active.get('s').budget.window<16384);yield step(o,[],'stop');}
  });
  const tools={[word+'pagepilot_object_edit']:{execute:async()=>{applied++;return {status:'completed'}}}};
  await collect(agent.stream(m,messages,opts(tools),{...config,windowSize:16384}));
  assert.equal(attempts,3);assert.equal(applied,1);assert.equal(saved.recoveries,1);
  let seen=0;
  await assert.rejects(()=>collect(agent.stream(model(async function*(){
    seen++;yield {type:'tool-call',toolName:'edit'};throw Error('context_length_exceeded');
  }),messages,opts(),config)),/context_length/);
  assert.equal(seen,1);
  assert.equal(saved.status,'paused');
  const history=[...config.history,{id:'a',role:'assistant'},usr('u2',agent.command)];
  stale=['old.xlsm'];
  await assert.rejects(()=>collect(agent.stream(m,messages,opts(),{...config,history})),/old.xlsm/);
  stale=[];activeDocument={id:'other',path:'C:\\qa\\second.docx'};
  await assert.rejects(()=>collect(agent.stream(m,messages,opts(),{...config,history})),/原文档/);
  activeDocument=doc;
  const good=model(async function*(input,o){assert(JSON.stringify(input).includes('resumedGoal'));yield step(o,[],'stop');});
  await collect(agent.stream(good,[text('user',agent.command)],opts(),{...config,answer:'b',history}));
  assert.equal(saved.answer,'b');
  console.log('PASS overflow retries only the rejected request; post-tool error, changed source, changed document, resume and same-branch checks');
}
async function parallel(){
  const state={sources:[],workspace,segments:0,images:0};
  const entries=Array.from({length:32},(_,i)=>({id:'id'+i,name:'doc'+i,kind:'file',revision:'v1',supported:true}));
  research.register(state,{entries});
  assert.equal(research.select(state.sources,[' F2..F4 ']).length,3);
  assert.throws(()=>research.select(state.sources,['G1']),/directory_id/);
  let busy=0,peak=0,reads=0,commits=0;
  const abort=new AbortController();
  const run=research.create({state,count:3,maxChars:6000,hasVision:true,signal:abort.signal,update:()=>{},
    save:async()=>{commits++;},invoke:async(name,args)=>{
      reads++;assert.equal(name,'workspace_read');assert.equal(args.workspace_id,workspace);assert.equal(args.expected_revision,'v1');
      const start=args.start;return {revision:'v1',file_id:args.file_id,units:[{unit:start,location:'page '+start,text:'evidence'}],
        next:start===4?null:{start:start+1,offset:0}};
    },generate:async(_,data)=>{busy++;peak=Math.max(peak,busy);await new Promise(r=>setTimeout(r,1));busy--;return data[0].text;}});
  await Promise.all([run({refs:['F1-F16'],focus:'A'}),run({refs:['F17-F32'],focus:'B'})]);
  assert.equal(peak,3);assert.equal(reads,96);assert.equal(commits,96);
  assert(state.sources.every(s=>s.status==='partial' && s.next.start===4 && s.evidence.length===3));
  const next=research.create({state,count:3,maxChars:6000,hasVision:true,signal:abort.signal,update:()=>{},save:async()=>{},
    invoke:async(name,args)=>{assert.equal(args.start,4);return {revision:'v1',file_id:args.file_id,units:[{unit:4,location:'page 4',text:'end'}],next:null}},
    generate:async()=> 'last note'});
  await next({refs:['F1'],focus:'A'});
  assert.equal(state.sources[0].evidence.length,4);assert.equal(state.sources[0].status,'read');
  await assert.rejects(run({refs:['F1-F25'],focus:'all'}),/16/);
  abort.abort();
  await assert.rejects(run({refs:['F1'],focus:'A'}),{name:'AbortError'});
  assert.equal(reads,96);
  research.register(state,{entries:[{...entries[1],revision:'v2'}]});assert.equal(state.sources[1].evidence.length,0);
  console.log('PASS 32 documents, 96 persisted segments, shared concurrency 3, revision invalidation and cancellation');
}
async function writes(){
  const edit = ws+'workspace_excel_edit', read = ws+'workspace_excel_read';
  let edits=0, reads=0;
  const tools={
    [ws+'workspace_view']:{execute:async()=>({content:[{type:'image',data:'sample'}]})},
    [edit]:{execute:async(args)=>{
      if (++edits===2) throw Error('connection closed');
      assert.equal(args.actions[0].file_id,'original:');
      assert.equal(args.actions[0].expected_revision,'v1');
      return {saved:true,file_id:'results:X',revision:'v2',name:'test.xlsx',verified:[
        {sheet:'Summary',returned_range:'A1',values:[['=1+1']]},
        {sheet:'Summary',returned_range:'B1',values:[[2]],formulas:[{cell:'B1',formula:'=1+1'}]}
      ]};
    }},
    [read]:{execute:async(args)=>{reads++;assert.equal(args.file_id,'results:X');assert.equal(args.expected_revision,'v2');return {};}}
  };
  const m=model(async function*(input,o){
    const run=agent.active.get(session);
    await o.tools[ws+'workspace_view'].execute({workspace_id:workspace,file_id:'raw'});
    assert.equal(run.state.images,1);
    research.register(run.state,{entries:[{id:'original:',name:'book.xlsm',kind:'file',supported:true,revision:'v1'}]});
    const write=o.tools[edit].execute;
    const value=await write({workspace_id:workspace,actions:[{op:'import_range',file_id:'F1'}]});
    assert(value.verified[0].warning.includes('TEXT'));
    assert.equal(value.paper_ref,'W1');
    const paper=JSON.parse(agent.progress(run)).verifiedPaperCells;
    assert.equal(paper.length,1);assert.equal(paper[0].cite,'test.xlsx');assert.equal(paper[0].range,'Summary!B1');
    await o.tools[read].execute({workspace_id:workspace,file_id:paper[0].cite});
    await o.tools[read].execute({file_id:'W1'});
    await assert.rejects(write({actions:[{file_id:'original',op:'import_range'}],workspace_id:workspace}),/相同的写入/);
    await assert.rejects(write({workspace_id:workspace,actions:[{op:'formula'}]}),/connection closed/);
    await assert.rejects(write({workspace_id:workspace,actions:[{op:'new'}]}),/结果不明/);
    yield step(o,[],'stop');
  });
  await collect(agent.stream(m,messages,opts(tools),config));
  assert.equal(reads,2);assert.equal(edits,2);assert(saved.pending);
  console.log('PASS version-bound file and cell citations, formula text detection, duplicate writes and lost-reply guard');
}
async function chapters(){
  const objects=word+'pagepilot_objects';
  let count=0;
  const tools={
    [objects]:{execute:async({kind})=>kind==='schema'?{schema:true}:{objects:[
      {handle:'unsafe',properties:{start:0,end:1}},{handle:'live',properties:{start:0,end:0}}]}},
    [word+'pagepilot_context']:{execute:async()=>({document:doc})},
    [word+'pagepilot_object_edit']:{execute:async args=>{
      count++;assert.equal(args.handle,'live');assert.equal(args.parameters.text,'Alpha\r\rBeta\r');
      return {status:'completed'};
    }}
  };
  const m=model(async function*(input,o){
    const run=agent.active.get(session), t=o.tools;
    await t.agent_note.execute({key:'a',text:'Alpha'});await t.agent_note.execute({key:'b',text:'Beta'});
    await t[word+'pagepilot_context'].execute({document:doc.path});
    await t[objects].execute({kind:'schema'});
    await t[objects].execute({kind:'range',scope:{start:0,end:0}});
    const insert=handle=>t.agent_insert.execute({keys:['a','b'],handle});
    await assert.rejects(insert('unsafe'),/空范围/);
    assert.equal(run.emptyRanges.get('live'),0);
    await insert('live');
    await assert.rejects(insert('live'),/空范围/);
    await assert.rejects(t.agent_note.execute({key:'b',text:'changed'}),/已插入/);
    yield step(o,[],'stop');
  });
  await collect(agent.stream(m,messages,opts(tools),config));
  assert.equal(count,1);assert(saved.notes.every(n=>n.inserted));assert(!JSON.stringify(saved).includes('"live"'));
  console.log('PASS ordered chapter assembly, verified empty range, single approved executor call and no persisted range tickets');
}
async function collection(){
  // A whole collection passes through the coordinator and its real readers.
  // Supply deterministic MCP pages and model decisions, no paid API here.
  const docs=Array.from({length:400},(_,i)=>({id:'doc-'+i,name:'file-'+i+'.txt',revision:'r'+i,kind:'file',supported:true}));
  const seen=new Set(), filler='synthetic-workspace-content '.repeat(82);
  const listing=ws+'workspace_list';
  const tools={
    [listing]:{execute:async({cursor})=>({entries:docs.slice(cursor,cursor+50)})},
    [ws+'workspace_read']:{execute:async({file_id,expected_revision})=>{
      const index=Number(file_id.slice(4));
      assert(!seen.has(index));seen.add(index);
      assert.equal(expected_revision,'r'+index);
      return {file_id,revision:expected_revision,next:null,units:[{unit:1,location:'page 1',text:filler+'token-'+index}]};
    }}
  };
  let stepId=0,turn=0,readers=0;
  const m=model(async function*(input,o){
    if(!o.tools){
      const payload=JSON.parse(input.at(-1).content[0].text);
      if(payload.units) readers++;
      yield {type:'text-delta',text:payload.units?.[0].text.split(' ').at(-1)||'handoff'};
      yield step(o,[],'stop');return;
    }
    const state=agent.active.get(session).state;
    assert(state.estimated+state.reserve<=8192);
    assert(!JSON.stringify(input).includes(filler));
    const next=state.sources.filter(s=>s.status!=='read').slice(0,16);
    let name,args;
    if(state.sources.length<docs.length){name=listing;args={workspace_id:workspace,cursor:state.sources.length};}
    else if(next.length){name='agent_research';args={refs:next.map(n=>n.ref),focus:'identifier'};}
    else {yield step(o,[],'stop');return;}
    const value=await o.tools[name].execute(args);
    const response=pair(String(++stepId),value);
    response.forEach(m=>m.content.forEach(p=>{if(p.toolName)p.toolName=name;}));
    response[0].content.at(-1).input=args;
    yield step(o,response);
  });
  const chunks=await collect(agent.stream(m,messages,opts(tools),{...config,answer:'collection-'+(++turn)}));
  assert.equal(saved.status,'done');assert.equal(chunks.filter(c=>c.type==='finish').length,1);
  assert.equal(saved.handoffs.readers,4);assert.equal(saved.workerCalls,400);
  assert.equal(turn,1);assert.equal(readers,400);assert.equal(seen.size,400);
  assert.equal(saved.segments,400);assert(saved.compactions>=4);
  saved.sources.forEach((s,i)=>{assert.equal(s.status,'read');assert.equal(s.evidence[0].note,'token-'+i);});
  console.log('PASS 400 unique files across',turn,'turns,',saved.compactions,'compactions, all 400 evidence markers retained, no repeated reads');
}
async function barriers(){
  const original=api.verifyTask, originalWorkers=api.workers;
  try{
    for(const mode of ['cancel','stale','success']){
      const controller=new AbortController();
      const done=new Map(),published=[];
      let checks=0,modelCalls=0,listings=0;
      api.workers=async()=>6;
      api.verifyTask=async()=>{
        checks++;
        assert.equal(done.size,96*checks);
        assert.equal(saved.jobs.filter(j=>j.status==='done').length,done.size);
        if(mode==='cancel')controller.abort();
        return mode==='stale'?['changed.txt']:[];
      };
      api.artifact=async(s,w,r)=>{
        if(r.action==='read')return {missing:true};
        if(r.action==='append'){
          assert.equal(r.index,0);assert(!done.has(r.key));
          done.set(r.key,r.text);return;
        }
        assert.equal(r.action,'publish');
        for(const part of r.parts)published.push(done.get(part.id));
        return {file_id:'documents:out',name:'out.docx',revision:'v1'};
      };
      const docs=Array.from({length:205},(_,i)=>({kind:'file',id:'example'+i,name:(205-i)+'.txt',revision:'v1',supported:true}));
      const tools={
        [ws+'workspace_list']:{execute:async({cursor,directory_id})=>{
          if(!directory_id)return {entries:[{kind:'folder',id:'abcdef:',name:'base'}]};
          assert.equal(directory_id,'abcdef:');listings++;
          return {entries:docs.slice(cursor,cursor+100),next_cursor:cursor+100<docs.length?cursor+100:null};
        }},
        [ws+'workspace_read']:{execute:async({file_id})=>({file_id,revision:'v1',units:[{text:file_id,unit:1,location:'line 1'}],next:null})}
      };
      const m=model(async function*(input,o){
        if(!o.tools){
          modelCalls++;
          yield {type:'text-delta',text:JSON.parse(input.at(-1).content[0].text).value[0].text};
          yield step(o,[],'stop');return;
        }
        const root=await o.tools[ws+'workspace_list'].execute({workspace_id:workspace});
        assert.equal(root.entries[0].directory_id,'G1');
        const result=await o.tools.agent_batch.execute({key:'all',directory_id:'G1',goal:'Extract code'});
        assert.equal(result.completed,205);assert.equal(result.pending,0);
        await o.tools.agent_batch.execute({key:'all'});
        await assert.rejects(o.tools.agent_batch.execute({key:'all',goal:'different'}),/同名/);
        await o.tools.agent_publish.execute({title:'Ordered',parts:['batch:all']});
        yield step(o,[],'stop');
      });
      const execute=()=>collect(agent.stream(m,messages,opts(tools,controller.signal),config));
      if(mode==='success'){
        await execute();assert.equal(checks,2);assert.equal(saved.handoffs.readers,2);
        assert.deepEqual(published,docs.map(d=>d.id).reverse());assert.equal(modelCalls,205);
      }else{
        await assert.rejects(execute,mode==='stale'?/changed\.txt/:{name:'AbortError'});
        assert.equal(modelCalls,96);assert.equal(checks,1);assert.equal(saved.status,'paused');
        assert.equal(published.length,0);assert.equal(saved.handoffs.readers,0);
      }
      assert.equal(listings,3);assert.equal(saved.peak,6);
    }
    api.workers=async()=>0;
    let attempts=0;
    await collect(agent.stream(model(async function*(input,o){
      if(!o.tools){yield step(o,[],'stop');return;}
      assert(!o.tools.agent_research&&!o.tools.agent_tasks&&!o.tools.agent_batch);
      yield step(o,pair('loop'+(++attempts%2),'no change'));
    }),messages,opts(),config));
    assert.equal(saved.status,'paused');assert.equal(attempts,8);assert.equal(saved.workerCalls,0);
    console.log('PASS 205-file batch sorted across pages, shared six-worker drain, stale/cancel at 96, no duplicate jobs, delegated tools disabled, alternating-loop guard');
  }finally{api.verifyTask=original;api.workers=originalWorkers;delete api.artifact;}
}
async function checkedBatch(){
  let calls=0,commits=0;
  const docs=[{kind:'file',id:'foo',name:'foo.txt',revision:'v1',supported:true}];
  const tools={
    [ws+'workspace_list']:{execute:async()=>({entries:docs})},
    [ws+'workspace_read']:{execute:async()=>({file_id:'foo',revision:'v1',units:[{text:'UNLISTED BAD-13\nLISTED GOOD-42',unit:1,location:'line 1'}],next:null})}
  };
  api.artifact=async(s,w,r)=>{
    if(r.action==='read')return {missing:true};
    assert.equal(r.action,'append');assert.equal(r.text,'GOOD-42');commits++;
  };
  const m=model(async function*(input,o){
    if(!o.tools){
      const text=['BAD-13','GOOD-4','GOOD-42','copied\nextra','copied\nextra','copied\nextra'][calls++];
      yield {type:'text-delta',text};yield step(o,[],'stop');return;
    }
    await o.tools[ws+'workspace_list'].execute({workspace_id:workspace});
    const checked=await o.tools.agent_batch.execute({key:'one',refs:['F1'],goal:'Pick the ID',check:'source_token',anchor:'LISTED'});
    assert.equal(checked.completed,1);assert.equal(checked.rechecks,2);
    const blocked=await o.tools.agent_batch.execute({key:'two',refs:['F1'],goal:'Pick a line',check:'line'});
    assert.equal(blocked.pending,1);assert.equal(blocked.rechecks,2);
    await assert.rejects(o.tools.agent_publish.execute({title:'Must not publish',parts:['batch:two']}),/未完成/);
    yield step(o,[],'stop');
  });
  try{await collect(agent.stream(m,messages,opts(tools),config));}finally{delete api.artifact;}
  assert.equal(commits,1);assert.equal(calls,6);assert.equal(saved.workerCalls,6);
  console.log('PASS selected-line and whole-token validation, only verified output committed, two retries then block publication');
}
async function direct(){
  const before=JSON.stringify(saved),count=saves;
  let steps=0;
  const m=model(async function*(input,o){
    if(++steps===1){
      yield {type:'text-delta',text:'</thi'};yield {type:'text-delta',text:'nk>\n'};
      yield {type:'text-end'};yield {type:'status',status:'tools'};
      yield {type:'tool-call',toolName:ws+'workspace_read'};
      await o.tools[ws+'workspace_read'].execute({workspace_id:workspace,file_id:'known'});
      yield {type:'tool-result',toolName:ws+'workspace_read',output:{name:'a'}};
      yield step(o,pair('read','ok'));return;
    }
    assert.equal(agent.active.get(session).state.workerCalls,0);
    yield {type:'text-delta',text:'</think>'};yield {type:'text-delta',text:' is a literal tag'};
    yield step(o,[],'stop');
  });
  m.modelId='qwen3.8-flash';
  const chunks=await collect(agent.stream(m,messages,opts({[ws+'workspace_read']:{execute:async()=>({name:'a'})}}),config));
  assert.equal(chunks.filter(c=>c.type==='text-delta').map(c=>c.text).join(''),'</think> is a literal tag');
  assert.equal(chunks.filter(c=>c.type==='text-end').length,1);
  assert.equal(steps,2);assert.equal(saves,count);assert.equal(JSON.stringify(saved),before);
  console.log('PASS zero-delegate lookup preserves prior checkpoint, split orphan Qwen marker suppressed, literal tag retained');
}
async function size(){
  const original=[text('user','BEGIN'+'x'.repeat(50000)+'END')];
  const b=new context.Budget(original,{windowSize:8192,estimate:s=>s.length/2,state:{summary:'',compactions:0},summarize:async()=>{throw Error('offline')}});
  b.add(pair('large','y'.repeat(30000)));
  const packet=await b.pack({},()=> 'saved constraints');
  assert(packet.estimated+packet.reserve<=8192);
  assert(JSON.stringify(packet.messages).includes('BEGIN')&&JSON.stringify(packet.messages).includes('END'));
  assert.equal(b.read('input',50005).value,'END');
  assert(b.read('R1',500).value.startsWith('yyy'));
  b.add(pair('large2','v'.repeat(3000)));
  await b.pack({},()=> 'saved constraints');
  b.add(pair('large3','z'.repeat(3000)));
  await b.pack({},()=> 'saved constraints');assert(b.state.compactions>=1);
  console.log('PASS oversized prompt and tool paging, fallback when summarizer fails');
}
async function steering(){
  let calls=0,writes=0;
  const win=ctx.window;
  win.pagepilotWorkspaceSession=()=>session;
  const key=ws+'workspace_excel_edit';
  const m=model(async function*(input,o){
    if(o.pagepilotDialogue){
      yield {type:'text-delta',text:JSON.stringify({intent:'change'})};
      yield {type:'finish',finishReason:'stop'};return;
    }
    const run=agent.active.get(session);
    if(++calls===1){
      assert.equal(win.pagepilotFollowup('wrong',false),true);
      win.pagepilotWorkspaceSession=()=>'other';
      assert(!win.pagepilotFollowup('other task',false));
      win.pagepilotWorkspaceSession=()=>session;
      assert.throws(()=>win.pagepilotFollowup('attached',true),/移除附件/);
      assert.throws(()=>win.pagepilotFollowup('a'.repeat(6001),false),/6000/);
      assert(win.pagepilotFollowup('  second <img>  ',false));
      await assert.rejects(o.tools[key].execute({actions:[]}),/新要求/);
      assert(run.waiting());
      yield step(o,[text('assistant','interim')],'stop');
      return;
    }
    assert(!run.waiting());
    assert(JSON.stringify(input).includes('second <img>'));
    assert(!JSON.stringify(input).includes('other task'));
    if(calls===2){
      assert.equal(input.at(-1).role,'user');
      assert.equal((await o.tools.agent_memory.execute({key:'updates'})).text,'wrong\n\nsecond <img>');
      yield {type:'text-delta',text:'in progress'};
      win.pagepilotFollowup('final update',false);
      yield step(o,[text('assistant','in progress')],'stop');
      return;
    }
    assert.equal(calls,3);
    assert(JSON.stringify(input).includes('final update'));
    yield step(o,[text('assistant','updated')],'stop');
  });
  const chunks=await collect(agent.stream(m,messages,opts({[key]:{execute:()=>writes++}}),config));
  assert.equal(chunks.filter(c=>c.type==='finish').length,1);
  assert.equal(writes,0);assert.equal(calls,3);
  assert.equal(saved.status,'done');assert.deepEqual(saved.updates.map(u=>u.delivered),[2,2,3]);
  assert.equal(win.pagepilotFollowup('done',false),false);
  assert(chunks.some(c=>c.text?.includes('\\<img\\>')));
  console.log('PASS live steering during final step, pending write suppression, cross-chat guard and three ordered updates');
}
async function measured(){
  const toolCall={toolCallId:'a',toolName:ws+'agent_note',input:'{"key":"memo","text":"verified"}'};
  const repair=ctx.lib.tools.repair;
  const fixed=await repair({toolCall,tools:{agent_note:{}}});
  assert.equal(fixed.input,toolCall.input);assert.equal(fixed.toolName,'agent_note');
  for(const name of ['agent_publish','agent_insert','agent_batch','workspace_excel_edit']){
    assert.equal(await repair({toolCall:{...toolCall,toolName:ws+name},tools:{[name]:{}}}),null);
  }
  const original={type:'tool-result',toolName:word+'pagepilot_view',output:{content:[
    {type:'text',text:JSON.stringify({width:730,height:240,region:[310,120,700,370]})},
    {type:'image',data:'image bytes'}
  ]}};
  const chat=agent.forChat(original);
  assert.equal(chat.output.width,730);assert(!JSON.stringify(chat).includes('image bytes'));
  assert.equal(original.output.content[1].data,'image bytes');
  console.log('PASS exact local tool repair, edit refusal and media-free Chatbox receipts');
  const state={compactions:0,steps:1};
  const b=new context.Budget(messages,{state,windowSize:32768,output:6000,estimate:t=>t.length/2.5,summarize:async()=>''});
  const media=pair('img',null);
  media[1].content[0].output={type:'content',value:[{type:'text',text:'reference page 4'},{type:'image-data',data:'Pixels'.repeat(20000),mediaType:'image/jpeg'}]};
  b.add(media);
  const p=await b.pack({},()=> '');
  assert(JSON.stringify(p.messages).includes('Pixels'));
  b.add(pair('more','new text'));
  const q=(await b.pack({},()=>'')).messages;
  assert.equal(JSON.stringify(q.slice(0,p.messages.length)),JSON.stringify(p.messages));
  assert(JSON.stringify(q).includes('Pixels'));
  b.add(pair('after','new observation'.repeat(3400)));
  const r=JSON.stringify((await b.pack({},()=>'')).messages);
  assert(!r.includes('Pixels')&&state.compactions===1);
  assert(JSON.stringify(media).includes('Pixels'));
  b.lastEstimate=21000;
  b.observe({inputTokens:22300,outputTokens:340,cachedInputTokens:8100});
  assert.equal(state.meter.highWater,1);assert.equal(b.pressure,2);
  assert.equal(state.meter.main.peakTotal,22640);
  b.observe({inputTokens:{total:9999,cacheRead:7600},outputTokens:{total:83}},'worker');
  b.observe({prompt_tokens:2155,completion_tokens:39},'summary');
  assert.equal(state.meter.worker.peakTotal,10082);assert.equal(state.meter.summary.input,2155);
  assert.equal(state.meter.main.input,22300);
  b.observe({inputTokens:12100});b.observe({inputTokens:13000});assert.equal(b.pressure,0);
  for(let i=0;i<160;i++)b.observe({});
  assert.equal(state.meter.history.length,160);assert.equal(state.meter.history.at(-1).input,null);
  console.log('PASS measured vs estimated tokens, cache accounting, high-water hysteresis, bounded history and media retirement');
}
async function prefixCache(){
  let previous,steps=0,warm=0,stable=0,attempts=0,writes=0,baseTools,folds=0;
  const key=ws+'workspace_read', unavailable=word+'unrelated';
  const live=opts({[key]:{description:'read',execute:async()=>({})},[unavailable]:{execute:()=>writes++}});
  live.providerOptions={recipe:{reasoningEffort:'high',mode:'unchanged'}};
  const m=model(async function*(input,o){
    const run=agent.active.get(session),b=run.budget;
    if(o.pagepilotDialogue){
      yield {type:'text-delta',text:JSON.stringify({intent:'change'})};
      yield {type:'finish',finishReason:'stop'};return;
    }
    if(o.pagepilotSummary){
      attempts++;
      assert.deepEqual(o.providerOptions,live.providerOptions);
      assert.equal(o.pagepilotOutput,b.output);
      assert.equal(o.sessionId,live.sessionId);
      assert.equal(JSON.stringify(input.slice(0,-1)),previous);
      assert.equal(JSON.stringify(Object.keys(o.tools)),baseTools);
      assert(Object.values(o.tools).every(t=>!t.execute&&!t.onInputAvailable));
      if(attempts===1){yield {type:'tool-call',toolName:unavailable};return;}
      warm++;
      yield {type:'text-delta',text:'checkpoint'};
      yield {type:'finish',finishReason:'stop',totalUsage:{prompt_tokens:2400,completion_tokens:3,prompt_cache_hit_tokens:2200}};return;
    }
    if(!o.tools){yield {type:'text-delta',text:'fallback'};yield step(o,[],'stop');return;}
    if(steps){
      if(folds===run.state.compactions){
        assert.equal(JSON.stringify(input.slice(0,JSON.parse(previous).length)),previous);
        stable++;
      }
      assert.equal(JSON.stringify(Object.keys(o.tools)),baseTools);
    }else{
      baseTools=JSON.stringify(Object.keys(o.tools));
      await o.tools.agent_tools.execute({query:'workspace_read'});
    }
    if(steps>=3)assert(JSON.stringify(input).includes('DISTINCT UPDATE'));
    if(++steps===3)run.submit('DISTINCT UPDATE');
    if(steps===26){
      yield step(o,[],'stop');return;
    }
    folds=run.state.compactions;
    previous=JSON.stringify(input);
    const reply=pair('r'+steps,'DATA'+steps+'x'.repeat(1400));
    reply[0].content.unshift({type:'text',text:'Unindexed fact '+steps});
    const n=Math.floor(run.state.estimated*.88);
    const usage={inputTokens:n,outputTokens:20,inputTokenDetails:{cacheReadTokens:Math.floor(n*.8)}};
    o.pagepilotStep({response:{messages:reply},finishReason:'tool-calls',usage});
    yield {type:'finish',finishReason:'tool-calls',totalUsage:usage};
  });
  await collect(agent.stream(m,messages,live,{...config,windowSize:15500}));
  assert(warm>=1&&attempts===warm+1&&stable>15);
  assert.equal(writes,0);assert.equal(saved.meter.warmSummaries,warm);
  assert.equal(saved.meter.summary.cacheReads,warm*2200);
  assert.equal(saved.meter.main.cacheReports,25);
  const measure=new context.Budget(messages,{state:{steps:0},windowSize:20000,estimate:t=>t.length/2});
  for(const details of [undefined,0,500,1200])measure.observe({prompt_tokens:1000,prompt_tokens_details:{cached_tokens:details}});
  const stats=measure.state.meter.main;
  assert.equal(stats.cacheReads,500);assert.equal(stats.cacheReports,2);assert.equal(stats.cacheInputs,2000);
  console.log('PASS prefix-stable request history and tools, steering, inherited settings, inert summary branch, rejection fallback and weighted cache counters');
}
async function snapshot(){
  await prefixCache();
  let hit=0;
  const key=word+'pagepilot_context', tools={[key]:{execute:async a=>{
    assert(!Object.hasOwn(a,'document'));
    hit++;return {document:{revision:hit>1?'changed':'r1',totalParagraphs:55,truncated:true,nextStart:2,nextOffset:0,paragraphs:[{index:1}]}};
  }}};
  const m=model(async function*(input,o){
    await assert.rejects(o.tools[key].execute({start:1,document:'wrong.docx'}),/绑定不一致/);
    await o.tools[key].execute({start:1,document:doc.path});
    await o.tools.agent_note.execute({key:'plan',text:'carry on'});
    yield step(o,[],'stop');
  });
  await collect(agent.stream(m,messages,opts(tools),config));
  const resume={...config,history:[...config.history,{role:'assistant',id:'a'},usr('next',agent.command)],answer:'next-result'};
  await assert.rejects(collect(agent.stream(m,messages,opts(tools),resume)),/快照已变化/);
  assert.equal(hit,2);
  console.log('PASS changed Word revision invalidates explicit resume before the model or writes run');
}
if(require.main===module){
  (async()=>{await stress();await recover();await parallel();await size();await writes();await chapters();await collection();await barriers();await checkedBatch();await direct();await steering();await measured();await snapshot();assert(saves>=100)})().catch(error=>{console.error(error);process.exitCode=1;});
}else module.exports={...ctx.lib,api,ctx,model,opts,config,step,messages,collect,ws,word,pair,saved:()=>saved};

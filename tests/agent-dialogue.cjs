'use strict';
// Focused races at the same seam used by the desktop adapter.
const assert=require('node:assert/strict'),vm=require('node:vm');
const {ctx,agent,model,messages,opts,step,config,collect,ws,saved}=require('./agent-harness.cjs');
const {scheduler,steering,decisions}=vm.runInContext('({scheduler:pagepilotScheduler,steering:pagepilotSteering,decisions:pagepilotDecisions})',ctx);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function ordered(){
  const log=[];let shares=0,active=0,peak=0;
  const c=new AbortController(),s=scheduler.create({signal:c.signal,width:2,onShare:()=>shares++});
  const read=(k,ms)=>s.read(k,async()=>{
    active++;peak=Math.max(peak,active);await sleep(ms);active--;return k;
  },v=>log.push(v));
  await Promise.all([read('a',24),read('b',5),read('a',5),read('c',2),s.serial(async()=>{
    assert.equal(active,0);log.push('write');await sleep(5);log.push('done');
  }),read('a',1)]);
  assert.deepEqual(log,['a','b','a','c','write','done','a']);
  assert.equal(peak,2);assert.equal(shares,1);
  await assert.rejects(s.read('old',()=>Promise.reject(Error('changed')),()=>{}),/changed/);
  await read('old',0);assert.equal(shares,1);
  const work=[read('x',7),read('y',7),read('z',7),s.serial(()=>assert.fail('late write'))];
  await sleep(2);c.abort();
  assert((await Promise.allSettled(work)).every(x=>x.status==='rejected'&&x.reason.name==='AbortError'));
  await s.settle();assert.equal(active,0);assert.equal(log.at(-1),'old');
  console.log('PASS bounded dispatch, coalescing, order, failure eviction, serial mutation and abort drain');
}
async function concurrent(){
  let calls=0,side=0,writes=0;
  const edit=ws+'workspace_excel_edit';
  const stream=model(async function*(input,o){
    if(o.pagepilotDialogue){
      assert(!o.tools);assert.equal(o.maxSteps,1);side++;
      const snapshot=JSON.parse(input.at(-1).content[0].text);
      const reply=[
        {intent:'question',answer:'答复仅供参考'},
        {intent:'clarify',answer:'请确认范围。'},
        {intent:'both',answer:'按要求调整。',change:'按月分组。'}
      ][side-1];
      if(side===2)assert.equal(snapshot.recent[0][1],'答复仅供参考');
      await sleep(4);
      yield {type:'text-delta',text:JSON.stringify(reply)};
      yield {type:'finish',finishReason:'stop',totalUsage:{inputTokens:100,outputTokens:9}};
      return;
    }
    const run=agent.active.get('s');
    if(!calls++){
      run.submit('进度如何？');run.submit('这个呢？');
      await run.settleInbox();
      assert.equal(run.state.updates.length,0);
      assert.equal(run.state.goal,'PINNED GOAL');
      assert.equal(run.state.dialogue[1].intent,'clarify');
      run.submit('如何对账？按月分组。');
      await assert.rejects(o.tools[edit].execute({actions:[]}),/新要求/);
      assert(!run.state.pending);assert(!writes);
      yield step(o,[],'stop');return;
    }
    assert.equal(run.state.goal,'PINNED GOAL\n按月分组。');
    assert(!/如何对账|答复仅供参考|这个呢/.test(JSON.stringify(input)));
    assert(JSON.stringify(input).includes('按月分组'));
    yield {type:'text-delta',text:'完成'};yield step(o,[],'stop');
  });
  const events=await collect(agent.stream(stream,messages,opts({[edit]:{execute:async()=>writes++}}),config));
  assert.equal(calls,2);assert.equal(side,3);assert.equal(saved().meter.dialogue.input,300);
  assert.equal(events.filter(e=>e.type==='finish').length,1);
  assert.throws(()=>steering.parse('{"intent":"both","answer":"ok","change":"覆盖"}','进度？改标题'),/unquoted/);
  const s={status:'running',steps:1,goal:'G',jobs:[],actions:[],cells:[]},controller=new AbortController();
  const run={state:s,signal:controller.signal,save:async()=>{},update(){},budget:{add:()=>{}}};
  steering.bind(run,async()=>'{broken');run.submit('能解释吗？');await run.settleInbox();
  assert.equal(s.dialogue[0].intent,'review');run.takeUpdates();assert.equal(s.goal,'G');assert.equal(steering.pinned(s),'');
  console.log('PASS live replies, mixed intent exact quote, no tools, isolated Q&A, malformed JSON and pre-write guard');
}
async function interruptThinking(){
  let requests=0,aborts=0,questions=0;
  const original=new AbortController();
  const stream=model(async function*(input,o){
    if(o.pagepilotDialogue){
      const q=JSON.parse(input.at(-1).content[0].text).message.endsWith('?');
      if(q)questions++;
      yield {type:'text-delta',text:JSON.stringify(q?{intent:'question',answer:'未写入。'}:{intent:'change'})};
      yield {type:'finish',finishReason:'stop'};return;
    }
    const run=agent.active.get('s');
    if(++requests===1){
      assert.notEqual(o.signal,original.signal);
      yield {type:'reasoning-delta',text:'working'};
      for(let i=0;i<7;i++){
        run.submit('进度 '+i+'?');await run.settleInbox();
        assert(!o.signal.aborted);
      }
      const blocked=new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('stale inference still running')),1500);
        o.signal.addEventListener('abort',()=>{clearTimeout(timer);aborts++;reject(o.signal.reason);},{once:true});
      });
      run.submit('停止原稿，改写立项审批单');
      await blocked;assert.fail('obsolete response');
    }
    assert(!o.signal.aborted&&!original.signal.aborted);
    assert.match(JSON.stringify(input),/改写立项审批单/);
    assert(!JSON.stringify(input).includes('进度 6'));
    yield {type:'text-delta',text:'完成'};yield step(o,[],'stop');
  });
  const chunks=await collect(agent.stream(stream,messages,opts({},original.signal),config));
  assert.equal(requests,2);assert.equal(aborts,1);assert.equal(questions,7);
  assert.equal(saved().status,'done');assert.equal(saved().steps,1);
  assert.equal(chunks.filter(e=>e.type==='finish').length,1);
  console.log('PASS seven progress questions, abort obsolete inference only, apply new goal without replay');
}
async function decision(){
  const form={question:'哪一份？',reason:'只有用户知道。',options:['甲','乙']};
  for(const mode of ['option','input','skip','timeout','abort','superseded']){
    const c=new AbortController(),state={steps:4};
    const run={state,signal:c.signal,save:async()=>{},waiting:()=>false,responding:()=>false,update(){}};
    decisions.bind(run);
    const first=run.askUser(form);
    const d=state.decision;
    assert.equal((await run.askUser(form)).status,'suppressed');
    assert(!run.resolveDecision('other','乙','option'));
    assert(!run.resolveDecision(d.id,'丙','option'));
    assert(!run.resolveDecision(d.id,'   '));assert(run.decisionBarrier());
    if(mode==='abort')c.abort();
    else if(mode==='superseded')run.endDecision(mode);
    else if(mode==='timeout'){d.deadline=Date.now()-1;assert(!run.resolveDecision(d.id,'甲','option'));}
    else assert(run.resolveDecision(d.id,mode==='option'?'乙':'丙',mode));
    if(mode==='abort')await assert.rejects(first,{name:'AbortError'});
    else{
      const value=await first;
      if(['option','input'].includes(mode)){
        assert.equal(value.answer,mode==='input'?'丙':'乙');
        assert(decisions.pinned(state).includes(value.answer));
      }else{assert(!value.answer);assert(value.guidance.includes('No user choice'));}
      const last=state.decision;
      state.steps++;
      assert(!run.decisionBarrier());
      decisions.bind(run);await run.askUser(form);assert.equal(state.decision,last);
      assert(!run.resolveDecision(d.id,'late'));
    }
  }
  console.log('PASS once per task, timeout never chooses, free text, option, skip, supersession, abort and stale response');
}
(async()=>{await ordered();await concurrent();await interruptThinking();await decision();})().catch(e=>{console.error(e);process.exitCode=1;});

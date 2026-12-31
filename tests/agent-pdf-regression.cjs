'use strict';
const assert=require('node:assert/strict');
const {agent,model,opts,config,step,messages,collect,ws,saved,api}=require('./agent-harness.cjs');
const live=process.argv.includes('--qwen-profile')?require('./agent-provider.cjs')('--qwen-profile'):null;
const sample=Array.from({length:240},(_,i)=>'ITEM '+String(i).padStart(3,'0')+'    REF alpha beta 12345\n').join('');
const args={...config,windowSize:65536};
async function test(mode){
  const pos=[],savedChunks=[],sizes=[],returnReasons=[];
  let calls=0;
  const docs=[{kind:'file',id:'pdf',name:'synthetic.pdf',revision:'rev1',supported:true}];
  const literal=mode==='verbatim';
  const src=literal?('X'.repeat(15999)+'😀'+'C'.repeat(17009)):sample;
  const input=Array.from(src);
  const tools={
    [ws+'workspace_list']:{execute:async()=>({entries:docs})},
    [ws+'workspace_read']:{execute:async({start,offset,expected_revision,max_chars})=>{
      assert.equal(start,1);assert.equal(expected_revision,'rev1');pos.push(offset);sizes.push(max_chars);
      const part=input.slice(offset,offset+max_chars).join('');
      const complete=offset+max_chars>=input.length;
      return {file_id:'pdf',revision:'rev1',units:[{unit:1,offset,text:part,location:'page 1',complete,visual:mode==='scan'}],
        next:complete?null:{start:1,offset:offset+max_chars}};
    }}
  };
  api.artifact=async(s,w,r)=>{
    if(r.action==='read')return {missing:true};
    if(r.action==='publish'){
      assert.equal(r.parts[0].verbatim,true);return {file_id:'documents:x',revision:'ok',name:'new.docx'};
    }
    assert.equal(r.action,'append');assert.equal(r.index,savedChunks.length);
    assert.notEqual(r.text,'cut');savedChunks.push(r.text);
  };
  try{
    const m=model(async function*(input,o){
      if(!o.tools){
        calls++;
        const piece=JSON.parse(input.at(-1).content[0].text).value[0].text;
        if(mode==='live'){
          assert(calls<=10);
          const res=await fetch(live.apiHost+'/chat/completions',{method:'POST',redirect:'error',signal:AbortSignal.timeout(45000),
            headers:{'Content-Type':'application/json','User-Agent':'Chatbox/1.20.3 PagePilot-QA',Authorization:'Bearer '+live.key},
            body:JSON.stringify({model:live.model,temperature:0,...live.thinking,max_tokens:calls===1?4:900,
              messages:input.map(v=>({role:v.role,content:typeof v.content==='string'?v.content:v.content.map(p=>p.text).join('')}))})});
          if(!res.ok)throw Error(live.model+' HTTP '+res.status);
          const {choices:[{message,finish_reason}],usage}=await res.json();
          console.log('provider',calls,'finish',finish_reason,'reported tokens',usage?.completion_tokens,
            'requested limit',calls===1?4:900,'items',(message.content||'').match(/\d{3}/g)?.length||0);
          returnReasons.push(finish_reason);yield {type:'text-delta',text:message.content||''};yield step(o,[],finish_reason);return;
        }
        if(mode==='split'&&calls<=2){
          yield {type:'text-delta',text:calls===1?'cut':''};
          yield step(o,[],calls===1?'length':'incomplete');return;
        }
        if(mode==='empty'){yield step(o,[],'stop');return;}
        if(mode==='split'){yield {type:'text-delta',text:piece.trim()};yield step(o,[],'stop');return;}
        assert.fail('No model calls for literal extraction');
      }
      await o.tools[ws+'workspace_list'].execute({});
      const batch=await o.tools.agent_batch.execute({key:'pdf',refs:['F1'],mode:literal||mode==='scan'?'verbatim':'text',
        goal:mode==='live'?'Return every complete ITEM code in this segment as three digits separated by commas, no labels.':'Transcribe this segment'});
      if(['scan','empty'].includes(mode)){
        assert.equal(batch.completed,0);assert.equal(savedChunks.length,0);
        assert.match(batch.issues[0].error,mode==='scan'?/视觉/:/未返回正文/);
        await assert.rejects(o.tools.agent_publish.execute({title:'No',parts:['batch:pdf']}),/未完成/);
      }else{
        assert.equal(batch.completed,1,JSON.stringify(batch.issues));
        assert.equal((await o.tools.agent_batch.execute({key:'pdf'})).completed,1);
        if(literal)await o.tools.agent_publish.execute({title:'OK',parts:['batch:pdf']});
      }
      yield step(o,[],'stop');
    });
    if(mode==='live')m.modelId=live.model;
    await collect(agent.stream(m,messages,opts(tools),args));
    const j=saved().jobs[0];
    if(mode==='split'){
      assert.deepEqual(pos.slice(0,3),[0,0,0]);assert(sizes[2]<sizes[1]&&sizes[1]<sizes[0]);
      assert.equal(j.rechecks,2);assert.equal(j.status,'done');
      assert.equal(savedChunks.join('').replace(/\s/g,''),src.replace(/\s/g,''));
    }else if(mode==='empty')assert.equal(calls,3);
    else if(mode==='live'){
      const codes=savedChunks.flatMap(s=>s.match(/\d{3}/g)||[]);
      assert.equal(j.status,'done');assert(!returnReasons.slice(1).some(r=>r!=='stop'));
      const expected=[...sample.matchAll(/ITEM (\d{3})/g)].map(m=>m[1]);
      assert.deepEqual(codes,expected);
      assert.equal(returnReasons[0],'length','Provider did not signal the requested truncation');
      assert.equal(pos[1],0);assert(sizes[1]<sizes[0]);
    }else{
      assert.equal(calls,0);
      if(literal)assert.equal(savedChunks.join(''),src);
    }
    console.log('PASS',mode,mode==='live'?live.model:'',calls,'model calls',savedChunks.length,'committed',sizes.join(','),returnReasons.join(','));
  }finally{delete api.artifact;}
}
(async()=>{for(const mode of ['split','verbatim','empty','scan'])await test(mode);if(live)await test('live');})().catch(e=>{console.error(e);process.exitCode=1;});

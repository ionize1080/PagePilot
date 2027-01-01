// The renderer must distinguish rejection before dispatch from a lost write.
'use strict';
const assert=require('node:assert/strict');
const {agent,model,opts,config,step,messages,collect,word,ws,pair,saved,ctx,recovery}=require('./agent-harness.cjs');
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
async function saveAgain(){
  const save=word+'word_live_save',edit=word+'pagepilot_object_edit';
  const prior=ctx.window.pagepilot.context;
  const doc={...await prior(),saved:false};
  let saves=0;
  ctx.window.pagepilot.context=async()=>doc;
  try{
    const catalog={
      [save]:{execute:async()=>{saves++;doc.saved=true;return {success:true,path:doc.path};}},
      [edit]:{execute:async()=>{doc.saved=false;return {status:'completed'};}}
    };
    const edited=await run(catalog,async function*(input,o){
      await o.tools[edit].execute({handle:'a'});
      yield step(o,[],'stop');
    });
    assert(edited.some(c=>c.text?.includes('尚未保存到磁盘')));
    assert.equal(saved().status,'done');
    assert.equal(saves,0);
    for(const finishDirty of [false,true]){
      let round=0;
      await run(catalog,async function*(input,o){
        if(!round++){
          await o.tools.agent_tools.execute({query:'word_live_save'});
          yield step(o,pair('discover','word_live_save'));return;
        }
        const write=o.tools[save].execute;
        assert.equal((await write({})).verified,true);
        await assert.rejects(write({}),/不能自动重放/);
        await o.tools[edit].execute({handle:'a'});
        if(!finishDirty)assert.equal((await write({})).saved,true);
        yield step(o,[],'stop');
      });
      assert.equal(saved().status,finishDirty?'paused':'done');
      assert(Number.isSafeInteger(saved().blockedSaveStep));
      assert.equal(saved().wordSave.saved,!finishDirty);
      if(finishDirty)assert.match(saved().pauseReason,/未保存/);
    }
    assert.equal(saves,3);
    let stepNo=0;
    const destination='C:\\proof\\other.docx';
    await run({...catalog,[save]:{execute:async args=>{
      if(args.save_as)doc.path=args.save_as;
      doc.saved=true;
      return {success:true,verified:true,id:doc.id,path:doc.path,saved_as:args.save_as};
    }}},async function*(_,o){
      if(!stepNo++){
        await o.tools.agent_tools.execute({query:'word_live_save'});
        yield step(o,pair('discover','word_live_save'));return;
      }
      await o.tools[save].execute({save_as:destination});
      assert.equal(saved().document,destination);
      await o.tools[edit].execute({handle:'after'});
      await o.tools[save].execute({});
      yield step(o,[],'stop');
    });
    assert.equal(saved().status,'done');
    console.log('PASS verified Save As follows the same Word instance and authorizes no replay');
    console.log('PASS same-document save/edit/save, clean duplicate blocked, final dirty document pauses');
  }finally{ctx.window.pagepilot.context=prior;}
}
async function reviewOnly(){
  const doc=await ctx.window.pagepilot.context();
  const catalog={
    [key]:{execute:async()=>{throw Error('lost response');}},
    [read]:{execute:async()=>({document:{...doc,revision:'r',paragraphs:[{index:1,text:'checked'}]}})}
  };
  await run(catalog,async function*(_,o){
    await assert.rejects(o.tools[key].execute(args),/lost response/);
    yield step(o,[],'stop');
  });
  assert(saved().pending);
  let calls=0;
  const resume={...config,history:[...config.history,{role:'assistant',id:'a'},
    {...config.history[0],id:'next',contentParts:[{type:'text',text:agent.reviewedCommand}]}],answer:'after-review'};
  await collect(agent.stream(model(async function*(_,o){
    if(!calls++){
      await assert.rejects(o.tools[key].execute(args),/重新读取/);
      const body=pair('verify',await o.tools[read].execute({}));
      for(const item of body)item.content.at(-1).toolName=read;
      yield step(o,body);return;
    }
    await assert.rejects(o.tools[key].execute(args),/不能自动重放/);
    yield step(o,[],'stop');
  }),messages,opts(catalog),resume));
  assert.equal(calls,2);
  assert.equal(saved().pending,null);
  assert.equal(saved().actions.at(-1).status,'reviewed; outcome unknown');
  console.log('PASS human-reviewed continuation requires fresh read and blocks original signature');
}
async function sources(){
  const list=ws+'workspace_list',merge=word+'merge_documents';
  const names=['a.docx','b.docx','c.docx'];
  let round=0,merges=0;
  await run({
    [list]:{execute:async a=>({entries:a.directory_id?names.map((name,i)=>({name,id:'file'+i,revision:'stamp'+i,kind:'file',supported:true})):
      [{id:'folder:',name:'docs',kind:'folder'}]})},
    [merge]:{execute:async a=>{
      merges++;
      assert.deepEqual(Array.from(a.source_filenames),['ppref:w:stamp1:file1','ppref:w:stamp0:file0','ppref:w:stamp2:file2','C:\\test\\d.docx']);
      return {status:'completed',operation:'merge_documents',verified:true,saved:true,filename:'out.docx',count:4};
    }}
  },async function*(input,o){
    if(!round++){
      await o.tools[list].execute({});
      await o.tools[list].execute({directory_id:'G1'});
      await o.tools.agent_tools.execute({query:'merge_documents'});
      yield step(o,pair('discover','merge_documents'));return;
    }
    const exec=o.tools[merge].execute;
    for(const bad of ['F99','../a.docx','elsewhere/a.docx','ppref:w:s:file1'])
      await assert.rejects(exec({target_filename:'out.docx',source_filenames:['F1',bad]}));
    await exec({target_filename:'out.docx',source_filenames:['F2','a.docx','docs/c.docx','C:\\test\\d.docx']});
    yield step(o,[],'stop');
  });
  assert.equal(merges,1);
  assert.equal(saved().actions.at(-1).verified,true);
  console.log('PASS workspace refs, filenames, directory prefix and absolute source order');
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
  await conflict();await denial();await unknown();await uncertainReadback();await saveAgain();await sources();await reviewOnly();
})().catch(e=>{console.error(e);process.exitCode=1;});

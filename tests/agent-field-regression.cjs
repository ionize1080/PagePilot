'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {agent,model,opts,config,step,messages,collect,word,ws,pair,saved,api,recovery}=require('./agent-harness.cjs');
const {WorkspaceStore,referencePaths,offerReferences}=require('../chatbox/workspace-main.cjs');
const run=(tools,fn,c={})=>collect(agent.stream(model(fn),messages,opts(tools),{...config,windowSize:32768,...c}));
const file='C:\\My files\\sample.xlsx';
async function grant(){
  assert.deepEqual(referencePaths('读取“'+file+'”，参考 '+file+'。'),[file]);
  for(const text of ['\\\\other\\share\\doc.xlsx','C:\\root\\..\\a.xlsx','file:///C:/file.docx','C:\\docs\\run.exe','C:\\input\\test\u202e.xlsx','C:\\nul.docx','C:\\parent\\','\x60\x60\x60\n'+file+'\n\x60\x60\x60']){
    assert.deepEqual(referencePaths(text),[],text);
  }
  if(process.platform!=='win32')return;
  const root=path.resolve(__dirname,'..'),folder=fs.mkdtempSync(path.join(root,'.temp','file QA '));
  const source=path.join(folder,'数据 01.txt'),directory=path.join(folder,'folder.txt');
  fs.writeFileSync(source,'synthetic');fs.mkdirSync(directory);
  const store=new WorkspaceStore(path.join(folder,'qa'),path.join(root,'dist')),win={isDestroyed:()=>false};
  const session='test',workspace_id=store.get(session).id,show=(cb,input=source)=>offerReferences(store,{showMessageBox:cb},win,{session,workspace_id,input},35);
  assert.equal((await show(async()=>({response:1}))).status,'skipped');
  let signal;
  assert.equal((await show((_,o)=>{signal=o.signal;return new Promise(()=>{});})).status,'skipped');
  assert(signal.aborted);
  assert.equal((await show(async()=>({response:0}),directory)).status,'unavailable');
  assert.equal(store.get(session).sources.length,0);
  assert.equal((await show(async(_,o)=>{assert.equal(o.defaultId,1);assert(o.detail.includes(source));return {response:0};})).added,1);
  assert.equal((await show(()=>assert.fail())).status,'none');
  assert.deepEqual(store.get(session).sources.map(x=>x.path),[source]);
  console.log('PASS explicit per-file opt-in, refusal, timeout, directory and duplicate');
}
async function files(){
  let attempts=0,offers=0;
  api.offerReferences=async(s,id,text)=>{assert.equal(text,file);offers++;return {status:'skipped'};};
  const key=ws+'workspace_excel_info',batch=ws+'workspace_read_batch';
  const tools={[key]:{execute:async()=>{attempts++;throw Error('文件已移除或未授权');}},[batch]:{execute:async()=>assert.fail()}};
  const user={...config.history[0],contentParts:[{type:'text',text:file+'\n\n📎 Word：C:\\private.docx'}]};
  await run(tools,async function*(input,o){
    assert.match(JSON.stringify(input),/references are unavailable/);
    await assert.rejects(o.tools[key].execute({file_id:file}),/未授权/);
    await assert.rejects(o.tools[batch].execute({requests:[{file_id:file}]}),/未授权/);
    for(let i=0;i<4;i++)await assert.rejects(o.tools[key].execute({file_id:'unknown',sheet:'s'+i}),/未授权/);
    yield step(o,[],'stop');
  },{history:[user]});
  delete api.offerReferences;
  assert.equal(offers,1);assert.equal(attempts,2);
  console.log('PASS literal path blocked before dispatch, inaccessible id limited to one retry');
}
function call(name,n,input={}){
  const body=pair(String(n),'ok');
  body[0].content.at(-1).input=input;
  for(const m of body)m.content.at(-1).toolName=name;
  return body;
}
async function loop(){
  let n=0;const key=ws+'workspace_read';
  await run({[key]:{execute:async()=>assert.fail()}},async function*(_,o){
    assert(++n<=5);
    if(n===1)await assert.rejects(o.tools[key].execute({file_id:file}),/未授权/);
    yield step(o,call('agent_tools',n,{query:'tool'+n}));
  });
  assert.equal(saved().pauseCode,'access');assert.equal(n,4);
  n=0;
  await run({},async function*(_,o){
    if(++n<=5)yield step(o,call('agent_tools',n,{query:'tool'+n}));
    else{assert.equal(o.tools.agent_tools,undefined);yield step(o,[],'stop');}
  });
  assert.equal(n,6);
  console.log('PASS 4-step blocked loop cutoff and temporary catalog suppression');
}
async function receipt(){
  const unsupported='[PP_NO_COMMIT] WORD_STYLE@glow';
  assert.equal(recovery.wordRejection(unsupported,'pagepilot_object_edit'),'STYLE');
  assert.equal(recovery.wordRejection(unsupported,'word_live_save'),undefined);
  assert.equal(recovery.wordRejection(unsupported+' extra','pagepilot_object_edit'),undefined);
  assert.match(recovery.hint(unsupported,false,word+'pagepilot_object_edit').message,/glow/);
  assert.match(recovery.hint('[PP_NO_COMMIT] WORD_INVALID',false,word+'word_live_add_table').message,/rows/);
  const key=word+'word_live_format_table';
  let writes=0;
  await run({[key]:{execute:async()=>{if(!writes++)throw Error('[PP_NO_COMMIT] WORD_INVALID');return {status:'completed',operation:'word_live_format_table',verified:true,count:3};}}},
    async function*(_,o){
      await assert.rejects(o.tools[key].execute({table_index:0}),/INVALID/);
      assert.equal(saved().pending,null);
      await o.tools[key].execute({table_index:1});
      assert.equal(saved().pending,null);
      assert.equal(saved().actions.at(-1).status,'completed');
      yield step(o,[],'stop');
    });
  assert.equal(writes,2);
  console.log('PASS invalid table request followed by a verified correction');
}
(async()=>{await grant();await files();await loop();await receipt();})().catch(e=>{console.error(e);process.exitCode=1;});

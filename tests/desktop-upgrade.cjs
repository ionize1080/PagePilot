// Run with dist/Browser/electron.exe. Isolated 0.5.5-style profile, fake
// Office identity and deterministic stream. Never touches the original client.
'use strict';
const {app,BrowserWindow,session}=require('electron');
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),runtime=process.env.PP_TEST_RUNTIME||path.join(root,'dist');
const wordTest=process.argv.includes('--word-corrections');
const live=process.argv.includes('--qwen-live')?require('./qwen-dialogue.cjs'):null;
const out=path.join(root,'.temp',live?(wordTest?'word-live-':process.argv.includes('--video')?'video-':process.argv.includes('--frequency')?'questions-':process.argv.includes('--hard')?'difficult-':'qwen-')+live.model:'desktop-upgrade');
const profile=path.join(out,'profile-'+process.pid),folder=path.join(profile,'Chatbox-1.20.3');
const client=path.join(out,'client'),rel='native/dist/renderer/js/index.TlLbGKvw.js';
fs.mkdirSync(folder,{recursive:true});
const src=path.join(runtime,'Chatbox');
if(!process.env.PP_TEST_REUSE||!fs.existsSync(path.join(client,rel)))fs.cpSync(src,client,{recursive:true,force:true});
else for(const name of [rel,'native/dist/renderer/js/index.BVHwD0Ys.js','native/dist/renderer/js/InputBox.DH3jG147.js','native/dist/renderer/index.html','bootstrap.cjs','workspace-main.cjs'])
  fs.copyFileSync(path.join(src,name),path.join(client,name));
// Do not start a test on a partial build copied during extraction.
const changes=JSON.parse(fs.readFileSync(path.join(src,'provenance.json'),'utf8')).changes;
const last=changes.filter(c=>'native/'+c.file===rel).at(-1);
assert(last&&require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(client,rel))).digest('hex')===last.afterSha256,
  'Renderer is not the completed build. Finish preparation before running the desktop test.');
const provider={apiKey:'fixture-not-a-key',apiHost:'https://fixture.invalid/v1',
  models:[{modelId:'pagepilot-test',capabilities:['tool_use'],contextWindow:32768,maxOutput:4500}]};
if(live){provider.models=[{modelId:live.model,type:'chat'}];provider.apiHost=live.apiHost;}
if(live&&process.argv.includes('--video'))provider.models[0].capabilities=['vision','tool_use'];
const alternate={apiKey:'synthetic-credential',apiHost:'https://other.fixture.invalid/v1',
  models:[{modelId:'legacy-id',type:'chat',capabilities:[],contextWindow:24576}]};
const settings={providers:{openai:provider,deepseek:alternate},defaultChatModel:{provider:'openai',model:provider.models[0].modelId},
  language:'zh-Hans',languageInited:true,stream:true,autoGenerateTitle:false,autoUpdate:false,
  allowReportingAndTracking:false,mcp:{servers:[],enabledBuiltinServers:[]}};
const config=path.join(folder,'config.json');
fs.writeFileSync(config,JSON.stringify({settings,lastShownAboutDialogVersion:'1.20.3'}));
const ws=path.join(profile,'Workspaces'),id='c'.repeat(32);
fs.mkdirSync(ws,{recursive:true});
fs.writeFileSync(path.join(ws,'sessions.json'),JSON.stringify({[require('node:crypto').createHash('sha256').update('fixture-session').digest('hex')]:id}));
fs.writeFileSync(path.join(ws,id+'.json'),JSON.stringify({id,sources:[],collections:[{name:'旧版资料',id:'01'}]}));
Object.assign(process.env,{PAGEPILOT_PROFILE:profile,PAGEPILOT_ROOT:runtime,PAGEPILOT_LOGS:out,
  ...wordTest?{}:{PAGEPILOT_PIPE:'PagePilot-'+'d'.repeat(32),PAGEPILOT_TOKEN:'t'.repeat(64)}});
const state={mode:'window',automatic:false,revision:1};
const host=path.join(client,'host.cjs');
const fixture=wordTest&&require(host);
require.cache[host]={exports:async action=>wordTest&&action==='identity'?fixture(action):action==='identity'?{document:{id:'qa',name:'年度复核.docx',path:'fixture.docx'}}:action==='ping'?{state}:state};
if(live)live.setup({app,session,profile});
else app.on('ready',()=>session.defaultSession.webRequest.onBeforeRequest({urls:['https://*/*','http://*/*']},(_,cb)=>cb({cancel:true})));
const log=s=>fs.appendFileSync(path.join(out,'test.log'),s+'\n');
fs.writeFileSync(path.join(out,'test.log'),'');
const injected=String.raw`
;window.desktopQA={go:()=>router.navigate({to:"/"}),tools:()=>Object.keys(mcpController.getAvailableTools()),
  selected:()=>settingsStore.getState().getSettings().defaultChatModel,
  current:()=>pagepilotAgent.active.get(pagepilotWorkspaceSession())?.state,
  history:(id=pagepilotWorkspaceSession())=>getSession(id)};
const realStream=pagepilotAgent.stream;
pagepilotAgent.stream=(model,msg,options,config)=>{
  let step=0;
  model.chatStream=async function*(input,o){
    if(o.pagepilotDialogue){
      if(o.tools)throw Error('unexpected tools');
      const asking=JSON.stringify(input).includes('换成欧元');
      yield {type:'text-delta',text:JSON.stringify(asking?{intent:'change',answer:'接下来会按欧元复核。'}:
        {intent:'question',answer:'目前已核对 24 份凭证，正在检查跨表汇总。原始文件保持不变。'})};
      yield {type:'finish',finishReason:'stop',totalUsage:{inputTokens:430,outputTokens:35}};return;
    }
    if(!step++){
      const inputPlan={action:'set',goal:'复核差额',items:[
        {id:'sources',title:'核对 24 份原始凭证',status:'verified',evidence:'凭证编号与台账一致'},
        {id:'sums',title:'检查跨表汇总',status:'in_progress',depends_on:['sources']},
        {id:'report',title:'整理复核结论',status:'pending',depends_on:['sums']}]};
      const t={toolName:'agent_plan',toolCallId:'p1',input:inputPlan};
      const text='已核对 24 份凭证，接下来检查各地区的汇总差额。';
      yield {type:'text-start',id:'a'};yield {type:'text-delta',id:'a',text};yield {type:'text-end',id:'a'};
      yield {type:'tool-call',...t};
      const output=await o.tools.agent_plan.execute(inputPlan);
      yield {type:'tool-result',...t,output};
      await new Promise(r=>desktopQA.release=r);
      o.pagepilotStep({response:{messages:[{role:'assistant',content:[{type:'tool-call',...t}]},
        {role:'tool',content:[{type:'tool-result',...t,output:{type:'json',value:output}}]}]},finishReason:'tool-calls'});
      yield {type:'finish',finishReason:'tool-calls',totalUsage:{inputTokens:2048,outputTokens:110}};return;
    }
    desktopQA.revised=JSON.stringify(input).includes('换成欧元')&&!JSON.stringify(input).includes('现在做到哪了');
    await o.tools.agent_plan.execute({action:'update',items:[{id:'sums',status:'completed'},{id:'report',status:'completed'}]});
    const text='复核完成，已按欧元汇总。';
    yield {type:'text-start',id:'b'};yield {type:'text-delta',id:'b',text};yield {type:'text-end',id:'b'};
    o.pagepilotStep({text,response:{messages:[{role:'assistant',content:[{type:'text',text}]}]},finishReason:'stop'});
    yield {type:'finish',finishReason:'stop',totalUsage:{inputTokens:2910,outputTokens:55}};
  };
  return realStream(model,msg,options,config);
};
`;
fs.appendFileSync(path.join(client,rel),live?injected.split('const realStream=')[0]+live.observer:injected);
app.on('web-contents-created',(_,wc)=>{
  wc.on('console-message',d=>{if(['error','warning'].includes(d.level))log('renderer '+d.lineNumber+' '+d.message.slice(0,320));});
  wc.on('did-fail-load',(_,code,detail)=>log(code+' '+detail));
});
require(path.join(client,'bootstrap.cjs'));
let win;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const js=s=>win.webContents.executeJavaScript(s,true);
const qa="document.querySelector('pagepilot-workspace')?.shadowRoot";
async function until(fn,title,ms=15000){
  const end=Date.now()+ms;
  while(Date.now()<end){if(await fn()){log('PASS '+title);return;}await wait(100);}
  throw Error('timeout '+title);
}
async function shot(name,width){
  win.setContentSize(width,760);await wait(330);
  await js("document.querySelector('pagepilot-workspace')?.place()");await wait(150);
  if(process.env.PP_TEST_DOM)fs.writeFileSync(path.join(out,name+'.html'),await js("document.body.outerHTML"));
  fs.writeFileSync(path.join(out,name+'.png'),(await win.webContents.capturePage()).resize({width}).toPNG());
}
async function send(s,mouse=false){
  await js("document.querySelector('#message-input').focus()");
  await win.webContents.insertText(s);await wait(200);
  if(mouse)await js("document.querySelector('[data-pp-composer] [aria-label=发送]').click()");
  else for(const type of ['keyDown','keyUp'])win.webContents.sendInputEvent({type,keyCode:'Enter'});
  await wait(160);
}
(async()=>{
  await until(()=>{win=BrowserWindow.getAllWindows()[0];return win&&!win.webContents.isLoading();},'desktop');
  log(win.webContents.getURL());
  await until(()=>js('!!window.desktopQA'),'runtime');
  await js('desktopQA.go();void 0');
  await until(()=>js('!!'+qa+'?.getElementById("agent-run")&&desktopQA.tools().some(n=>n.endsWith("__workspace_grep"))'),'new MCP catalog',35000);
  assert.deepEqual(await js('desktopQA.selected()'),settings.defaultChatModel);
  assert.equal((await js('pagepilotFiles.context("fixture-session")')).workspace_id,id);
  log('PASS prior model selection and existing workspace');
  await js("Array.from(document.querySelectorAll('button')).find(b=>b.innerText.trim()==='保存')?.click()");await wait(310);
  if(live){
    const run=wordTest?require('./word-live.cjs'):process.argv.includes('--video')?require('./video-live.cjs').test:process.argv.includes('--frequency')?require('./question-frequency.cjs'):process.argv.includes('--hard')?require('./agent-challenges.cjs').test:live.test;
    await run({js,qa,until,wait,send,log,shot});
    assert.deepEqual(JSON.parse(fs.readFileSync(config,'utf8')).settings.providers.openai.apiKey,provider.apiKey);
    log('PASS live '+live.model);app.exit(0);return;
  }
  await shot('desktop',1080);
  assert.equal(await js("document.querySelectorAll('pagepilot-home button').length"),0);
  assert(await js("document.querySelector('#pp-approval').getBoundingClientRect().width>0"));
  const more="document.querySelector('[aria-label=更多工具]')";
  const visible="!!document.querySelector('[data-pp-composer] .tabler-icon-hammer')?.getBoundingClientRect().width";
  assert.equal(await js(visible),false);
  await js(more+".click()");await wait(100);
  assert.equal(await js(visible),true);
  await js(more+".click()");
  log('PASS general home, visible approval and reachable tools');
  await send('请复核本季度的地区差额，整理一份汇总说明。');
  await until(()=>js('!!desktopQA.release'),'active tool call',25000);
  await send('现在做到哪了？');
  await until(()=>js('desktopQA.current()?.dialogue?.[0]?.intent==="question"'),'answer while main step remains open');
  assert.equal(await js('desktopQA.current().updates.length'),0);
  await until(()=>js("document.querySelector('pagepilot-activity:not([hidden])')?.shadowRoot?.querySelector('#dialogue-answer')?.innerText.includes('24 份')"),'visible answer before releasing main');
  await shot('question',1080);
  await js("document.documentElement.dataset.mantineColorScheme='dark'");
  await shot('dark',800);
  await js("document.documentElement.dataset.mantineColorScheme='light'");
  await shot('compact',300);
  assert(await js("document.querySelector('[data-pp-composer]').scrollWidth<=document.querySelector('[data-pp-composer]').clientWidth+1"));
  state.mode='sidebar';win.webContents.send('pagepilot:state',state);
  await shot('docked',360);
  await js(qa+'.getElementById("agent-run").click()');await wait(200);
  await shot('task',360);
  state.mode='window';win.webContents.send('pagepilot:state',state);
  await shot('task-wide',1080);
  await js(qa+'.getElementById("panel").hidePopover()');
  await send('换成欧元汇总。',true);
  await until(()=>js('desktopQA.current()?.updates?.length===1'),'revision by mouse');
  await js('desktopQA.release()');
  await until(()=>js('!desktopQA.current() && desktopQA.revised'),'only the revision reached main');
  await wait(450);
  const persisted=await js('(async()=>{const s=await desktopQA.history();return s.messages.at(-1).contentParts.filter(p=>p.type==="text").map(p=>p.text).join("")})()');
  assert(persisted.includes('现在做到哪了')&&persisted.includes('按欧元汇总')&&!persisted.includes('补充要求'),persisted);
  await shot('complete',1080);
  const idBefore=await js('pagepilotWorkspaceSession()');
  const marker=await js('desktopQA.revised');
  assert(marker);
  await wait(700);
  win.webContents.reload();
  await until(()=>js('!!window.desktopQA&&!desktopQA.revised').catch(()=>false),'reopen isolated profile',30000);
  const reopened=await js('desktopQA.history('+JSON.stringify(idBefore)+')');
  assert(reopened.messages.some(m=>m.contentParts.some(p=>p.text?.includes('按欧元汇总'))));
  assert.deepEqual(await js('desktopQA.selected()'),settings.defaultChatModel);
  const {openai:stored,deepseek:other}=JSON.parse(fs.readFileSync(config,'utf8')).settings.providers;
  for(const key of ['apiHost','apiKey','models'])assert.deepEqual(other[key],alternate[key]);
  for(const key of ['apiHost','apiKey','models'])assert.deepEqual(stored[key],provider[key]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(ws,id+'.json'),'utf8')).collections[0].name,'旧版资料');
  log('PASS settings, history, live dialogue, mouse, keyboard, preserved provider and workspace');app.exit(0);
})().catch(async err=>{
  log('FAILED '+String(err.stack||err));
  try{log(await js('document.body.innerText.slice(-780)'));await shot('failed',940);}catch{}
  win?.removeAllListeners('closed');app.exit(1);
});
setTimeout(()=>{log('FAILED timeout');app.exit(2);},live?650000:110000).unref();

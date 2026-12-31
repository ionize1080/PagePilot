// Opt-in real traffic only. Electron tests/desktop-upgrade.cjs --qwen-live
// Use only the configured Qwen endpoint. The key never enters the renderer,
// synthetic profile, command line, recorded dialogue or model inputs.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const model=process.env.PAGEPILOT_QA_QWEN||'qwen3.8-flash';
const file=path.join(process.env.APPDATA,'PagePilot','Chatbox-1.20.3','config.json');
const {settings}=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const cfg=settings.providers.openai;
const apiHost=cfg.apiHost.replace(/\/$/,'');
assert(['qwen4-max','qwen3.8-flash'].includes(model)&&cfg.models.some(m=>m.modelId===model));
assert(/^https:\/\/(token-plan\.maas\.qianwenaiapi\.com|token-plan\.cn-beijing\.maas\.aliyuncs\.com)\/compatible-mode\/v1$/.test(apiHost));
assert(typeof cfg.apiKey==='string'&&cfg.apiKey.length>12&&!/\s/.test(cfg.apiKey));
let requests=0;
function setup({app,session,profile}){
  const files=process.argv.includes('--video')?require('./video-live.cjs').files(profile):process.argv.includes('--hard')?require('./agent-challenges.cjs').files(profile):['账本.txt','冲销.txt','说明.txt'].map((f,i)=>{
    const file=path.join(profile,f);
    fs.writeFileSync(file,[
      '复核编号 ZF-268，批准收入第1项 4830 元，第2项 790 元，未批准收入 3354 元。',
      '已确认退回 214 元，申请中 91 元。核销凭证 RT-672。',
      '净额取已批准两项收入之和减去已确认退回的数额，排除所有未批准和申请中条目。'
    ][i]);return file;
  });
  require('electron').dialog.showOpenDialog=async()=>({canceled:false,filePaths:typeof files==='function'?files():files});
  app.on('ready',()=>{
    const web=session.defaultSession.webRequest;
    web.onBeforeRequest({urls:['https://*/*','http://*/*']},(d,cb)=>{
      const ok=d.url===apiHost+'/chat/completions'&&d.method==='POST'&&requests<(process.argv.includes('--frequency')||process.argv.includes('--hard')?42:24);
      if(ok)requests++;
      cb({cancel:!ok});
    });
    web.onBeforeSendHeaders({urls:[apiHost+'/chat/completions']},(d,cb)=>{
      if(d.url!==apiHost+'/chat/completions'||d.method!=='POST')return cb({cancel:true});
      const headers=d.requestHeaders;
      const auth=Object.keys(headers).find(k=>k.toLowerCase()==='authorization');
      if(!auth||headers[auth]!=='Bearer fixture-not-a-key')return cb({cancel:true});
      headers[auth]='Bearer '+cfg.apiKey;
      cb({requestHeaders:headers});
    });
  });
}
const observer=String.raw`
const realBind=pagepilotDecisions.bind;
pagepilotDecisions.bind=run=>{
  realBind(run);
  desktopQA.last=run.state;
  desktopQA.runs=(desktopQA.runs||0)+1;
};
const realStream=pagepilotAgent.stream;
pagepilotAgent.stream=(model,msg,options,config)=>{
  const call=model.chatStream.bind(model);
  const usage=desktopQA.samples=[];
  model.chatStream=async function*(input,o){
    const item={q:!!o.pagepilotDialogue,tools:Object.keys(o.tools||{}).length,start:Date.now()};
    usage.push(item);
    if(usage.length>24)throw Error('Test ceiling');
    for await(const p of call(input,o)){
      if(p.type==='finish')Object.assign(item,{reason:p.finishReason,elapsed:Date.now()-item.start});
      yield p;
    }
  };
  return realStream(model,msg,options,config);
};`;
async function test({js,qa,until,wait,send,log,shot}){
  log('Live '+model);
  await js(qa+'.querySelector("#trigger").click()');await wait(350);
  await js(qa+'.querySelector("#add").click()');
  await until(()=>js(qa+'.querySelectorAll(".row").length===3'),'3 synthetic files');
  await js(qa+'.querySelector("#close").click()');
  await send('只读复核工作区的三份 txt 测试材料。先用 agent_plan 分三步规划，再实际列出并读取全部文件，计算净额，核对复核编号和凭证号。完成后更新计划，最后中文简报列示算式、金额、编号、凭证号。不要修改 Word 或文件。');
  await until(()=>js('!!desktopQA.current()'),'main running',30000);
  await send('现在在做什么？我只是问进度。');
  await send('能把报告标题改成「海棠复核」吗？',true);
  await send('净额是什么含义？结尾加上校验码 PP-624。');
  const start=Date.now();
  let last='',seen=false;
  await until(async()=>{
    const info=await js('(async()=>{const s=desktopQA.current()||await pagepilotFiles.task(pagepilotWorkspaceSession()),m=(await desktopQA.history())?.messages?.at(-1);return {active:!!desktopQA.current(),steps:s?.steps,live:s?.dialogue?.map(x=>[x.intent,x.status]),calls:desktopQA.samples?.length,err:String(m?.error||m?.errorMessage||"").slice(0,170),status:s?.status}})()');
    const value=JSON.stringify(info);
    if(last!==value){log(requests+' posts '+value);last=value;}
    if(info.active&&info.live?.some(x=>x[0])&&!seen){
      await wait(140);
      seen=await js("!!document.querySelector('pagepilot-activity')?.shadowRoot?.querySelector('#dialogue-answer')?.textContent");
    }
    return !info.active;
  },'main complete',365000);
  await wait(620);
  const result=await js("(async()=>{const t=await pagepilotFiles.task(pagepilotWorkspaceSession()),m=(await desktopQA.history()).messages.at(-1);return {state:t?.status,steps:t?.steps,reason:t?.pauseReason,goal:t?.goal,updates:t?.updates,qa:t?.dialogue,plan:t?.planItems,tools:t?.trace?.map(x=>x.tool),meter:t?.meter?.main,side:t?.meter?.dialogue,samples:desktopQA.samples,text:m.contentParts.filter(x=>x.type==='text').map(x=>x.text).join('')}})()");
  log('live visible '+seen+', ms '+(Date.now()-start));
  log(JSON.stringify(result).slice(0,5900));
  assert(requests>=5&&requests<=24);
  assert.equal(result.state,'done');
  assert.deepEqual(result.qa.map(x=>x.intent),['question','change','both']);
  assert(!result.goal.includes('问进度')&&!result.goal.includes('什么含义'));
  assert(result.goal.includes('海棠')&&result.goal.includes('PP-624'));
  assert.equal(result.updates.length,2);
  assert(result.updates.every(x=>x.delivered));
  assert(result.qa.every(x=>x.answer.length>3));
  assert(result.samples.filter(x=>x.q).length===3&&result.samples.every(x=>!x.q||!x.tools));
  assert(result.tools.some(x=>x.includes('workspace_read')));
  const summary=result.text.split('PP-624').length;
  assert(summary>1&&result.text.includes('海棠')&&/5,?406/.test(result.text)&&result.text.includes('ZF-268')&&result.text.includes('RT-672'));
  assert(seen,'visible while working');
}
module.exports={setup,model,apiHost,test,observer};

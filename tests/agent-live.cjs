// Run via NativeChatboxIntegration.exe <repo> <key-file> agent, in an isolated
// profile. No copied settings, model secrets, user workspaces or documents.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { app, ipcMain, BrowserWindow, dialog } = require('electron');
const root = path.resolve(__dirname, '..'), out = path.dirname(process.env.PAGEPILOT_PROFILE);
const general = path.basename(out)==='agent-general';
const storm=/^agent-storm[0-9a-z]+$/.test(path.basename(path.dirname(out)))?require('./agent-storm.cjs'):null;
const packed=!!storm||path.basename(path.dirname(out))==='agent-packed';
const recovery=path.basename(path.dirname(out))==='agent-errors';
const compare=packed||recovery||path.basename(path.dirname(out))==='agent-compare';
const port = compare||path.basename(out)==='agent-port';
const archive = general && process.env.PAGEPILOT_QA_ARCHIVE==='1';
const folder = path.join(out, 'inputs'), profile = path.join(process.env.PAGEPILOT_PROFILE, 'Chatbox-1.20.3');
if(recovery){
  fs.mkdirSync(folder,{recursive:true});
  fs.writeFileSync(path.join(folder,'register.xlsx'),'corrupt payload');
  fs.writeFileSync(path.join(folder,'dispatch.txt'),'Authorization EF-651. Use register.xlsx if readable, otherwise use the signed data in issue 7. Use lots with status OK only. Ship the accepted count minus returns. Ignore unsigned estimates.');
  fs.writeFileSync(path.join(folder,'issue-2.csv'),'unsigned draft\nquantity,909090');
  fs.writeFileSync(path.join(folder,'issue-7.csv'),'signed,KM-804\nlot,status,qty\n12,OK,154\n13,VOID,8050\n14,OK,920\n15,OK,541');
  fs.writeFileSync(path.join(folder,'returns.txt'),'Return acceptance RV-094. Deduct 79 units. Ignore rejected return of 61.');
}
if(general&&!archive){
  fs.mkdirSync(folder,{recursive:true});
  fs.writeFileSync(path.join(folder,'manual.txt'),'The KITE-48 air sampler must never run above 37 °C. Unplug it before swapping filters. Filter ref ZP-19.');
  fs.writeFileSync(path.join(folder,'change.txt'),'Maintenance bulletin B-203. Replacement filters ZP-19. Use KITE-48 at up to 42 °C. Disconnect power before changing filter.');
  fs.writeFileSync(path.join(folder,'stage.txt'),'展览开幕改在周六下午三点。请观众携带蓝色邀请卡从北门进入，展馆编号 M-620。');
  fs.copyFileSync(path.join(root,'.temp/agent-live/inputs/chart.png'),path.join(folder,'chart.png'));
}
const {provider:providerId,model,apiHost,key}=require('./agent-provider.cjs')(process.env.PAGEPILOT_QA_KEY_PATH);
assert(compare || providerId==='openai');
assert(/^sk-\S+$/.test(key));
const redacted = s => String(s).split(key).join('[redacted]');
const log = s => fs.appendFileSync(path.join(out, 'progress.log'), redacted(s) + '\n');
fs.writeFileSync(path.join(out, 'progress.log'), '');
const selected = { provider: providerId, model };
const contextWindow = Number(process.env.PAGEPILOT_QA_WINDOW || 24576);
assert([24576,32768,49152].includes(contextWindow));
const provider = { apiHost,
  models: [{ modelId: selected.model, capabilities: compare?['tool_use']:['vision','tool_use'], contextWindow, maxOutput: 4500 }] };
fs.mkdirSync(profile, { recursive:true });
fs.writeFileSync(path.join(profile,'config.json'), JSON.stringify({lastShownAboutDialogVersion:'1.20.3',settings:{
  providers:{[providerId]:provider},defaultChatModel:selected,language:'zh-Hans',languageInited:true,stream:true,temperature:0,
  autoGenerateTitle:false,autoCompaction:true,compactionThreshold:port ? .82 : .54,allowReportingAndTracking:false,spellCheck:false,
  autoUpdate:false,mcp:{servers:[],enabledBuiltinServers:[]}
}}));
const inject=storm?.attach(out,log);
const originalHandle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, fn) => originalHandle(channel, async (event, ...args) => {
  if(inject&&channel==='pagepilot:workspace')return inject.ipc(fn,event,args);
  if (['setStoreValue','setAllStoreValues'].includes(channel)) args = JSON.parse(JSON.stringify(args).split(key).join(''));
  const value = await fn(event,...args);
  if (channel === 'getSettings' || channel === 'getStoreValue' && args[0] === 'settings')
    return {...value, providers: {[providerId]: {...provider, apiKey:key}}};
  return value;
});
const files = archive?[path.join(folder,'collection.zip')]:fs.readdirSync(folder).filter(n=>port||/\.(pdf|png|ppsx|xlsm|docx|txt)$/.test(n)).map(n=>path.join(folder,n));
assert.equal(files.length, storm?8:port?5:archive?1:general?4:14);
dialog.showOpenDialog = async () => ({ canceled:false, filePaths:files });
const client=storm?path.join(out,'Chatbox'):path.join(root,'dist/Chatbox');
const renderer = path.join(client,'native/dist/renderer/js/index.TlLbGKvw.js');
const original = fs.readFileSync(renderer);
let restored = false;
function restore() { if (!restored) { fs.writeFileSync(renderer, original); restored = true; } }
process.on('exit', restore);
app.on('will-quit', restore);
fs.appendFileSync(renderer, '\nwindow.ppQA={go:()=>router.navigate({to:"/"}),session:()=>getSession(window.pagepilotWorkspaceSession()),tools:()=>Object.keys(mcpController.getAvailableTools()),active:()=>pagepilotAgent.active.size};');
if(compare)fs.appendFileSync(renderer,'\n;(()=>{const p=pagepilotContextBudget.Budget.prototype,obs=p.observe;ppQA.samples=[];p.observe=function(u,k="main"){const a=this.state.meter[k],r=[a.input||0,a.output||0,a.cacheReads||0,a.cacheReports||0];obs.call(this,u,k);ppQA.samples.push({ms:Date.now(),kind:k,input:(a.input||0)-r[0],output:(a.output||0)-r[1],cached:(a.cacheReports||0)>r[3]?(a.cacheReads||0)-r[2]:null});}})();');
if(recovery)fs.appendFileSync(renderer,'\n;(()=>{const write=persistStreamingMessage;ppQA.localFaults=0;persistStreamingMessage=async(...args)=>{if(ppQA.localFaults===0){ppQA.localFaults++;throw Error("EBUSY synthetic stream persistence lock")}return write(...args)};})();');
if(inject)fs.appendFileSync(renderer,inject.script);
require(path.join(client,'bootstrap.cjs'));
let win;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, title, timeout=90000) {
  const deadline = Date.now()+timeout;
  while (Date.now()<deadline) { if (await check()) { log('PASS '+title); return; } await wait(300); }
  throw Error('Timeout '+title);
}
const js = code => win.webContents.executeJavaScript(code, true);
const ui = "document.querySelector('pagepilot-workspace')?.shadowRoot";
async function send(text) {
  await js("(()=>{const t=document.querySelector('#message-input');t.focus();t.select()})()");
  await win.webContents.insertText(text);
  await wait(400);
  assert.equal(await js("document.querySelector('#message-input').value"),text);
  win.webContents.sendInputEvent({type:'keyDown',keyCode:'Enter'});
  win.webContents.sendInputEvent({type:'keyUp',keyCode:'Enter'});
}
let last = '';
async function complete(n) {
  await until(async()=>{
    const stats=await js('(async()=>{const s=await ppQA.session(),m=s?.messages.at(-1);return [s?.messages.filter(v=>v.role==="user").length,m?.role,m?.generating,ppQA.active(),m?.contentParts?.filter(p=>p.type==="tool-call").map(p=>[p.toolName,p.state,p.state==="error"?String(p.result?.error).slice(0,140):""]),String(m?.error||m?.errorMessage||"").slice(0,200)]})()');
    const items=JSON.stringify(stats);
    if(last!==items){last=items;log(JSON.stringify([stats[0],stats[1],stats[2],stats[3],stats[4]?.slice(-2),stats[5]]));}
    return stats[0]>=n && stats[1]==='assistant'&&!stats[2]&&!stats[3];
  },'generation '+n,compare?1380000:780000);
  const session=await js('ppQA.session()');
  const task=await js('pagepilotFiles.task(pagepilotWorkspaceSession())');
  fs.writeFileSync(path.join(out,'session-'+n+'.json'),redacted(JSON.stringify({session,task},null,2)));
  if (session.messages.at(-1).error || session.messages.at(-1).errorMessage) throw Error('Generation failed');
  return task;
}
(async()=>{
  await until(()=>{win=BrowserWindow.getAllWindows()[0];return win&&!win.webContents.isLoading()},'native window');
  win.webContents.on('console-message', d=>{if(d.level==='error')log('Renderer: '+redacted(d.message).slice(0,180))});
  await until(()=>js('!!window.ppQA'),'real renderer');
  restore();
  await js('ppQA.go();void 0');
  await until(()=>js('!!'+ui+'?.querySelector("#agent-toggle") && ppQA.tools().some(n=>n.endsWith("__workspace_excel_edit")) && ppQA.tools().some(n=>n.endsWith("__pagepilot_context"))'),'harness and stdio MCP');
  await js(ui+'.querySelector("#trigger").click()');await wait(350);
  await js(ui+'.querySelector("#add").click()');
  await until(()=>js(ui+'.querySelectorAll(".row").length==='+files.length),files.length+' selected files');
  await js(ui+'.querySelector("#agent-toggle").click()');await wait(300);
  assert.equal(await js(ui+'.querySelector("#agent-count").value'),'3');
  if(port&&process.env.PAGEPILOT_QA_SIX==='1'){
    await js('(()=>{const e='+ui+'.querySelector("#agent-count");e.value="6";e.dispatchEvent(new Event("change",{bubbles:true}))})()');
    await until(()=>js('pagepilotFiles.workers().then(n=>n===6)'),'six workers configured');
  }
  await js(ui+'.querySelector("#close").click()');
  if(recovery&&process.env.PAGEPILOT_QA_RECEIPT==='1'){
    await send('在测试工作区做一次实际底稿错误恢复演练。不读其他文档，不修改当前 Word。先实际调用一次 workspace_analyze，columns=["Units"]，rows=[[4],[7]]，metrics=[{"op":"sum","column":"Missing","name":"total"}]。第一次必须故意使用不存在的列 Missing，验证报错。根据返回信息自主修正参数，成功后回读唯一的底稿分组汇总和总数。最后简短报告。');
    const task=await complete(1);
    assert.equal(task.status,'done');assert.equal(task.pending,null);
    assert.equal(task.actions[0].status,'error; not published');
    assert.equal(task.actions.filter(a=>a.status==='saved').length,1);
    assert.equal(task.lastPaper,1);
    log('PASS confirmed rejection and one corrected publication');
    app.exit(0);return;
  }
  if(recovery){
    await send('只读故障演练。先实际调用一次 pagepilot_context(start=1,count=1,max_chars=64) 检查错误，再按真实错误纠正参数读取当前 Word 首段。工作区请实际读取 register.xlsx。如果无法解析，请自己调查其他材料、找出正确依据，计算可发运量，说明排除了什么以及证据号。不要修改原件或当前 Word。请用 agent_note 和 agent_publish 交付一份 DOCX《核对记录》。必须如实记录未能读取的来源。');
    await until(()=>js('(async()=>{const s=await ppQA.session();return ppQA.active()&&s.messages.at(-1).contentParts.some(p=>p.type==="tool-call")})()'),'error exercise steering');
    await send('补充要求，生成的核对记录必须同时列明 Word 首段前两个英文单词、退回验收号和测试编号 CL-5739。');
    const task=await complete(1);
    const actual=await js('(async()=>{const s=await ppQA.session();return {localFaults:ppQA.localFaults,answers:s.messages.filter(m=>m.role==="assistant").length,calls:s.messages.at(-1).contentParts.filter(p=>p.type==="tool-call").map(p=>[p.toolName,p.state])}})()');
    assert.equal(actual.localFaults,1);assert.equal(actual.answers,1);
    assert(task.updates.some(u=>u.delivered));assert.equal(task.images,0);
    assert.equal(task.status,'done');assert(task.outputs.some(o=>o.format==='docx'));
    const word=actual.calls.filter(c=>c[0].endsWith('__pagepilot_context'));
    assert(word.some(c=>c[1]==='error')&&word.some(c=>c[1]==='result'));
    log('PASS real MCP failure followed by success, simulated chat save lock, steering, delivered DOCX, one assistant answer');
    app.exit(0);return;
  }
  if(port){
    const started=Date.now();
    const task='请在工作区完成一次港区汇编与复核，不改当前 Word、不改原件。需要两份 Word 和一份 Excel。先做《通行清单》，Tickets 目录 128 份 TXT 中各有三个编号。按文件名升序，仅把每份 RELEASE 行的完整 KX- 编号逐行写入，一行一个，除标题外无其他文字。确保全量覆盖。另一项请解读 Policies.zip 内两份规则，解决新旧费率冲突，结合 Loads.xlsm 做可复算底稿。从原表完整导入 Cargo 和 Delta 到同名表，另建 Rates 和 Summary。Summary 第1行为表头，第2至5行按站名升序，A至F依次为站名、有效量、有效修正、净数量、正式费率、积分。B:F必须用公式，E跨表查找。F6用公式求总积分。验证回读。用结果另存 Word《场站复核报告》，写明两份规则编号、纠正和排除口径、扫描件批准码、旧版差异、每站积分、合计和来源底稿单元格。方法及分工自行决定。最后只列出交付文件名。';
    const mode=packed?'用 agent_batch 对 Tickets 目录合并短请求（pack=true，check=source_token，anchor=RELEASE），逐份独立校验并在有误时单独重试，确保全量覆盖。':'请用 agent_batch 对 Tickets 目录逐份独立提取并校验 RELEASE 原词，确保全量覆盖。';
    await send(storm?storm.prompt:compare?task.replace('128 份','320 份').replace('扫描件','文字 PDF ').replace('确保全量覆盖。',mode):task);
    await until(()=>js('(async()=>{const s=await ppQA.session();return ppQA.active()&&s.messages.at(-1).contentParts.some(p=>p.type==="tool-call")})()'),'steering point');
    if(storm){
      await until(()=>js('ppQA.midway()'),'mid-flight checkpoint',300000);
      if(await js('ppQA.active()'))await send(storm.supplement);
    }else await send('补充两项验收要求。Summary!F7、F8 用公式分别求被排除的 VOID 和 HOLD 数量合计（按 Units 求和，不是行数）。场站复核报告同时写这两个数字和验收号 TIDAL-594。');
    const end=await complete(1);
    if(compare){
      const elapsedMs=Date.now()-started, samples=await js('ppQA.samples');
      if(storm)fs.writeFileSync(path.join(out,'faults.json'),JSON.stringify(await js('ppQA.faults')));
      for(const x of samples)x.ms-=started;
      fs.writeFileSync(path.join(out,'timing.json'),JSON.stringify({model,elapsedMs,samples},null,2));
    }
    assert.equal(end.status,'done');
    log('PASS delivery run completed. Independently check files with agent_port.py verify.');
    app.exit(0);return;
  }
  if(archive){
    await send('工作区里只有一个资料压缩包。请列出包内成员，用并行子任务为展览制作两份可交付的 Word 分册。第一册把两份清单合起来查找重复编号和唯一编号，保留展品中文名称、编号及对应来源。第二册实际看扫描件，将可见文字和红蓝柱数值整理为中文图表说明。发布两个单独的docx后，再按清单在前、图表在后把两个已经发布的成果组装成第三份Word合订本。用本机组装工具直接引用分册，不能重写。当前打开的Word不动。结束时请只列出3个文件名。');
    const end=await complete(1);
    assert(end.outputs.filter(o=>o.format==='docx').length>=3);
    const result={model:selected.model,steps:end.steps,peak:end.peak,images:end.images,jobs:end.jobs.map(j=>[j.key,j.status,j.inputs]),files:end.outputs.map(o=>o.name)};
    fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2));log('PASS '+JSON.stringify(result));
    app.exit(0);return;
  }
  if(general){
    await send('这些是假想的三件工作，请在工作区另存文件，不改当前Word。先列目录。使用agent_tasks把能并行的部分分给独立子任务，自己设计输入、组合方式和先后顺序。第一，把stage.txt改写成自然的英文入场通知，保留全部时间、地点和标记，单独保存为Markdown。第二，对照manual和change找出冲突与一致项，保留文件名和关键编号，不能擅自选一个温度，不要给设备操作建议。第三，实际看chart图片，提取红蓝两柱的数字和图中编号。使用agent_publish把第二、三项的结果按序组成一份可下载Word。最后列出两个文件名即可。');
    const end=await complete(1);
    assert(end.jobs.filter(j=>j.status==='done').length>=2 && end.images>=1 && end.peak>=2);
    assert(end.outputs.some(o=>o.format==='md')&&end.outputs.some(o=>o.format==='docx'));
    const result={model:selected.model,steps:end.steps,peak:end.peak,images:end.images,jobs:end.jobs.map(j=>[j.key,j.status,j.inputs]),files:end.outputs.map(o=>o.name)};
    fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2));log('PASS '+JSON.stringify(result));
    app.exit(0);return;
  }
  await send('合成研究验收第一阶段。只读取本次工作区，不改Word。先列出14个文件。用 agent_research 按列出的 F 编号并行研读其中全部13份非Excel资料，重点是每份TXT的完整Confirmation code、文档的证据编号与数据、扫描PDF和图中红蓝两柱数值、放映文件的备注。确保13份都读完，对未读部分接续。用agent_note保存计划和带出处的证据。然后在 sales.xlsm 中用 workspace_excel_read 检查 Revenue 与 Formulas 两表，实际调用 workspace_excel_info。新建名为研究分析的 Excel 底稿，在一次 workspace_excel_edit 中用两次 import_range 把 Revenue!A1:D5 和 Formulas!A1:A3 分别复制到新工作表 Raw 和 Control。将 Sheet1 改名为 Summary，用跨表公式算全部利润（收入减成本）、East 利润、Control最后一行的缓存值，并用 verify 读回。再调用 workspace_excel_read 检查保存的 Summary 结果。请记录底稿名称、单元格和结论，回复简短进度等待后续。');
  // Interrupt a live run only after the requested saved workbook has been
  // read back. Continue through the normal composer and the on-disk snapshot.
  await until(async()=>js('(async()=>{if(pagepilotWorkspaceSession()==="new")return false;const t=await pagepilotFiles.task(pagepilotWorkspaceSession());return !!(t?.status==="done"||t?.log.some(r=>r.tool==="workspace_excel_read"&&r.sheet==="Summary"&&r.file_id?.startsWith("results:")))})()'),'saved paper read back',540000);
  if(await js('ppQA.active()')){
    await js(ui+'.querySelector("#agent-run").click()');await wait(200);
    await js(ui+'.querySelector("#agent-pause").click()');await wait(200);
    await js(ui+'.querySelector("#close").click()');
  }
  const first=await complete(1);
  assert(first?.peak>=2 && first.images>=2 && first.compactions>=1, 'parallel vision and compaction');
  const evidence = JSON.stringify(first.sources);
  const markers = JSON.parse(fs.readFileSync(path.join(folder,'markers.json')));
  for(const code of markers)assert(evidence.toUpperCase().includes(code),'missing '+code);
  assert(first.cells.some(c=>c.sheet==='Summary' && c.preview.includes('165') && c.preview.includes('90') && c.preview.includes('220')),'verified Excel');
  await send('继续上次长任务\n现在只执行第二阶段，第一阶段的已核验结果沿用本地记录，不重复处理文件、不再创建底稿。我授权在当前合成测试 Word 的开头插入一份200字左右的简报，保留原文。标题固定为“研究汇编”，只出现一次。写明文档证据编号、红蓝柱数值、利润及控制值、底稿表名和单元格出处。用 agent_note 保存报告章节，先读 pagepilot_capabilities、pagepilot_context、pagepilot_objects 的schema，再检查正文开头空范围（kind=range，scope={area:main,start:0,end:0}），调用 agent_insert 插入章节，最后读回检查并结束。');
  const end=await complete(2);
  assert(end.steps>first.steps && end.segments===first.segments,'checkpoint reused');
  assert(end.notes.some(n=>n.inserted),'Word write via saved chapters');
  const report={model:selected.model,contextWindow,steps:end.steps,peak:first.peak,images:first.images,segments:first.segments,
    compactions:end.compactions,interrupted:first.status==='paused',markers:markers.length,files:files.length,verified:true};
  fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(report,null,2));log('PASS '+JSON.stringify(report));
  app.exit(0);
})().catch(async e=>{
  log('FAIL '+e.stack);
  if(storm){
    try{
      const state=await js('({faults:ppQA.faults,samples:ppQA.samples})');
      fs.writeFileSync(path.join(out,'partial-metrics.json'),redacted(JSON.stringify(state)));
    }catch{}
  }
  try { log('diagnostic '+await js('document.body.innerText.slice(-450)')); } catch {}
  restore(); app.exit(1);
});
setTimeout(()=>{restore();app.exit(2)},compare?1500000:915000).unref();

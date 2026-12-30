const {app,BrowserWindow,ipcMain}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const screenshots=!process.argv.includes('--no-screenshots');
const root=path.resolve(__dirname,'..'),out=path.join(root,'.temp/workspace-ui');fs.mkdirSync(out,{recursive:true});
app.setPath('userData',path.join(out,'profile'));
let win;const selected=path.join(root,'.temp/workspace-tests/references');
const store=require('../chatbox/workspace-main.cjs').install({ipcMain,primary:()=>win,root:path.join(root,'dist'),folder:path.join(out,'store-'+process.pid),dialog:{showOpenDialog:async()=>({canceled:false,filePaths:[selected]}),showSaveDialog:async()=>({canceled:false,filePath:path.join(out,'exported-'+process.pid+'.xlsx')}),showMessageBox:async()=>({response:1})}});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const until=async(check,label)=>{for(let i=0;i<100;i++){if(await check())return;await wait(100);}throw Error('Timed out '+label)};
const checks=[];const pass=x=>{checks.push(x);console.log('PASS',x)};
app.whenReady().then(async()=>{
 const html=path.join(out,'host.html');
 fs.writeFileSync(html,`<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#f6f7f9;color:#263142;font:14px 'Segoe UI';}header{padding:20px;border-bottom:1px solid #ddd}main{padding:28px;line-height:1.8}footer{position:fixed;bottom:14px;left:14px;right:14px;background:white;border-radius:17px;padding:12px;box-shadow:0 4px 20px #1231}textarea{width:100%;border:0;height:45px;resize:none}#pagepilot-toolbar-slot{display:inline-flex;align-items:center;gap:4px}</style><header>PagePilot · 研究助手</header><main><b>从资料，到有依据的结论。</b><p>将报告、数据与图表加入工作区。<br>针对问题按需阅读，保留可复核的分析底稿。</p></main><footer><textarea id="message-input" placeholder="继续撰写研究报告…"></textarea><span id="pagepilot-toolbar-slot"></span></footer><input id="native-file" type="file" hidden><script>window.pagepilotWorkspaceSession=()=>window.__session||'qa-main';</script>`);
 win=new BrowserWindow({show:false,width:900,height:760,webPreferences:{preload:path.join(root,'chatbox/workspace-preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
 const errors=[];win.webContents.on('console-message',details=>{if(details.level==='error')errors.push(details.message)});
 await win.loadFile(html);
 await win.webContents.executeJavaScript("window.pagepilotAgent={active:new Map(),command:'继续上次长任务'};"+fs.readFileSync(path.join(root,'chatbox/agent-interface.js'),'utf8')+fs.readFileSync(path.join(root,'chatbox/agent-panel.js'),'utf8')+";void 0");
 await win.webContents.executeJavaScript(fs.readFileSync(path.join(root,'chatbox/workspace-ui.js'),'utf8'));
 if(screenshots)win.showInactive();
 const js=code=>win.webContents.executeJavaScript(code,true),q=`document.querySelector('pagepilot-workspace').shadowRoot`;
 await until(()=>js(`!!${q}.querySelector('#trigger')`),'component');
 await js(`document.querySelector('#message-input').value='保留的研究草稿';${q}.querySelector('#trigger').click()`);
 await until(()=>js(`${q}.querySelector('#panel').matches(':popover-open')`),'open');
 await js(`${q}.querySelector('#folder').click()`);
 await until(()=>js(`${q}.querySelectorAll('.row').length===1`),'folder grant');
 pass('native chooser grants folder without parsing it');
 await js(`${q}.querySelector('.detail').click()`);await until(()=>js(`${q}.querySelectorAll('.row').length>8`),'folder browse');
 const filter=(id,text)=>js(`(()=>{const e=${q}.getElementById('${id}');e.value=${JSON.stringify(text)};e.dispatchEvent(new Event('input'))})()`);
 await filter('file-query','not-a-real-file-1820');
 assert.equal(await js(`${q}.querySelectorAll('.row:not([hidden])').length`),0);
 await filter('file-query','');
 assert(await js(`${q}.querySelectorAll('.row:not([hidden])').length>8`));
 const task={version:1,workspace:store.get('qa-main').id,session:'qa-main',status:'paused',updated:Date.now(),steps:28,segments:42,images:6,peak:3,compactions:4,recoveries:0,window:32768,estimated:17480,reserve:8192,
   handoffs:{steps:1,readers:3},goal:'核对年度收入、成本与分地区利润，分章合写研究报告。',plan:'核对利润表与访谈记录，补齐第三章引用',
   sources:['年度经营报告.pdf','访谈纪要.docx','华东区域调研.ppsx','分部收入明细.xlsm','现场记录.tiff'].map((name,i)=>({name,ref:'F'+(i+1),status:i===3?'partial':'read',next:i===3?{start:51,offset:0}:null,evidence:[{location:'第 1 页',note:'<b>文本</b> 只显示，不执行。'}]})),
   notes:[{key:'研究设计',text:'样本来自华东及华西。'}],cells:[{sheet:'区域汇总',range:'C2:C5',preview:'90, 75, 165'}],log:[{tool:'workspace_excel_read'},{tool:'workspace_find'}]};
 task.updates=[{text:'请同时核对华东和华西的差额 <i>只作文本</i>',at:5,delivered:6}];
 task.meter={plannedWindow:32768,main:{calls:28,reported:27,peakTotal:28714,cacheReports:23,cacheReads:9000,cacheInputs:10000},worker:{calls:35,peakTotal:5234},summary:{calls:2},highWater:1,
   history:Array.from({length:28},(_,i)=>({step:i+1,window:32768,estimate:13900+i*120,input:i===3?null:13380+(i%6)*1550,output:860,compactions:Math.floor(i/6),pruned:1}))};
 store.task('qa-main',task.workspace,task);
 for(const width of [360,480,900]){
  win.setSize(width,760);await wait(200);await js(`document.querySelector('pagepilot-workspace').place()`);
  const bounds=await js(`(()=>{const p=${q}.querySelector('#panel'),r=p.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,w:innerWidth,h:innerHeight,overflow:p.scrollWidth>p.clientWidth}})()`);
  assert(bounds.left>=0&&bounds.right<=bounds.w&&bounds.top>=0&&bounds.bottom<=bounds.h&&!bounds.overflow,JSON.stringify(bounds));
  assert.equal(await js(`document.querySelector('#message-input').value`),'保留的研究草稿');
  if(screenshots)fs.writeFileSync(path.join(out,`workspace-${width}.png`),(await win.webContents.capturePage()).toPNG());pass('popover fits '+width+' and preserves draft');
 }
 await js(`${q}.querySelector('#agent-toggle').click()`);
 await until(()=>js(`${q}.querySelectorAll('#agent-list details').length===5`),'stored task');
 assert(await js(`${q}.querySelector('#agent-detail').textContent.includes('自动接续 4 次')`));
 await js(`${q}.querySelector('#agent-usage summary').click()`);
 assert.equal(await js(`${q}.querySelectorAll('#agent-usage table tbody tr').length`),28);
 assert(await js(`${q}.querySelector('#agent-usage-body').textContent.includes('90.0%（23 次回报）')`));
 assert.equal(await js(`${q}.querySelectorAll('#agent-trend i').length`),25);
 assert(await js(`${q}.querySelector('#agent-basis').textContent.includes('实测') && !${q}.querySelector('#agent-changes i')`));
 for(const width of [320,360,480,900]){
  win.setSize(width,760);await wait(180);await js(`document.querySelector('pagepilot-workspace').place()`);
  const fits=await js(`(()=>{const r=${q},p=r.querySelector('#panel'),b=p.getBoundingClientRect();return b.top>=0&&b.right<=innerWidth&&['#panel','#agent-page','#agent-controls'].every(sel=>{const e=r.querySelector(sel);return e.scrollWidth<=e.clientWidth+1})})()`);
  assert(fits,'agent panel at '+width);
  fs.writeFileSync(path.join(out,'agent-'+width+'.png'),(await win.webContents.capturePage()).toPNG());
 }
 await js(`${q}.querySelector('#agent-usage summary').click()`);
 await js(`${q}.querySelector('#agent-list summary').click()`);
 assert(await js(`${q}.querySelector('#agent-list details[open] div').textContent.includes('<b>文本</b>')`));
 await js(`${q}.querySelector('#agent-tabs button:nth-child(2)').click();${q}.querySelector('#agent-list summary').click()`);
 assert(await js(`${q}.querySelector('#agent-list').textContent.includes('C2:C5')`));
 await js(`${q}.querySelector('#agent-resume').click()`);
 assert.equal(await js("document.querySelector('#message-input').value"),'保留的研究草稿');
 const live={...task,answer:'live',status:'running',steps:18,plan:'核对 320 份运输凭证，汇总分站差额',updates:[],images:0,notes:[],
   jobs:Array.from({length:320},(_,i)=>({key:'运单核验 · '+String(i+1).padStart(3,'0'),inputs:['F'+(i+1)],
     status:i<214?'done':i===244?'blocked':'queued',count:i<214?1:0,goal:'按签收记录核对站点与费用',error:i===244?'来源文件正在使用中':''})),
   outputs:[{ref:'D1',file_id:'doc1',name:'核验说明.docx',characters:1134}],actions:[{paper_ref:'W1',file_id:'results:sheet1',status:'saved',name:'分站核验.xlsx'}],
   meter:{...task.meter,main:{...task.meter.main,input:210000,output:7000,cacheInputs:210000,cacheReads:189000},
     worker:{calls:38,input:60000,output:5400,cacheInputs:60000,cacheReads:0}}};
 await js(`document.querySelector('pagepilot-workspace').status('');document.querySelector('footer').prepend(document.createElement('pagepilot-activity'));
   pagepilotAgent.active.set('qa-main',{state:${JSON.stringify(live)},reading:new Set(['job:运单核验 · 215','job:运单核验 · 216']),startedAt:Date.now()-82000});
   window.dispatchEvent(new CustomEvent('pagepilot:task',{detail:{session:'qa-main',status:'running'}}));void 0`);
 await until(()=>js(`${q}.getElementById('pp-hit').textContent==='70.0%'`),'weighted cache hits');
 assert.equal(await js(`document.querySelector('pagepilot-activity').shadowRoot.getElementById('progress').textContent`),'214 / 320');
 assert.equal(await js(`${q}.getElementById('pp-saved').textContent`),'2');
 await js(`${q}.querySelector('#agent-tabs button:nth-child(3)').click();${q}.getElementById('refresh').click()`);
 await wait(120);
 assert(await js(`${q}.querySelector('#panel').classList.contains('agent-view')`));
 for(const width of [320,480,900]){
   win.setSize(width,760);await wait(170);await js(`document.querySelector('pagepilot-workspace').place()`);await wait(70);
   assert(await js(`['panel','agent-page','pp-stats','pp-work','agent-controls'].every(id=>{const e=${q}.getElementById(id);return e.scrollWidth<=e.clientWidth+1})`),'live layout '+width);
   if(screenshots)fs.writeFileSync(path.join(out,'agent-live-'+width+'.png'),(await win.webContents.capturePage()).resize({width}).toPNG());
 }
 await filter('pp-query','319');
 assert.equal(await js(`${q}.querySelectorAll('#agent-list details').length`),1);
 await filter('pp-query','');await js(`${q}.getElementById('pp-issues').click()`);
 assert.equal(await js(`${q}.querySelectorAll('#agent-list details').length`),1);
 assert(await js(`${q}.getElementById('agent-list').textContent.includes('245')`));
 await js(`pagepilotAgent.active.delete('qa-main');window.dispatchEvent(new CustomEvent('pagepilot:task',{detail:{session:'qa-main',status:'done'}}));void 0`);
 await until(()=>js(`document.querySelector('pagepilot-activity').hidden`),'clear running indicator');
 pass('active composer, weighted cache, responsive progress, task refresh, file and issue filters across 320 jobs');
 await js(`${q}.querySelector('#agent-files').click()`);
 pass('long task across 320–900px, safe source detail, Excel cells and draft protection');
 await js(`document.documentElement.classList.add('dark');document.querySelector('pagepilot-workspace').place()`);assert(await js(`document.querySelector('pagepilot-workspace').hasAttribute('dark')`));
 if(screenshots)fs.writeFileSync(path.join(out,'workspace-dark.png'),(await win.webContents.capturePage()).toPNG());pass('dark theme');
 await js(`${q}.querySelector('#settings').click()`);await until(()=>js(`!${q}.querySelector('#prefs').hidden`),'preferences');
 await js(`${q}.querySelector('#limit').value='200';${q}.querySelector('#save').click()`);await until(()=>js(`${q}.querySelector('#status').textContent==='已保存'`),'save preferences');
 assert.equal((await js(`window.pagepilotFiles.preferences()`)).maxFileMB,200);pass('persistent size preference');
 // Browser-created File, not a JS File shim: verifies Electron 44 getPathForFile.
 win.webContents.debugger.attach('1.3');
 const doc=await win.webContents.debugger.sendCommand('DOM.getDocument');
 const {nodeId}=await win.webContents.debugger.sendCommand('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'#native-file'});
 await win.webContents.debugger.sendCommand('DOM.setFileInputFiles',{nodeId,files:[path.join(selected,'report.docx')]});
 const attached=await js(`window.pagepilotFiles.add('qa-main',Array.from(document.querySelector('#native-file').files))`);assert.equal(attached.errors.length,0);assert.equal(attached.added[0].name,'report.docx');
 win.webContents.debugger.detach();pass('real file input survives isolated preload path resolution');
 // Real renderer DragEvents through the isolated preload and persistent store.
 await js(`document.querySelector('pagepilot-workspace').goVirtual('');window.dispatchEvent(new Event('pagepilot:files'))`);
 await until(()=>js(`${q}.querySelectorAll('.row').length===2`),'mixed source root');
 const create=async name=>{await js(`${q}.querySelector('#new-folder').click();${q}.querySelector('#folder-name').value=${JSON.stringify(name)};${q}.querySelector('#organize-save').click()`);await until(()=>Promise.resolve(store.get('qa-main').collections.some(c=>c.name===name)),'create '+name);await wait(250);return 'virtual:'+store.get('qa-main').collections.find(c=>c.name===name).id;};
 const a=await create('研究报告'),b=await create('证据资料');
 const drag=async(source,target,edge=.5)=>{await js(`(()=>{const root=${q},source=root.querySelector('[data-id="${source}"]'),target=root.querySelector(${JSON.stringify(target)}),dataTransfer=new DataTransfer(),box=target.getBoundingClientRect();source.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer}));target.dispatchEvent(new DragEvent('dragover',{bubbles:true,dataTransfer,clientY:box.top+box.height*${edge}}));target.dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer,clientY:box.top+box.height*${edge}}));source.dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer}));})()`);await wait(400);};
 await drag(attached.added[0].id,`[data-id="${a}"]`);
 await until(()=>Promise.resolve(store.get('qa-main').sources.find(s=>s.id+':'===attached.added[0].id).parent===a.slice(8)),'file dragged into virtual folder');
 await drag(b,`[data-id="${a}"]`);
 await until(()=>Promise.resolve(store.get('qa-main').collections.find(c=>'virtual:'+c.id===b).parent===a.slice(8)),'virtual folder nested by drag');
 await js(`${q}.querySelector('[data-id="${a}"] .detail').click()`);await until(()=>js(`!!${q}.querySelector('[data-id="${b}"]')`),'nested contents');
 await js(`${q}.querySelector('[data-id="${b}"]').dispatchEvent(new KeyboardEvent('keydown',{key:'F2',bubbles:true}));${q}.querySelector('#folder-name').value='原始证据';${q}.querySelector('#organize-save').click()`);
 await until(()=>Promise.resolve(store.get('qa-main').collections.find(c=>'virtual:'+c.id===b).name==='原始证据'),'keyboard rename');
 await drag(attached.added[0].id,'#crumb button');
 await until(()=>Promise.resolve(store.get('qa-main').sources.find(s=>s.id+':'===attached.added[0].id).parent===''),'drag file out to root');
 await js(`${q}.querySelector('#crumb button').click()`);await until(()=>js(`!!${q}.querySelector('[data-id="${a}"]')`),'root');
 await js(`${q}.querySelector('[data-id="${a}"] [title="删除虚拟文件夹"]').click()`);
 await until(()=>Promise.resolve(!store.get('qa-main').collections.length),'delete virtual subtree');assert(fs.existsSync(path.join(selected,'report.docx')));
 pass('virtual-folder create, nested drag, file in/out, keyboard rename, delete; real source retained');
 // First send replaces the home component. Only submission may adopt its draft;
 // navigating from the home page to an unrelated chat must leave the draft alone.
 store.add('new',[path.join(selected,'report.docx')]);
 store.collection('new','create',{name:'发送前的资料'});
 const draft=store.get('new');
 await js(`window.__session='new';window.dispatchEvent(new Event('pagepilot:session'))`);
 await until(()=>js(`${q}.querySelector('#badge').textContent==='1'&&${q}.querySelectorAll('.row').length===2`),'draft references');
 await js(`window.__session='qa-unrelated';window.dispatchEvent(new Event('pagepilot:session'))`);
 await until(()=>js(`${q}.querySelector('#badge').textContent===''`),'unrelated chat stays empty');
 assert.equal(store.get('new').id,draft.id);assert.equal(store.get('qa-unrelated').sources.length,0);
 await js(`window.__session='new';window.dispatchEvent(new Event('pagepilot:session'))`);
 await until(()=>js(`${q}.querySelector('#badge').textContent==='1'`),'draft retained on return');
 await js(`(async()=>{const context=await window.pagepilotFiles.context('new');await window.pagepilotFiles.adopt('new','qa-sent',context.workspace_id);document.querySelector('pagepilot-workspace').remove();window.__session='qa-sent';window.dispatchEvent(new Event('pagepilot:session'));})()`);
 await until(()=>js(`${q}.querySelector('#badge').textContent==='1'&&${q}.querySelectorAll('.row').length===2`),'references after first-send remount');
 await js(`${q}.querySelector('#trigger').click()`);
 assert.equal((await js(`window.pagepilotFiles.context(window.pagepilotWorkspaceSession())`)).workspace_id,draft.id);
 assert.equal(await js(`Array.from(${q}.querySelectorAll('.name')).some(e=>e.textContent==='report.docx')`),true);
 assert.notEqual(store.get('new').id,draft.id);
 const rejected=await js(`window.pagepilotFiles.adopt('new','qa-stale','00000000000000000000000000000000').then(()=>false,()=>true)`);
 assert(rejected,'IPC must forward the captured workspace ID for stale-send validation');
 pass('first-send remount retains files and folders; UI/MCP IDs agree; unrelated chats and future drafts stay separate');
 await js(`window.__session='qa-other';window.dispatchEvent(new Event('pagepilot:session'))`);await until(()=>js(`${q}.querySelector('#badge').textContent===''`),'isolation');pass('chat workspace isolation');
 const context=store.get('qa-other');
 const paper=await store.worker('analyze',{workspace_id:context.id,columns:['A'],rows:[[12],[18]],metrics:[{column:'A',op:'sum'}]});
 await js(`window.dispatchEvent(new Event('pagepilot:files'))`);await until(()=>js(`${q}.querySelector('.name')?.textContent==='分析底稿'`),'papers');
 assert.equal(await js(q+'.querySelector("[data-paper=folder] .ai-badge").textContent'),'AI 生成');
 win.setSize(360,760);await js("document.documentElement.classList.remove('dark');document.querySelector('pagepilot-workspace').place()");await wait(250);
 await js(`${q}.querySelector('.detail').click()`);await until(()=>js(`!!${q}.querySelector('[title="导出底稿"]')`),'paper actions');
 assert.equal(await js(q+'.querySelector("[data-paper=file] .ai-badge").textContent'),'AI 生成');
 await js(q+".querySelector('#panel').showPopover()");await wait(450);
 fs.writeFileSync(path.join(out,'paper-badge.png'),(await win.webContents.capturePage()).toPNG());
 store.collection('qa-other','create',{name:'附录'});
 const virtual='virtual:'+store.get('qa-other').collections[0].id;
 store.move('qa-other',[paper.file_id],virtual);
 const publication=await js("window.pagepilotFiles.artifact('qa-other','"+context.id+"',{action:'publish',format:'docx',title:'流程验收',parts:[{kind:'note',text:'原文完整保留。'}]})");
 assert(publication.saved&&fs.existsSync(store.resultPath('qa-other',publication.file_id)));
 await js(q+'.querySelector("#crumb button").click()');
 await until(()=>js(q+'.querySelectorAll("[data-paper=folder] .ai-badge").length===2'),'both managed folders');
 await wait(220);
 fs.writeFileSync(path.join(out,'output-folders.png'),(await win.webContents.capturePage()).toPNG());
 const clickRow=async id=>js(q+'.querySelector(\'[data-id="'+id+'"] .detail\').click()');
 await clickRow('documents:');await until(()=>js(q+'.querySelector("[title=导出文稿]")!==null'),'word controls');
 await js(q+'.querySelector("#crumb button").click()');
 await until(()=>js(q+'.querySelectorAll("[data-paper=folder]").length===2'),'back to root');
 await clickRow(virtual);
 await until(()=>js(q+'.querySelector("[data-paper=reference] .ai-badge")?.textContent==="AI 生成"'),'marked alias');
 assert(await js(q+'.querySelector(".meta").textContent.includes("底稿引用")'));
 await js(q+'.querySelector(".remove").click()');await until(()=>js(q+'.querySelector("#empty")!==null'),'alias removed');
 assert(fs.existsSync(store.resultPath('qa-other',paper.file_id)));
 await js(q+'.querySelector("#crumb button").click()');await until(()=>js(q+'.querySelectorAll("[data-paper=folder]").length===2'),'root again');
 await clickRow('results:');await until(()=>js(q+'.querySelector("[title=导出底稿]")!==null'),'paper still exists');
 pass('AI provenance badges on pinned folders, generated Word and Excel outputs and removable virtual references');
 await js(`${q}.querySelector('[title="导出底稿"]').click()`);await until(()=>Promise.resolve(fs.existsSync(path.join(out,'exported-'+process.pid+'.xlsx'))),'export');
 assert(fs.readFileSync(path.join(out,'exported-'+process.pid+'.xlsx')).equals(fs.readFileSync(store.resultPath('qa-other',paper.file_id))));pass('export preserves complete working paper');
 await js(`${q}.querySelector('[title="删除底稿"]').click()`);await until(()=>Promise.resolve(!fs.existsSync(path.join(out,'store-'+process.pid,'results',context.id,paper.name))),'delete');
 assert(fs.existsSync(path.join(out,'exported-'+process.pid+'.xlsx')));pass('delete only managed paper; export retained');
 await js(`${q}.querySelector('#close').click()`);assert.equal(await js(`${q}.querySelector('#trigger').getAttribute('aria-expanded')`),'false');pass('collapse frees visible chat area');
 assert.deepEqual(errors,[]);fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({passed:true,checks},null,2));app.exit(0);
}).catch(e=>{fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({error:e.stack,checks},null,2));console.error(e);app.exit(1)});
setTimeout(()=>app.exit(2),90000).unref();

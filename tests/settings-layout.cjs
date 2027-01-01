// Renderer layout QA only. The real IPC/Word path is tested separately.
const {app,BrowserWindow,ipcMain}=require('electron'),path=require('node:path');
app.setPath('userData',path.resolve(__dirname,'../.temp/layout-profile-'+process.pid));
const fs=require('node:fs'),report=path.resolve(__dirname,'../.temp/settings-layout-result.json'),results=[];fs.mkdirSync(path.dirname(report),{recursive:true});
const assert=require('node:assert/strict');
let mode='window',prefs={maxFileMB:100,searchDepth:3},writes=0,preferenceWrites=0;
ipcMain.handle('pagepilot:workspace-preferences',(_,v)=>{if(v){prefs=v;preferenceWrites++;}return prefs;});
ipcMain.handle('pagepilot:settings',(_,action,args)=>{
 if(action==='read')return {theme:0,navigationGap:36,aiMode:mode,headingRules:''};
 if(action==='write'){mode=args.aiMode;writes++;}
 return {};
});
app.whenReady().then(async()=>{
 const win=new BrowserWindow({width:620,height:530,title:'PagePilot · 布局测试',webPreferences:{preload:path.resolve(__dirname,'../chatbox/settings-preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
 await win.loadFile(path.resolve(__dirname,'../chatbox/settings.html'));win.setTitle('PagePilot · 布局测试');
 for(const width of [620,880]){win.setSize(width,530);await new Promise(r=>setTimeout(r,300));
  const data=await win.webContents.executeJavaScript(`(()=>{const boxes=[...document.querySelectorAll('.palette')].map(x=>x.getBoundingClientRect());return {innerWidth,ok:boxes.every(b=>b.left>=0&&b.right<=innerWidth)&&boxes.every((a,i)=>boxes.slice(i+1).every(b=>a.right<=b.left||b.right<=a.left||a.bottom<=b.top||b.bottom<=a.top))};})()`);results.push({width,content:win.getContentSize(),...data});fs.writeFileSync(report,JSON.stringify(results));if(!data.ok||Math.abs(data.innerWidth-win.getContentSize()[0])>2)throw Error('palette overlap or stale viewport '+width);console.log('PASS settings width '+width);
 }
 const js=code=>win.webContents.executeJavaScript(code);
 const wait=async condition=>{for(let i=0;i<50;i++){if(await js(condition))return;await new Promise(r=>setTimeout(r,30));}throw Error(condition);};
 await wait('!document.getElementById("save").disabled');
 await js("document.getElementById('workspaceLimit').value='213';document.getElementById('rules').value='draft'");
 mode='sidebar';prefs.searchDepth=6;
 await js("window.dispatchEvent(new Event('focus'))");
 await wait("document.getElementById('mode').value==='sidebar' && document.getElementById('workspaceDepth').value==='6'");
 assert.equal(await js("document.getElementById('workspaceLimit').value"),'213');
 assert.equal(await js("document.getElementById('rules').value"),'draft');
 await js("document.getElementById('save').click()");
 await wait('!document.getElementById("save").disabled');
 assert.equal(mode,'sidebar');assert.deepEqual(prefs,{maxFileMB:213,maxStreamMB:100,searchDepth:6});
 mode='window';await js("document.getElementById('save').click()");
 await wait('!document.getElementById("save").disabled');assert.equal(mode,'window');
 await js("document.getElementById('mode').value='sidebar';window.dispatchEvent(new Event('focus'));document.getElementById('save').click()");
 await wait('!document.getElementById("save").disabled');
 assert.equal(mode,'sidebar');assert.equal(preferenceWrites,1);assert.equal(writes,3);
 console.log('PASS mode, unsaved draft, concurrent focus refresh and save, workspace merge, no stale writes');
 if(process.argv.includes('--quick'))return app.quit();
 win.setSize(620,530);console.log('READY_LAYOUT_QA');setTimeout(()=>app.quit(),120000);
}).catch(e=>{console.error(e);app.exit(1)});
app.on('window-all-closed',()=>app.quit());

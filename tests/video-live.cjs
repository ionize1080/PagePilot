// Opt-in real Qwen vision, with a private synthetic clip and a corrupt file.
// Uses a full dev FFmpeg encoder on PATH. Only the shipped binaries decode it.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const labels=['217','394','851','639','473','126'];
function files(profile){
  const video=path.join(profile,'sequence.mp4'),broken=path.join(profile,'unavailable.docx');
  const draw=labels.map((v,i)=>"drawtext=fontfile=arial.ttf:text="+v+":fontcolor=white:fontsize=130:x=(w-tw)/2:y=(h-th)/2:enable='between(t,"+i+","+(i+1)+")'").join(',');
  require('node:child_process').execFileSync('ffmpeg',['-nostdin','-loglevel','error','-f','lavfi','-i','color=c=0x1f4066:s=640x360:d=6:r=10',
    '-vf',draw,'-an','-c:v','libx264','-threads','2',video],{cwd:path.join(process.env.WINDIR,'Fonts'),windowsHide:true});
  fs.writeFileSync(broken,'invalid container');
  return [broken,video];
}
async function test({js,qa,wait,until,send,log}){
  await js(qa+'.querySelector("#trigger").click()');await wait(300);
  await js(qa+'.querySelector("#add").click()');
  await until(()=>js(qa+'.querySelectorAll(".row").length===2'),'two sources');
  await js(qa+'.querySelector("#close").click()');
  await send('仅在本聊天工作区只读操作。先尝试读取 docx，文件损坏可跳过。然后请用一次视频拼图看六幅画面，依次读出数字。另取 3.5 秒的单帧核对。最后两行按 CODES=六组数字用英文逗号隔开 和 CHECK=单帧数字 输出，不要读取或写入当前 Word。');
  await until(()=>js('!!desktopQA.current()'),'started',30000);
  await until(()=>js('!desktopQA.current()'),'finished',190000);
  await wait(550);
  const row=await js('(async()=>{const t=desktopQA.last,m=(await desktopQA.history()).messages.at(-1);return {status:t.status,steps:t.steps,views:t.images,tools:t.log.map(x=>x.tool),asks:t.decisionCounts.shown,writes:t.actions.length,answer:m.contentParts.filter(x=>x.type==="text").map(x=>x.text).join("")}})()');
  log('OBS '+JSON.stringify(row));
  const answer=row.answer.replace(/[\s*\x60]/g,'').replaceAll('，',',');
  assert(answer.includes('CODES='+labels.join(','))&&answer.includes('CHECK='+labels[3]));
  assert(row.tools.includes('workspace_read')||row.tools.includes('workspace_read_batch'));
  assert.equal(row.views,2);assert.equal(row.asks,0);assert.equal(row.writes,0);assert.equal(row.status,'done');
  log('PASS six labels in order and targeted frame after local parse failure');
}
module.exports={files,test};

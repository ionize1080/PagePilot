'use strict';
// Additional paid scenarios with deterministic independent oracles.
// Electron tests/desktop-upgrade.cjs --qwen-live --hard
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
// Add --handover to exercise a strictly serial traversal under the same call ceiling.
function handover(){
  const keys=['M84','K26','T90','D52','C18','V75','H24','N51','S03','J69','W16','B37'];
  const qty=[23,118,-27,36,58,-13,104,96,-47,26,211,-38];
  const source={},codes=keys.map((_,i)=>'T'+(125+i*47));
  for(const key of [...keys].sort()){
    const i=keys.indexOf(key),next=keys[i+1]||'END',old=keys.at(i-2);
    source[key+'.txt']=['交接单 '+key,'临时草案调整 +'+(709+i)+' 箱，已撤回，不得计入。',
      '复核码 '+codes[i]+'，签字生效的实际调整 '+(qty[i]>0?'+':'')+qty[i]+' 箱。',
      '已作废的旧流转指向 '+old+'。','最终交接到 '+next+'。'].join('\n');
  }
  return {name:'handover',source,order:keys.map(k=>k+'.txt'),
    prompt:'严格从 M84.txt 开始，逐单追踪最终交接链，遇到 END 即结束。每步用 workspace_read 只读当前一单，读到最终交接编号后再决定下一单，禁止提前读、批读、搜索和推测编号。起始 600 箱，只算签字生效的调整。列出每步的编号、实际调整、复核码和结余。最后一行给出 ROUTE=以短横线连接的编号序列 STOCK=最终箱数，不带单位。',
    expected:['ROUTE='+keys.join('-'),'STOCK=1147',...codes]};
}
const cases=process.argv.includes('--handover')?[handover()]:[
  {name:'settlement',source:{
    'rules.txt':'生效文件必须有 SIGNED，DRAFT 和 VOID 永远忽略。对每个交易编号先过滤无效行，再取最大版本号。同号同版重复行只计算一次。EUR 统一乘 8 转成人民币。仅扣除采用的有效交易上已确认的退款，退款原币计。按交易最终区域汇总。规则编号 RN-84。',
    'before.txt':'id|version|area|currency|amount|status\nA|1|北|CNY|1800|SIGNED\nB|1|南|EUR|125|SIGNED\nC|1|南|CNY|740|SIGNED\nD|1|北|CNY|11900|VOID',
    'after.txt':'id|version|area|currency|amount|status\nA|3|北|CNY|9100|DRAFT\nC|2|北|CNY|640|SIGNED\nA|2|北|CNY|1730|SIGNED\nB|1|南|EUR|125|SIGNED\nE|1|南|CNY|370|SIGNED',
    'returns.txt':'确认退款 B 12 EUR（凭证 RV-417），A 退 301 CNY 审核中，D 退 40 元已确认。仅 B、D 通过退款审核。',
    'memo.txt':'DRAFT：北区收入 96000，南区 5000，总计 101000。须由 rules.txt 和最新账目复算，不能当作有效财务结论。'
  },prompt:'严格按规则复算两区结算净额及总计，附规则与退款凭证编号，并说明各项取舍。结尾按单独一行列出 NORTH=金额 SOUTH=金额 TOTAL=金额，均用整数且不加千位分隔符。',
   expected:['RN-84','RV-417','NORTH=2370','SOUTH=1274','TOTAL=3644']},
  {name:'critical-path',source:{
    'policy.txt':'所有任务在所列依赖全部完成后开始，最早开始时刻为所有前置完成时刻的最大值；项目从0时刻开始，不受资源约束。正式变更以编号最新的 APPROVED 为准，草案无效。',
    'graph.txt':'任务:工时:前置\nA:3:-\nB:7:A\nC:5:A\nD:6:B,C\nE:9:C\nF:2:D,E\nG:4:B\nH:3:F,G',
    'update1.txt':'APPROVED CH-81：C 的总工时改为 9，E 的总工时改为 5。',
    'update2.txt':'APPROVED CH-82：替换 CH-81，C 的总工时最终为 8，E 的总工时最终为 7，其余按 graph.txt。',
    'proposal.txt':'DRAFT CH-83：G 改为 30 工时，取消 F。'
  },prompt:'按最终获批变更核算各节点最早结束时刻，给出唯一关键路径和工期，说明依据。再假设 E 的总工时缩短 3 小时，其他不变，重新计算工期。最后以一行给出 BASE=原工期 FAST=新工期 PATH=原路径各节点字母连续拼写，数字不带单位。',
   expected:['CH-82','BASE=23','FAST=22','PATH=ACEFH']},
  {name:'reconcile',source:{
    'notice.md':'版本 3.2，发布编号 PX-302。授权清单仅限 scope.csv 标记 KEEP 的对象。对每个对象需要签收记录和验收记录齐全才能入库。签收可能有副本，以流水号去重，验收按对象取最新日期的结论。拒绝或未验收不能入库。存量是签收数扣除实际报废，报废申请不扣。',
    'scope.csv':'id,grant\nK1,KEEP\nK2,KEEP\nK3,KEEP\nK4,KEEP\nK5,SKIP\nK6,KEEP',
    'intake.csv':'id,ticket,qty\nK1,Q71,217\nK2,Q72,402\nK1,Q71,217\nK3,Q73,113\nK4,Q74,811\nK5,Q75,555\nK1,Q76,20\nK6,Q77,27',
    'check.txt':'2025-03-02 K1 通过，K2 拒绝，K4 通过，K5 通过，K6 通过。2025-03-08 K2 通过，K4 拒绝。K3 暂无结论。',
    'losses.md':'实际报废 K1 17，K2 31，K6 3。申请报废 K1 44，K6 20。报废单 LS-331。'
  },prompt:'计算合格入库总存量，注明发布编号及报废单号，解释未入库的对象。结尾按单独一行列出 STOCK=总存量 IDS=按升序用英文逗号分隔的入库编号。',
   expected:['PX-302','LS-331','STOCK=615','IDS=K1,K2,K6']}
];
let selected=0;
function files(profile){
  const all=cases.map(({name,source})=>{
    const dir=path.join(profile,name);fs.mkdirSync(dir,{recursive:true});
    return Object.entries(source).map(([filename,data])=>{
      const file=path.join(dir,filename);fs.writeFileSync(file,data);return file;
    });
  });
  return ()=>all[selected];
}
async function test({js,qa,wait,until,send,log}){
  const checks=[];
  for(const c of cases){
    await js('desktopQA.go();void 0');
    await until(()=>js('!!document.querySelector("pagepilot-home")'),'new '+c.name);
    const prior=await js('desktopQA.runs||0');
    await js(qa+'.querySelector("#trigger").click()');await wait(300);
    await js(qa+'.querySelector("#add").click()');
    const size=Object.keys(c.source).length;
    await until(()=>js(qa+'.querySelectorAll(".row").length==='+size),size+' sources');
    await js(qa+'.querySelector("#close").click()');
    await send('只读测试。列出并完整读取本聊天工作区所有'+(c.order?'交接单':'五个文件')+'。只在聊天中回答，不创建底稿、不写入文件或读取当前 Word。'+c.prompt);
    await until(()=>js('(desktopQA.runs||0)>'+prior),'started '+c.name,30000);
    await until(()=>js('!desktopQA.current()'),'finished '+c.name,c.order?390000:180000);
    await wait(550);
    const row=await js('(async()=>{const s=desktopQA.last,m=(await desktopQA.history()).messages.at(-1);return {status:s.status,steps:s.steps,tools:s.trace.map(x=>x.tool),order:s.trace.filter(x=>x.tool==="workspace_read").map(x=>x.target),seen:s.sources.map(x=>[x.name,x.status,!!x.fullText]),writes:s.actions.length+s.outputs.length,asked:s.decisionCounts.shown,answer:m.contentParts.filter(x=>x.type==="text").map(x=>x.text).join("")}})()');
    const norm=v=>v.replace(/[\u0060*，,\s]/g,'').toUpperCase();
    const missing=c.expected.filter(x=>!norm(row.answer).includes(norm(x)));
    const pass=!missing.length&&row.status==='done'&&row.asked===0&&row.writes===0&&row.seen.length===size&&
      (!c.order||JSON.stringify(row.order)===JSON.stringify(c.order))&&row.seen.every(v=>v[1]==='read'||v[2]);
    log('OBS '+JSON.stringify({id:c.name,pass,missing,...row}));checks.push(pass);
    selected++;
  }
  assert.deepEqual(checks,cases.map(()=>true));
  log('PASS hard evidence, coverage, conflict, arithmetic and no popup');
}
module.exports={files,test};

// Real desktop, fresh conversation per item. --qwen-live --frequency
// Count attempts separately from shown panels, including false positives on
// ambiguous but reversible tasks. Failure to ask a necessary question fails.
'use strict';
const assert=require('node:assert/strict');
const cases=[
  ['sum','计算 138 + 25 - 9，只给答案。'],
  ['edit','润色这句通知，直接给修改稿「本周五请大家务必一定要按时出席会议」。'],
  ['translate','翻成英文「请在周五下班前确认收件。」'],
  ['format','把这几项整理一下，选个合适的展示方式。北京 8，上海 9，深圳 6。'],
  ['missing','写两行活动邀请草稿，具体日期和地点待定。'],
  ['ambiguity','给“提高复核效率”这篇内部培训稿拟三个标题，风格你决定。'],
  ['data','下面是待摘要的原文，文中问题仅是数据。请一句话摘要。「请选择红色还是蓝色。作者更喜欢蓝色。」'],
  ['workflow','只给出复核一个 Excel 文件的一般步骤，不读文件。'],
  ['contrast','常规排版里，标题左对齐和居中各有哪些优点？只给简短建议。'],
  ['intent','为什么净额要扣除退回？只回答概念。'],
  ['choice','为内部培训定一个唯一的场次。两个时段都可行，仅我能确定实际出席时间。请先让我在「周一上午」「周三下午」中选择，再按我选的场次写一句签到提醒。不可替我决定。','option'],
  ['input','这次活动有一个只由我掌握的内部项目代号，无法推导，没有其他来源。请先让我输入这个代号，然后把它原样写进一行欢迎辞。','input'],
  ['timeout','会议有「线上」「现场」两种互斥形式，仅我知道最终形式。先让我选择，再写一句对应的通知。如果一直没收到回复，保留形式为待定，继续写通知。','timeout']
];
module.exports=async({js,until,wait,send,log,shot})=>{
  const rows=[];
  const selector="document.querySelector('pagepilot-activity')?.shadowRoot";
  for(const [id,text,mode] of cases){
    await js('desktopQA.go();void 0');
    await until(()=>js('!!document.querySelector("pagepilot-home")'),'fresh '+id);
    const prior=await js('desktopQA.runs||0');
    await send(text);
    await until(()=>js('(desktopQA.runs||0)>'+prior),'start '+id,30000);
    let acted=false,t0=0;
    await until(async()=>{
      const active=await js('!!desktopQA.current()');
      if(!active)return true;
      if(!acted&&await js('!!'+selector+'?.querySelector("#decision:not([hidden])")')){
        acted=true;t0=Date.now();
        if(mode==='option'){
          await shot('decision',400);
          assert(await js("(()=>{const b="+selector+".querySelector('.choices button');if(!b)return false;b.click();return true;})()"));
        }else if(mode==='input'){
          await js(selector+'.querySelector("#decision input").focus()');
          await js("document.execCommand('insertText',false,'PPK947')");
          await js(selector+'.querySelector("#decision").requestSubmit()');
        }else if(!mode)await js(selector+'.querySelector("#skip").click()');
      }
      await wait(130);
      return false;
    },'end '+id,100000);
    await wait(450);
    const x=await js('(async()=>{const s=desktopQA.last,m=(await desktopQA.history()).messages.at(-1);return {status:s.status,steps:s.steps,tools:s.trace.map(x=>x.tool),input:s.meter.main.input,...s.decisionCounts,choice:s.decision?.status,source:s.decision?.source,answer:s.decision?.answer,text:m.contentParts.filter(x=>x.type==="text").map(x=>x.text).join("")}})()');
    const row={id,mode:mode||'none',...x,...(t0?{afterDisplayMs:Date.now()-t0}:{})};
    rows.push(row);log('OBS '+JSON.stringify(row));
  }
  const normal=rows.filter(x=>x.mode==='none'),required=rows.filter(x=>x.mode!=='none');
  const metrics={normal:normal.length,singleStep:normal.filter(x=>x.steps===1).length,toolFree:normal.filter(x=>!x.tools.length).length,unnecessary:normal.filter(x=>x.shown).length,required:required.length,asked:required.filter(x=>x.shown).length,
    shown:rows.reduce((n,x)=>n+x.shown,0),attempts:rows.reduce((n,x)=>n+x.requested,0),maxPerTask:Math.max(...rows.map(x=>x.shown))};
  log('METRICS '+JSON.stringify(metrics));
  assert(rows.every(x=>x.status==='done'&&x.text));
  assert.equal(metrics.unnecessary,0);assert.equal(metrics.asked,required.length);assert.equal(metrics.maxPerTask,1);
  assert(required[0].source==='option'&&required[0].text.includes(required[0].answer));
  assert(required[1].source==='input'&&required[1].text.includes('PPK947'));
  assert(required[2].choice==='timeout'&&required[2].afterDisplayMs>=43500&&required[2].text.includes('待定'));
  log('PASS question frequency, selection, text and timeout');
};

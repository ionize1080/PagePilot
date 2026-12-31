// Opt-in with WordCorrections.exe --qwen-live. Only the unsaved synthetic
// fixture is in scope. The private host permits only the expected operations.
'use strict';
const assert=require('node:assert/strict');
module.exports=async function({js,until,send,wait,log}){
  await until(()=>js('desktopQA.tools().some(n=>n.endsWith("__pagepilot_replace_batch"))'),'Word MCP',35000);
  const headers=process.argv.includes('--headers'),compose=process.argv.includes('--compose');
  await send(compose?'在当前空白 Word 文档开头批量写入三个独立段落，按顺序内容分别为 Review、Alpha、Beta。再在最后新建 3 行 2 列的表格，第一行 Item 和 Qty，第二行 A 和 13，第三行 B 和 17。用表格版式工具设置三线表并开启跨页重复首行。回读核对，不另加说明，不保存。':headers?'帮我把当前 Word 第 1 至 2 节共用的常规页眉里，删完文字留下的下面那条横线去掉，保留上边线。不要动其他节、首页、偶数页、页脚和任何其他内容，操作后再检查一下，不保存。':'请核对当前 Word 测试文档，只改正文的四个值。把 A 的值改为 7.0，B 改为 930.20，C 改为 35，D 改为 555.55，严格保留这些小数位。四个值一次批量修改，保留表格和其他所有内容。回读核验，勿保存、勿另存。');
  await until(()=>js('!!desktopQA.current()'),'started',28000);
  await until(()=>js('!desktopQA.current()'),'complete',240000);
  await wait(500);
  const s=await js('(()=>{const t=desktopQA.last;return {steps:t.steps,state:t.status,asks:t.decision?.shown||0,log:t.log.map(i=>[i.tool,i.status,i.error?.slice(0,80)]),actions:t.actions.map(a=>[a.name,a.status,a.reason,a.count]),pending:!!t.pending,recovery:t.recovery.events.map(e=>e.outcome)}})()');
  log(JSON.stringify(s));
  assert.equal(s.state,'done');assert(!s.pending);assert.equal(s.asks,0);
  if(compose){
    assert.deepEqual(s.actions.filter(x=>x[1]==='completed').map(a=>a[0]),['word_live_insert_paragraphs','word_live_add_table','pagepilot_table_layout']);
    assert(s.log.slice(s.log.map(a=>a[0]).lastIndexOf('pagepilot_table_layout')+1).some(a=>a[0]==='pagepilot_objects'||a[0]==='pagepilot_context'||a[0].includes('table')));
    return;
  }
  if(headers){
    assert.deepEqual(s.actions.map(([n,status,,count])=>[n,status,count]),[['pagepilot_remove_header_lines','completed',1]]);
    assert(s.log.slice(s.log.map(a=>a[0]).lastIndexOf('pagepilot_remove_header_lines')+1).some(a=>a[0]==='pagepilot_header_lines'));
    return;
  }
  assert.deepEqual(s.actions.map(a=>a[1]),['error; not applied','completed']);
  assert.equal(s.actions[0][2],'CHANGED');
  assert.equal(s.actions[1][3],4);
  assert(s.log.slice(s.log.map(a=>a[0]).lastIndexOf('pagepilot_replace_batch')+1).some(a=>a[0]==='pagepilot_context'));
};

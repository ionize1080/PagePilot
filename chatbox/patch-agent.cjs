const fs = require('node:fs'), path = require('node:path');
const renderer = 'dist/renderer/js/index.TlLbGKvw.js';
function apply(patch, append) {
  // Localized captions in the visible timeline. Keep exact machine names
  // for the provider, logs, approval dialogue, and hover text.
  const labels={agent_research:'并行研读',agent_memory:'查阅任务记录',agent_tools:'选择工具',agent_plan:'规划任务',agent_tasks:'执行子任务',agent_batch:'批量处理',
    agent_publish:'生成文稿',agent_insert:'插入章节',agent_note:'记录进展',workspace_list:'列出资料',workspace_find:'查找资料',workspace_outline:'查看文件结构',
    workspace_read:'读取资料',workspace_search:'检索原文',workspace_grep:'全文检索',workspace_read_batch:'批量读取',workspace_view:'查看页面或图片',workspace_excel_info:'检查 Excel 版本',
    workspace_excel_read:'读取工作表',workspace_excel_edit:'计算并保存底稿',workspace_analyze:'分析数据',pagepilot_view:'查看 Word 画面',pagepilot_context:'读取 Word 正文',
    pagepilot_read_embedded:'查看内嵌资料',pagepilot_capabilities:'检查 Word 功能',pagepilot_objects:'定位文档对象',pagepilot_object_edit:'修改文档对象',pagepilot_object_create:'创建文档对象'};
  patch(renderer,'function getToolName(eu){return{query_knowledge_base:',
    'function getToolName(eu){if(typeof eu==="string"&&/^(agent_|mcp__pagepilot_(workspace|word)__)/.test(eu)){const label=('+JSON.stringify(labels)+')[eu.split("__").at(-1)];if(typeof label==="string")return label}return{query_knowledge_base:');
  for(const tail of ['ou','uu'])patch(renderer,'lh:1,children:getToolName(eu.toolName)}),'+tail+'?',
    'lh:1,title:eu.toolName,children:getToolName(eu.toolName)}),'+tail+'?');
  for(const field of ['args','result']){
    const body='children:JSON.stringify(eu.'+field+',null,2)';
    patch(renderer,'Code,{block:!0,'+body,'Code,{block:!0,style:{whiteSpace:"pre-wrap",overflowWrap:"anywhere",maxHeight:"min(220px,30vh)",overflow:"auto",scrollbarWidth:"thin"},'+body);
  }
  patch(renderer,'ToolCallPill,{part:eu,onClick:()=>nu(',
    'ToolCallPill,{part:eu,summary:pagepilotToolCaption(eu),onClick:()=>nu(');
  append(renderer, '\nfunction pagepilotToolCaption(p){'+
    'if(!/^(agent_|mcp__pagepilot_(workspace|word)__)/.test(p.toolName))return;'+
    'const r=p.result||{},a=p.args||{},s=r.name||r.sheet||a.sheet||a.title||a.key||a.query||(/^[FGD][0-9]+$/.test(a.file_id)?a.file_id:null);'+
    'if(typeof s==="string")return s.length>14?s.slice(0,12)+"…":s;'+
    'if(r.hits?.length)return r.hits.length+" 命中";if(r.entries?.length)return r.entries.length+" 项";if(r.returned_range)return String(r.returned_range).slice(0,12);'+
    'if(r.width&&r.height)return r.width+" × "+r.height;return undefined;}\n');
  const input='dist/renderer/js/InputBox.DH3jG147.js';
  // A stable row in the React composer. Do not replace the textarea,
  // intercept its shortcuts or superimpose a floating bar over prior text.
  patch(input,'style:{border:"1px solid var(--chatbox-border-primary)"},gap:"xs",children:[o.jsxs(R,{align:"flex-end",gap:4,children:[o.jsx(hn,',
    '"data-pp-composer":"",style:{border:"1px solid var(--chatbox-border-primary)"},gap:"xs",children:[o.jsx("pagepilot-activity",{}),o.jsxs(R,{align:"flex-end",gap:4,children:[o.jsx(hn,');
  patch(input,'jt=async(s=!0)=>{if(!(ke||r||be||je)){',
    'jt=async(s=!0)=>{if(r&&L.trim()&&window.pagepilotFollowup){try{if(window.pagepilotFollowup(L,!!(E.attachments?.length||E.pictureKeys?.length||E.links?.length))){Br(L),w(""),Bt();return}}catch(l){pt(l.message);return}}if(!(ke||r||be||je)){');
  patch(input,'placeholder:m("Type your question here...")||"",bg:"transparent",autosize:!0,minRows:2,',
    'placeholder:r&&window.pagepilotCanFollowup?.()?"输入补充要求，按发送快捷键提交…":m("Type your question here...")||"",bg:"transparent",autosize:!0,minRows:2,');
  // Chatbox normally sends the entire old transcript to a separate model
  // before accepting the new message. Let the budgeted loop do this work.
  // Explicit manual compaction and non-tool chat sessions stay unchanged.
  patch(renderer, 'if(tu.type==="chat"||tu.type===void 0){const Eu=await runCompactionWithUIState(eu);',
    'if((tu.type==="chat"||tu.type===void 0)&&!(uu.newUserMsg?.pagepilotWorkspace&&getModelConfig(nu,settingsStore.getState().getSettings(),nu.provider)?.capabilities?.includes("tool_use"))){const Eu=await runCompactionWithUIState(eu);');
  // Run exactly one native SDK step at a time. response.messages includes
  // provider metadata, reasoning signatures and paired tool errors/results.
  patch(renderer, 'stopWhen:stepCountIs(au.maxSteps||Number.MAX_SAFE_INTEGER),tools:au.tools,abortSignal:au.signal,...nu});for await(const cu of lu.fullStream)',
    'stopWhen:stepCountIs(au.maxSteps||Number.MAX_SAFE_INTEGER),tools:au.tools,abortSignal:au.signal,...nu,...(au.pagepilotStep?{onStepFinish:au.pagepilotStep,maxRetries:0,maxOutputTokens:au.pagepilotOutput,experimental_repairToolCall:pagepilotAgentTools.repair}:{})});for await(const cu of lu.fullStream)');
  // Keep status, headers, cause and Retry-After intact until the harness has
  // classified the error. Non-agent chats use the original Chatbox adapter.
  patch(renderer,'cu.type==="error"&&this.handleError(cu.error),yield cu}',
    'cu.type==="error"&&!au.pagepilotStep&&this.handleError(cu.error),yield cu}');
  patch(renderer,'Only use the workspace_id in this message.','The workspace is scoped to this chat. Use file refs from its listing.');
  patch(renderer, 'const Tu=Du.chatStream(Zu,Vu);let Lu=createInitialState(',
    'const Tu=pagepilotAgent.stream(Du,Zu,Vu,{session:tu.id,answer:uu.id,history:Eu.slice(0,pu),settings:nu,global:ou,currentTools:()=>mcpController.getAvailableTools(),cancel:()=>xu.abort()});let Lu=createInitialState(');
  // Output previews and routing must not depend on a huge default context read.
  patch(renderer, 'Read pagepilot_capabilities and pagepilot_context first.',
    'For Word work first read pagepilot_capabilities and pagepilot_context in small pages. For workspace-only research do not read Word.');
  patch(renderer, 'Never send or read all files automatically.',
    'Only process files relevant to the user request. For explicit whole-collection research work in batches.');
  const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '../docs/tool-inventory.json'), 'utf8'));
  append(renderer, '\nconst pagepilotReadOnly = new Set(' + JSON.stringify(catalog.filter(t => t.readOnly).map(t => t.name)) + ');\n');
  require('./patch-session.cjs').apply(patch,append);
  for (const file of ['agent-context.js','agent-recovery.js','agent-pipeline.js','agent-steering.js','agent-research.js','agent-jobs.js','agent-tools.js','agent-harness.js','agent-interface.js','agent-panel.js'])
    append(renderer, '\n' + fs.readFileSync(path.join(__dirname, file), 'utf8'));
}
module.exports = { apply };

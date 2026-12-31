const fs = require('node:fs'), path = require('node:path');
const renderer = 'dist/renderer/js/index.TlLbGKvw.js';
function apply(patch, append) {
  // Localized captions in the visible timeline. Keep exact machine names
  // for the provider, logs, approval dialogue, and hover text.
  const labels={agent_ask:'确认任务信息',agent_research:'并行研读',agent_memory:'查阅任务记录',agent_tools:'选择工具',agent_plan:'规划任务',agent_tasks:'执行子任务',agent_batch:'批量处理',
    agent_publish:'生成文稿',agent_insert:'插入章节',agent_note:'记录进展',workspace_list:'列出资料',workspace_find:'查找资料',workspace_outline:'查看文件结构',
    workspace_read:'读取资料',workspace_search:'检索原文',workspace_grep:'全文检索',workspace_read_batch:'批量读取',workspace_view:'查看页面或图片',workspace_excel_info:'检查 Excel 版本',
    workspace_excel_read:'读取工作表',workspace_excel_edit:'计算并保存底稿',workspace_analyze:'分析数据',pagepilot_view:'查看 Word 画面',pagepilot_context:'读取 Word 正文',
    pagepilot_read_embedded:'查看内嵌资料',pagepilot_capabilities:'检查 Word 功能',pagepilot_objects:'定位文档对象',pagepilot_object_edit:'修改文档对象',pagepilot_object_create:'创建文档对象',pagepilot_replace_batch:'批量修正正文',pagepilot_selection:'读取选区',pagepilot_header_lines:'检查页眉页脚横线',pagepilot_remove_header_lines:'移除段落边框'};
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
  // Chatbox's offline OpenAI catalog has no entries for these Qwen IDs.
  // Derive support in memory only for the tested models when metadata is
  // missing. Even an explicitly empty capability list must be respected.
  patch(renderer,
    'enrichModelFromRegistry(nu,au)}function getModel(eu,uu,au,tu)',
    'pagepilotCapabilities(enrichModelFromRegistry(nu,au),au)}function getModel(eu,uu,au,tu)');
  // Start with a blank timeline on new profiles. No writes to existing lists.
  patch(renderer,
    'async function initSessionsIfNeeded(){if((await listSessionsMeta()).length>0)return;const uu=await initPresetSessions();await updateSessionList(()=>uu)}',
    'async function initSessionsIfNeeded(){if((await listSessionsMeta()).length>0)return;await updateSessionList(()=>[])}');
  // Mount our own start screen only in the existing configured-chat branch.
  // Keep the original provider onboarding, about page and session routes.
  patch('dist/renderer/js/index.BVHwD0Ys.js',
    'e.jsx(Pe,{className:"h-8"}),e.jsx(b,{fw:"600",size:c?"sm":"md",children:t("What can I help you with today?")})',
    'e.jsx("pagepilot-home",{greeting:t("What can I help you with today?")})');
  patch(renderer,
    'onClick:()=>platform.openLink("https://chatboxai.app/"),style:{cursor:"pointer"},children:[jsxRuntimeExports.jsx(Image$1,{src:iconPNG,w:20,h:20}),jsxRuntimeExports.jsx(Text,{span:!0,c:"chatbox-secondary",size:"xl",lh:1.2,fw:"700",children:"Chatbox"})',
    'className:"pp-brand",children:[jsxRuntimeExports.jsx("pagepilot-mark",{}),jsxRuntimeExports.jsx(Text,{span:!0,fw:"650",title:"PagePilot · Chatbox 1.20.3",children:"PagePilot"})');
  patch(renderer,'jsxRuntimeExports.jsx(Box,{ref:Da,id:eu.id,className:cn$1("group/message","msg-block","px-2 py-1.5",',
    'jsxRuntimeExports.jsx(Box,{ref:Da,id:eu.id,component:au.role==="system"?"details":"div",className:cn$1("group/message","msg-block","px-2 py-1.5",');
  patch(renderer,'children:jsxRuntimeExports.jsxs(Grid,{container:!0,wrap:"nowrap",spacing:1.5,children:[(Ru??!0)',
    'children:((grid,props)=>au.role==="system"?[jsxRuntimeExports.jsx("summary",{children:"系统提示词"},"heading"),jsxRuntimeExports.jsxs(grid,props,"body")]:jsxRuntimeExports.jsxs(grid,props))(Grid,{container:!0,wrap:"nowrap",spacing:1.5,children:[(Ru??!0)');
  // A stable row in the React composer. Do not replace the textarea,
  // intercept its shortcuts or superimpose a floating bar over prior text.
  patch(input,'style:{border:"1px solid var(--chatbox-border-primary)"},gap:"xs",children:[o.jsxs(R,{align:"flex-end",gap:4,children:[o.jsx(hn,',
    '"data-pp-composer":"",style:{border:"1px solid var(--chatbox-border-primary)"},gap:"xs",children:[o.jsx("pagepilot-activity",{}),o.jsxs(R,{align:"flex-end",gap:4,children:[o.jsx(hn,');
  patch(input,'jt=async(s=!0)=>{if(!(ke||r||be||je)){',
    'jt=async(s=!0)=>{if(r&&L.trim()&&window.pagepilotFollowup){try{if(window.pagepilotFollowup(L,!!(E.attachments?.length||E.pictureKeys?.length||E.links?.length))){Br(L),w(""),Bt();return}}catch(l){pt(l.message);return}}if(!(ke||r||be||je)){');
  patch(input,'placeholder:m("Type your question here...")||"",bg:"transparent",autosize:!0,minRows:2,',
    'placeholder:r&&window.pagepilotCanFollowup?.()?"随时提问，或告诉我怎么调整…":m("Type your question here...").includes("在这里")?"给 PagePilot 发送消息…":m("Type your question here...")||"",bg:"transparent",autosize:!0,minRows:2,');
  // Leave Stop available in the activity row. A non-empty draft also
  // has a mouse/touch Send action while a task is active.
  patch(input,'onClick:r?f:()=>jt(),className:Ee("shrink-0 mb-1"',
    'onClick:r&&!(L.trim()&&window.pagepilotCanFollowup?.())?f:()=>jt(),"aria-label":r&&!(L.trim()&&window.pagepilotCanFollowup?.())?"停止生成":"发送",className:Ee("shrink-0 mb-1"');
  patch(input,'children:r?o.jsx(oe,{icon:xn,size:16}):o.jsx(oe,{icon:Vt,size:16})',
    'children:r&&!(L.trim()&&window.pagepilotCanFollowup?.())?o.jsx(oe,{icon:xn,size:16}):o.jsx(oe,{icon:Vt,size:16})');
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
  const {core,desktop,source}=require('./agent-source.cjs');
  // patch-session already appends the persistence adapter.
  for(const name of [...core,...desktop.filter(n=>n!=='session'),'interface','panel','shell'])
    append(renderer, '\n'+source(name));
}
module.exports = { apply };

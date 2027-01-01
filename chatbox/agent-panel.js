// This panel shares the existing Popover so the composer and its draft stay
// mounted across runs, docking changes and chat switches.
window.pagepilotTaskPanel = host => {
  const $ = id => host.$(id);
  const api = window.pagepilotFiles;
  const session = () => window.pagepilotWorkspaceSession();
  const nav = host.shadowRoot.querySelector('nav');
  const panel = $('panel');
  const bar = document.createElement('div');
  bar.id = 'agent';
  bar.innerHTML = '<div class="switch"><button id="agent-files" aria-pressed="true">资料库</button>' +
    '<button id="agent-toggle" aria-pressed="false" aria-controls="agent-page">长任务<span id="agent-status"></span></button></div>' +
    '<div id="agent-page" hidden><div class="overview"><div class="task-head"><b id="agent-stage"></b><span id="agent-time"></span></div>' +
    '<details id="agent-plan"><summary id="agent-goal"></summary><div id="agent-full"></div></details>' +
    '<details id="agent-changes" hidden><summary></summary><div></div></details><div id="agent-detail" role="status"></div><div class="meter"><span id="agent-basis">上下文估计</span><span id="agent-ratio"></span></div>' +
    '<div class="track"><span id="agent-load"></span><span id="agent-reserve"></span></div>' +
    '<div class="meter"><span id="agent-compact"></span><span id="agent-output"></span></div>' +
    '<details id="agent-usage" hidden><summary><span id="agent-usage-caption"></span><span id="agent-trend" aria-hidden="true"></span></summary>'+
    '<div id="agent-usage-body"></div></details></div>' +
    '<div id="agent-tabs" role="group" aria-label="任务详情"></div><div id="agent-list"></div>' +
    '<button id="agent-more" hidden>显示更多</button><div id="agent-warning"></div></div>' +
    '<div id="agent-controls" hidden><label for="agent-count">并发研读 <select id="agent-count"></select></label>' +
    '<button id="agent-clear">清除</button><button id="agent-pause">暂停</button><button id="agent-resume">继续任务</button></div>' +
    '<div id="agent-help" hidden>模型按需分派子任务，简单问题可直接回答。并发数是上限，设为关闭可禁用子任务。按调用计费，下次发送生效。</div>';
  const style = document.createElement('style');
  style.textContent = [
    '#agent{--mint:#3666cb;--tint:#4176e60f;font-size:12px;margin:0 14px 11px;min-height:0}',
    ':host([dark]) #agent{--mint:#91b7ff;--tint:#4176e614}#agent [hidden],#panel.agent-view :is(nav,#prefs,#body,#organize,footer){display:none!important}',
    '#agent .switch{display:flex;padding:3px;border-radius:11px;background:var(--hover);border:1px solid var(--line)}',
    '#agent .switch button{flex:1;font-size:12px;padding:3px;min-height:27px;color:var(--muted)}',
    '#agent .switch [aria-pressed=true]{color:inherit;background:var(--field);box-shadow:0 1px 4px #0001;font-weight:600;border-radius:8px}',
    '#agent-status:not(:empty){color:var(--mint);font-size:10px;background:var(--tint);padding:2px 4px;border-radius:5px}',
    '#panel.agent-view #agent{display:flex;flex-direction:column}#panel.agent-view{width:min(422px,calc(100vw - 20px));max-height:min(610px,calc(100vh - 72px))}',
    '#agent-page{margin-top:10px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;min-height:64px;max-height:390px;padding:0 2px 2px}',
    '.overview{background:var(--tint);padding:12px 13px;border:1px solid var(--line);border-radius:13px}',
    '.task-head,.meter,#agent-controls{display:flex;align-items:center;gap:6px;justify-content:space-between;font-variant-numeric:tabular-nums}',
    '#agent-stage{font-size:13px;font-weight:600;color:var(--mint)}#agent-time,.meter,#agent-help{font-size:10px;color:var(--muted)}',
    '#agent-goal{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:8px}#agent details>summary{cursor:pointer;line-height:1.65}',
    '#agent details>summary:focus-visible,#agent select:focus-visible{outline:2px solid var(--blue);outline-offset:-2px}',
    '#agent details>div,#agent-warning{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.65;color:var(--muted);padding:5px 0}',
    '#agent-detail{font-size:11px;margin:8px 0 12px;font-variant-numeric:tabular-nums}',
    '#agent-changes{border-left:2px solid var(--mint);margin-top:6px;padding-left:7px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:74px;overflow:auto;font-size:11px}',
    '#agent-usage{margin-top:7px;font-variant-numeric:tabular-nums;font-size:11px}#agent-usage summary{overflow:hidden}#agent-trend{display:inline-flex;float:right;height:17px;align-items:end;gap:1px;max-width:46%;overflow:hidden}',
    '#agent-trend i{width:4px;border-radius:1px;background:var(--mint)}#agent-trend i.cut{background:#c58135}#agent-trend i.estimated{opacity:.4}',
    '#agent-usage-body{font-size:11px;max-height:182px;overflow:auto;scrollbar-width:thin}#agent-usage-body table{margin-top:6px;width:100%;text-align:right;font-size:10px;border-collapse:collapse}#agent-usage-body th{background:var(--surface);position:sticky;top:0}#agent-usage-body :is(th,td){padding:3px 2px;border-bottom:1px solid var(--line)}',
    '.track{height:5px;overflow:hidden;background:var(--line);border-radius:4px;margin:6px 0;display:flex;justify-content:space-between}',
    '#agent-load{background:var(--mint)}#agent-reserve{background:#8096b155}#agent-tabs{display:flex;position:sticky;top:0;background:var(--surface);gap:3px;padding:9px 0 5px;z-index:1}',
    '#agent-tabs button{flex:1;padding:2px;min-height:28px;color:var(--muted);white-space:nowrap;font-size:11px}#agent-tabs button[aria-pressed=true]{background:var(--tint);color:var(--mint);font-weight:600}',
    '#agent-list details{padding:7px 3px;border-bottom:1px solid var(--line)}#agent-list summary{display:flex;align-items:baseline;gap:6px}',
    '#agent-list summary:before{content:"›";color:var(--muted);font-size:14px}#agent-list details[open] summary:before{transform:rotate(90deg)}',
    '#agent-list summary span{min-width:0;flex:1;text-overflow:ellipsis;white-space:nowrap;overflow:hidden}#agent-list small{font-size:10px;color:var(--muted)}',
    '#agent-list small.ok{color:var(--mint)}#agent-list small.warn,#agent-warning{color:#ba6921}#agent-warning:empty{display:none}',
    '#agent-list p{padding:12px;text-align:center}#agent-controls{margin-top:9px;border-top:1px solid var(--line);padding-top:9px}',
    '#agent-controls label{margin:0;gap:6px;margin-right:auto;font-size:11px}#agent-count{border:1px solid var(--line);background:var(--field);color:inherit;border-radius:7px;padding:4px}',
    '#agent-clear{color:var(--muted)}#agent-controls button{min-height:28px;padding:5px 9px;font-size:11px}',
    '#agent-pause,#agent-resume{background:#147961;color:white}#agent-pause:hover,#agent-resume:hover{background:#10614e}#agent-help{line-height:1.45;margin-top:8px}',
    '#agent-run{height:30px;white-space:nowrap;min-height:0;padding:3px 6px;font-size:12px;gap:4px;border-radius:9px;color:var(--muted);position:relative}',
    '#trigger{border-color:transparent;position:relative}#trigger:hover,#agent-run:hover{background:var(--low)}',
    '#badge{position:absolute;top:-5px;right:0;min-width:15px;line-height:15px;padding:0 3px;border-radius:8px;font-size:10px;background:var(--blue);color:var(--surface);box-shadow:0 0 0 1px var(--surface);pointer-events:none}',
    '@container pp-composer (max-width:410px){#trigger,#agent-run{font-size:0;gap:0;width:32px;padding:0}#badge{right:-2px;top:-6px}}',
    '#agent-run.live{color:var(--blue);background:var(--hover)}#agent-run.live:after{content:"";position:absolute;right:2px;top:2px;width:6px;height:6px;border-radius:50%;background:#1ca47e}',
    '@media(max-height:520px){#agent-help,#panel.agent-view header .subtitle{display:none}#panel.agent-view header{padding-top:5px;padding-bottom:4px}#agent-controls{margin-top:3px;padding-top:3px}}',
    '@media(max-width:380px){#agent{margin-inline:9px}#agent-list summary{font-size:11px}.overview{padding:10px}}'
  ].join('\n');
  host.shadowRoot.append(style);
  panel.querySelector('header').after(bar);
  const button = document.createElement('button');
  button.id = 'agent-run'; button.type = 'button';
  button.title = '长任务进度'; button.setAttribute('aria-label', button.title);
  button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5h11M9 12h6M9 19h5M3 5l1 1 2-2M3 12l1 1 2-2M3 19h2"/><circle cx="19" cy="16" r="4"/><path d="M19 14v2l1 1"/></svg>';
  button.append('任务');
  $('trigger').after(button);
  function mountTools(){
    const slot=host.parentElement;
    if(slot?.id==='pagepilot-toolbar-slot'&&!slot.querySelector('[aria-label="更多工具"]')){
      const more=document.createElement('button');
      more.type='button';more.title='更多工具';more.setAttribute('aria-label',more.title);
      more.textContent='•••';more.setAttribute('aria-expanded','false');
      const expand=open=>{slot.toggleAttribute('expanded',open);more.setAttribute('aria-expanded',String(open));};
      more.onclick=()=>expand(!slot.hasAttribute('expanded'));
      more.onkeydown=e=>{if(e.key==='Escape')expand(false);};
      slot.append(more);
    }
  }
  let serial = 0, task, page = '资料', limit = 24, traceKind = 'all';
  const sections = ['资料','底稿','成果','过程'];
  const labels = { agent_ask:'确认任务信息',agent_research:'并行研读', agent_insert:'插入章节', agent_note:'保存笔记', agent_plan:'规划任务', agent_memory:'回查记录',
    agent_tasks:'执行子任务',agent_batch:'批量处理',agent_publish:'组装文稿',agent_tools:'选择工具', workspace_read:'读取片段', workspace_list:'列出资料',workspace_find:'查找文件',
    workspace_excel_info:'检查 Excel', workspace_excel_read:'读取工作表', workspace_excel_edit:'计算底稿',
    workspace_view:'查看图片或页面',pagepilot_view:'查看 Word 画面',workspace_read_batch:'分批读取',workspace_outline:'查看资料结构',workspace_search:'查找原文',workspace_grep:'全文检索',
    pagepilot_capabilities:'检查 Word 能力',pagepilot_context:'核对正文',pagepilot_objects:'检查文档对象',pagepilot_object_edit:'修改文档对象',pagepilot_object_create:'创建文档对象',pagepilot_replace_batch:'批量修正正文',pagepilot_table_layout:'设置表格版式',pagepilot_text_layout:'设置中文版式',pagepilot_export_pdf:'导出 PDF',pagepilot_selection:'读取选区',pagepilot_header_lines:'检查页眉页脚横线',pagepilot_remove_header_lines:'移除段落边框',compaction:'上下文压缩','micro-prune':'预裁剪旧读取' };
  const status = { read:'已研读', partial:'待续读', blocked:'需处理', unread:'未研读', sampled:'已读区域' };
  const surface=window.pagepilotInterface(host,labels);
  const traceChips=$('pp-trace-chips');
  for(const [id,text] of [['all','全部'],['error','异常'],['write','写入'],['subagent','子任务']]){
    const chip=document.createElement('button');chip.type='button';chip.textContent=text;
    chip.setAttribute('aria-pressed',String(traceKind===id));
    chip.onclick=()=>{traceKind=id;limit=24;list();};
    traceChips.append(chip);
  }
  function resetFilter(){
    $('pp-query').value='';
    $('pp-issues').setAttribute('aria-pressed','false');
    traceKind='all';
    limit=24;
  }
  $('pp-query').oninput=()=>{limit=24;list();};
  $('pp-issues').onclick=()=>{
    $('pp-issues').setAttribute('aria-pressed',String($('pp-issues').getAttribute('aria-pressed')!=='true'));
    limit=24;list();
  };
  for (const name of sections) {
    const b=document.createElement('button'); b.onclick=()=>{page=name;resetFilter();list();};
    $('agent-tabs').append(b);
  }
  for (let n=0; n<=6; n++) $('agent-count').add(new Option(n?n+' 个':'关闭',n));
  function fmtMs(ms){return !Number.isFinite(ms)||ms<=0?'':ms<1000?ms+'ms':(ms/1000).toFixed(1)+'s';}
  function list() {
    if ($('agent-page').hidden) return;
    const active = pagepilotAgent.active.get(session());
    const {sources=[],cells=[],notes=[],log=[],actions=[],jobs=[],outputs=[],trace=[]} = task || {};
    const papers=actions.filter(a=>a.status==='saved'&&a.file_id?.startsWith('results:'));
    const processCount=trace.length||log.length;
    const counts = [sources.length,cells.length+papers.length,notes.length+jobs.length+outputs.length,processCount];
    const query=$('pp-query').value.trim().toLowerCase(),issues=$('pp-issues').getAttribute('aria-pressed')==='true';
    const filter=issues||query.length>0||(page==='过程'&&traceKind!=='all');
    let matches=0, rendered=0;
    [...$('agent-tabs').children].forEach((b,i) => {
      b.textContent = sections[i] + (counts[i] ? ' '+counts[i] : '');
      b.setAttribute('aria-pressed', String(page === sections[i]));
    });
    traceChips.hidden=!(page==='过程'&&trace.length>0);
    if(!traceChips.hidden){
      const kinds=['all','error','write','subagent'];
      [...traceChips.children].forEach((c,i)=>c.setAttribute('aria-pressed',String(traceKind===kinds[i])));
    }
    const box = $('agent-list');
    const open = new Set([...box.querySelectorAll('details[open]')].map(d=>d.dataset.item));
    const focus = host.shadowRoot.activeElement?.closest('details')?.dataset.item;
    box.replaceChildren();
    function row(id, title, subtitle, detail, tone='', container=box, badges=[]) {
      if(issues&&tone!=='warn'||query&&![title,subtitle,detail].some(s=>String(s).toLowerCase().includes(query)))return;
      if(++matches>limit)return;
      rendered++;
      const d = document.createElement('details'), head=document.createElement('summary');
      const name=document.createElement('span'), state=document.createElement('small'), body=document.createElement('div');
      d.dataset.item=id; d.open=open.has(id);
      name.title=name.textContent=title; state.textContent=subtitle; state.className=tone;
      head.append(name);
      for(const b of badges){
        if(!b?.text)continue;
        const pill=document.createElement('em');pill.className='pp-pill'+(b.cls?' '+b.cls:'');pill.textContent=b.text;
        head.append(pill);
      }
      head.append(state);
      body.textContent=detail; d.append(head,body); container.append(d);
      if (focus === id) head.focus({preventScroll:true});
    }
    const count=counts[sections.indexOf(page)];
    $('pp-filters').hidden=!filter&&count<6;
    if (!count) {
      const p=document.createElement('p');
      p.textContent=({资料:'列出工作区文件后，可在这里逐份查看研读范围和出处。',底稿:'回读 Excel 后，这里将列出工作表、范围和结果。',成果:'这里显示子任务进度、生成文稿和草稿。',过程:'工具执行后，这里将以执行树展示每步调用、耗时与引擎状态。'})[page];box.append(p);
    }
    if (page==='资料') {
      const priority = f => active?.reading?.has(f.ref) ? -1 : ({blocked:0,partial:1,read:2,sampled:2,unread:3})[f.status];
      const related=new Map();
      for(const j of jobs)for(const k of j.inputs||[]){
        if(!related.has(k))related.set(k,[]);
        related.get(k).push(j);
      }
      for (const f of [...sources].sort((a,b)=>priority(a)-priority(b))) {
        const busy=active?.reading?.has(f.ref);
        const details=f.evidence.map(e=>e.location+(e.mode==='vision'?' · 视觉':'')+'\n'+e.note);
        const linked=related.get(f.ref);
        const blocked=linked?.find(j=>j.status==='blocked');
        const finished=linked?.length&&linked.every(j=>j.status==='done');
        if(linked?.length)details.push('关联子任务 · '+linked.map(j=>j.key).join('、'));
        if(f.sampled)details.push([f.sampled.from,f.sampled.to].filter(Boolean).join(' 至 ')+'\n'+f.sampled.excerpt);
        if(f.archivePage)details.push('已查看压缩包目录。最近一页列出 '+f.archivePage.listed+' 项，成员的读取进度单独记录。');
        for(const view of task?.views||[])if(view.name===f.name)details.push('视觉查看 · 第 '+view.page+' 页'+(view.asset?' · 内嵌图 '+view.asset:'')+(view.region?' · 区域 '+view.region.join(', '):''));
        if (f.status==='sampled') details.push(...cells.filter(c=>c.file_id===f.id).map(c=>c.sheet+'!'+c.range));
        if (f.next && ['partial','blocked'].includes(f.status)) details.push('续读位置 · 第 '+f.next.start+' 单元，偏移 '+f.next.offset);
        if (f.error) details.push(f.error);
        if(blocked)details.push(blocked.error);
        row(f.ref, f.ref+'  '+f.name, busy?'研读中':blocked?'需处理':finished?'已处理':f.fullText?'已读全文':f.used&&f.status==='unread'?'子任务输入':status[f.status], details.join('\n\n')||'仅列出文件信息，未进行并行研读。',
          blocked||f.status==='blocked'?'warn':busy||f.status==='read'||f.fullText||finished?'ok':'');
      }
    } else if (page==='底稿') {
      for(const a of [...papers].reverse())row('paper:'+a.file_id,(a.paper_ref?a.paper_ref+'  ':'')+a.name,'AI 底稿','已保存到资料库的分析底稿文件夹。请核对下方回读的工作表和单元格。','ok');
      for (const [i,c] of cells.entries()) {
          const paper=c.name || actions.find(a=>a.file_id===c.file_id)?.name || sources.find(f=>f.id===c.file_id)?.name || '工作簿';
          const status=c.errors?c.errors+' 个错误':c.literals?'含等号文本':'已回读';
          row('cell'+i, c.sheet+'!'+c.range, status, paper+(c.revision?' · '+c.revision:'')+'\n'+c.preview,c.errors||c.literals?'warn':'ok');
      }
    } else if (page==='成果') {
      for(const d of outputs)row(d.ref||d.file_id,(d.ref?d.ref+'  ':'')+d.name,'AI 生成','资料库 → 生成文稿'+(d.characters!=null?' · '+d.characters+' 字符':''),'ok');
      for (const n of notes) row('note'+n.key,n.key,n.inserted?'已写入':n.text.length+' 字符',n.text,n.inserted?'ok':'');
      const priority=j=>open.has('job:'+j.key)||focus==='job:'+j.key?-1:active?.reading?.has('job:'+j.key)?0:({blocked:1,partial:2,done:3,queued:4})[j.status];
      const ordered=[...jobs].sort((a,b)=>priority(a)-priority(b));
      for(const j of ordered){
        const label=active?.reading?.has('job:'+j.key)?'处理中':({done:'已完成',queued:'等待中',partial:'待继续',blocked:'需处理'})[j.status];
        row('job:'+j.key,j.key,label,[j.goal,j.inputs.join(' · '),'已保存 '+j.count+' 段',j.location,j.preview,j.error].filter(Boolean).join('\n\n'),j.status==='blocked'?'warn':j.status==='done'?'ok':'');
      }
    } else if (trace.length) {
      // DSH-style hierarchical Execution Trace Tree grouped by step (newest step first)
      const byStep=new Map();
      for(const ev of [...trace].reverse()){
        if(traceKind==='error'&&ev.status!=='error')continue;
        if(traceKind==='write'&&ev.kind!=='write')continue;
        if(traceKind==='subagent'&&ev.kind!=='subagent')continue;
        const stepNo=ev.step||1;
        if(!byStep.has(stepNo))byStep.set(stepNo,[]);
        byStep.get(stepNo).push(ev);
      }
      const engineBadge={rust:{text:'⚡ Rust',cls:'rust'},subagent:{text:'子任务',cls:'subagent'},excel:{text:'Excel',cls:''},word:{text:'Word',cls:'write'},vision:{text:'视觉',cls:''},cache:{text:'缓存',cls:''}};
      for(const [stepNo,events] of byStep){
        if(matches>=limit&&!query&&!issues){matches+=events.length;continue;}
        const header=document.createElement('div');header.className='pp-trace-step';
        header.textContent='第 '+stepNo+' 步 · '+events.length+' 次操作';
        const branch=document.createElement('div');branch.className='pp-trace-group';
        const before=rendered;
        for(const ev of events){
          const title=(labels[ev.tool]||ev.tool)+(ev.target?' · '+ev.target:'');
          const badges=[];
          if(ev.engine&&engineBadge[ev.engine])badges.push(engineBadge[ev.engine]);
          else if(ev.kind==='write')badges.push({text:'写入',cls:'write'});
          if(ev.durationMs)badges.push({text:fmtMs(ev.durationMs),cls:''});
          const tone=ev.status==='error'?'warn':ev.status==='running'||ev.status==='done'?'ok':'';
          const stateText=ev.status==='running'?'执行中…':ev.status==='error'?(ev.errorType||'异常'):'✓';
          const body=[
            '工具：'+ev.tool+(ev.durationMs?' · 耗时 '+fmtMs(ev.durationMs):''),
            ev.resultPreview?'结果：'+ev.resultPreview:'',
            ev.argsPreview?'参数：'+ev.argsPreview:''
          ].filter(Boolean).join('\n');
          row('trace:'+ev.id,title,stateText,body,tone,branch,badges);
        }
        if(rendered>before)box.append(header,branch);
      }
    } else {
      const groups=[];
      for(const r of log){
        const last=groups.at(-1);
        if(last&&last[0].tool===r.tool&&!!last[0].error===!!r.error)last.push(r);
        else groups.push([r]);
      }
      for(const [i,group] of groups.reverse().entries()){
        const r=group[0],name=labels[r.tool]||r.tool;
        const body=group.map(x=>x.error||[x.status,x.name,x.sheet,x.range,x.path,x.next&&JSON.stringify(x.next)].filter(Boolean).join(' · ')||'详见对话中的工具记录。');
        row('log'+(groups.length-i)+r.tool,name+(group.length>1?' × '+group.length:''),r.error?'有错误':'已返回',r.tool+'\n'+body.join('\n'),r.error?'warn':'');
      }
    }
    if(count&&filter&&!rendered){
      const empty=document.createElement('p');empty.textContent=issues&&!query?'当前列表没有待处理项。':'没有找到匹配的记录。';box.append(empty);
    }
    $('agent-more').hidden=matches<=limit;
    $('agent-more').textContent='再显示 '+Math.min(24,Math.max(0,matches-limit))+' 项';
  }
  let lastSample, lastWorkerCount;
  function usage(s,live){
    const meter=s?.meter,history=meter?.history||[],last=history.at(-1);
    const fmt=n=>Number.isFinite(n)?n.toLocaleString():'—';
    const actual=last?.input!=null;
    const used=actual?last.input+(last.output||0):s?.estimated;
    const capacity=actual?last.window:s?.window,ratio=capacity?Math.min(1,used/capacity):0;
    $('agent-basis').textContent=actual?(last.output==null?'主模型实测输入':'主模型最近实测'):'上下文估计';
    $('agent-ratio').textContent=capacity?fmt(used)+' / '+fmt(capacity)+' · '+Math.round(100*ratio)+'%':'等待模型';
    $('agent-load').style.width=ratio*100+'%';
    $('agent-reserve').style.width=(!actual&&s?.reserve&&capacity?s.reserve/capacity*100:0)+'%';
    $('agent-output').textContent=actual?'输入 '+fmt(last.input)+' · 输出 '+fmt(last.output):s?.reserve?'预留输出 '+fmt(s.reserve):'';
    $('agent-usage').hidden=!last;
    if(!last)return;
    const count=meter.worker?.calls||0;
    const counts=[count,meter.dialogue?.calls,meter.sharedReads].join('/');
    if(last===lastSample&&counts===lastWorkerCount)return;
    lastSample=last;lastWorkerCount=counts;
    $('agent-usage-caption').textContent='窗口变化 · 峰值 '+fmt(meter.main.peakTotal);
    const trend=$('agent-trend'),body=$('agent-usage-body');
    trend.replaceChildren();
    let prev;
    for(const h of history.slice(-25)){
      const point=document.createElement('i'),value=h.input==null?h.estimate:h.input+(h.output||0);
      point.style.height=Math.max(2,Math.round(17*Math.min(1,value/h.window)))+'px';
      point.className=h.input==null?'estimated':h.compactions>(prev?.compactions||0)?'cut':'';
      point.title='第 '+h.step+' 步 · '+(h.input==null?'估计 ':'实测 ')+fmt(value)+' / '+fmt(h.window);
      trend.append(point);prev=h;
    }
    const lines=['单位为 token。窗口为本轮规划上限，含预留输出 '+fmt(s.reserve)+'。浅色为估计，橙色表示发生压缩。'];
    lines.push('主模型 '+meter.main.calls+' 次 · 实测 '+(meter.main.reported||0)+' 次 · 压力预警 '+(meter.highWater||0)+' 次');
    if(count)lines.push('子任务 '+count+' 次 · 单次峰值 '+fmt(meter.worker.peakTotal)+' · 独立窗口');
    if(meter.dialogue?.calls)lines.push('同模型追问 '+meter.dialogue.calls+' 次 · 独立窗口');
    if(meter.sharedReads)lines.push('合并重复读取 '+meter.sharedReads+' 次');
    if(meter.summary?.calls)lines.push('摘要模型 '+meter.summary.calls+' 次 · 独立窗口');
    if(s.engines?.rust)lines.push('⚡ Rust 原生加速执行 '+s.engines.rust+' 次');
    if(meter.breakdown)lines.push('构成分解 · 系统 '+fmt(meter.breakdown.system)+' · 工具 '+fmt(meter.breakdown.tools)+' · 历史 '+fmt(meter.breakdown.history));
    for(const [label,m] of [['主模型',meter.main],['子任务',meter.worker],['摘要',meter.summary],['追问',meter.dialogue]]){
      if(!m?.cacheInputs)continue;
      lines.push(label+'缓存读取 '+fmt(m.cacheReads)+' / '+fmt(m.cacheInputs)+' · '+
        (100*m.cacheReads/m.cacheInputs).toFixed(1)+'%（'+m.cacheReports+' 次回报）');
    }
    if(!meter.main.cacheInputs)lines.push('主模型未报告缓存读取量。');
    if(meter.warmAttempts)lines.push('复用原请求前缀完成摘要 '+(meter.warmSummaries||0)+' / '+meter.warmAttempts+' 次');
    if(s.results)lines.push('工具结果已保存 '+Object.keys(s.results).length+' 份，可按编号回查。');
    if(s.spillFailures)lines.push('工具结果写入缓存失败 '+s.spillFailures+' 次，已退回本轮临时存储。');
    if(meter.plannedWindow!==s.window)lines.push('初始规划 '+fmt(meter.plannedWindow)+' · 当前 '+fmt(s.window));
    lines.push('以下为最近 '+history.length+' 步，按新到旧排列。未返回用量时显示 —。');
    body.textContent=lines.join('\n');
    const table=document.createElement('table');
    const head=table.createTHead().insertRow();
    for(const text of ['步','估计输入','实测输入','输出','窗口','压缩']){
      const cell=document.createElement('th');cell.textContent=text;head.append(cell);
    }
    const rows=table.createTBody();
    for(let i=history.length-1;i>=0;i--){
      const h=history[i],tr=rows.insertRow();
      for(const n of [h.step,h.estimate,h.input,h.output,h.window,h.compactions])tr.insertCell().textContent=fmt(n);
      tr.title='压缩前估计 '+fmt(h.projectedBefore)+' · 缓存命中 '+fmt(h.cached)+' · 累计裁剪 '+h.pruned;
    }
    body.append(table);
  }
  function render(s) {
    if(task?.session!==s?.session||task?.answer!==s?.answer)resetFilter();
    task=s;
    const run=pagepilotAgent.active.get(session()), live=run?.state?.status==='running';
    const workers=run?.reading?.size||0;
    const state=!s?'尚未开始':live?(workers?'并发研读 · '+workers+' 个':labels[run.current]||'执行中'):s.status==='done'?'本轮结束':'已暂停';
    button.classList.toggle('live',!!live);
    button.title='长任务 · '+state;
    $('agent-status').textContent=!s?'':live?'进行中':s.status==='done'?s.steps+' 步':'可继续';
    $('agent-stage').textContent=state;
    surface.render(s,run,state);
    $('agent-time').textContent=s?.updated?(s.short?'本次对话 · ':'本地记录 · ')+new Date(s.updated).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}):'';
    const changes=s?.updates||[],messages=s?.dialogue||[],history=$('agent-changes');
    const choice=s?.decision;
    history.hidden=!messages.length&&!changes.length&&!choice;
    if(!history.hidden){
      history.querySelector('summary').textContent=messages.length||choice?'对话 · '+(messages.length+Number(!!choice)):'目标调整 · '+changes.length;
      const body=history.querySelector('div');
      const text=messages.length?messages.slice().reverse().map(m=>m.text+'\n'+(m.answer||(live?'正在回复…':'待继续'))).join('\n\n'):
        changes.map(u=>(u.delivered?'已交给模型':'等待接收')+' · '+u.text).join('\n');
      const choiceText=choice?choice.question+'\n'+(choice.answer||({waiting:'等待选择',timeout:'已超时，继续处理',skipped:'由模型判断',superseded:'已收到新的消息',interrupted:'已中断'})[choice.status]):'';
      const historyText=[choiceText,text].filter(Boolean).join('\n\n');
      if(body.textContent!==historyText)body.textContent=historyText;
    }
    $('agent-goal').textContent=((s?.planItems?.length?s.goal:s?.plan)||s?.goal||(s?.short?'本次简短回答':'从对话输入框发送研究任务')).split('\n')[0];
    $('agent-full').textContent=[s?.plan,s?.goal].filter(Boolean).join('\n\n')||(s?.short?'仅在当前窗口临时显示用量。简短问答不会覆盖已有长任务。':'例如，请分批研读工作区资料，用 Excel 底稿核验关键数字，并分章撰写带出处的报告。');
    const handoffs=(s?.handoffs?.steps||0)+(s?.handoffs?.readers||0);
    $('agent-detail').textContent=s?['已执行 '+s.steps+' 步',!s.jobs?.length&&s.segments?'研读 '+s.segments+' 段':'',
      s.images?'视觉查看 '+s.images+' 次':'',s.peak?'并发峰值 '+s.peak:'',handoffs?'自动接续 '+handoffs+' 次':''].filter(Boolean).join('  ·  '):'模型可直接回答或分派子任务。执行中可随时提问或调整目标，Word 写入沿用原审批设置。';
    usage(s,live);
    $('agent-compact').textContent='已压缩 '+(s?.compactions||0)+' 次'+(s?.pruned?' · 裁剪 '+s.pruned+' 组':'')+(s?.recoveries?' · 缩窗 '+s.recoveries+' 次':'')+(s?.rechecks?' · 复核重试 '+s.rechecks+' 次':'');
    const recovery=s?.recovery,event=recovery?.events?.at(-1);
    if(recovery?.retries)$('agent-compact').textContent+=' · 重试 '+recovery.retries+' 次，恢复 '+recovery.recovered+' 项';
    if(s?.packed?.calls)$('agent-compact').textContent+=' · 合并 '+s.packed.calls+' 次，逐项核验 '+s.packed.verified+' 份';
    const retrying=live&&event?.outcome==='retry'?'正在重试'+(event.type==='busy'?'被占用的文件':event.type==='throttle'?'受限的请求':'中断的操作')+'…':'';
    const blocked=s?.jobs?.filter(j=>j.status==='blocked')||[];
    $('agent-warning').textContent=s?.pauseReason||(s?.pending?'写入结果尚未确认，不能自动重放。':'')||retrying||
      (blocked.length?blocked.length+' 个子任务需复核。'+(blocked[0].error||'').slice(0,100):'');
    $('agent-resume').hidden=$('agent-clear').hidden=!s||live||!!s.short;
    $('agent-resume').textContent=s?.status==='paused'?'核对并继续':'继续任务';
    $('agent-pause').hidden=!live;
    list();
  }
  async function refresh() {
    const token=++serial, key=session();
    try {
      const [count, saved]=await Promise.all([api.workers(), key==='new'?null:api.task(key)]);
      if (token!==serial||key!==session()) return;
      $('agent-count').value=count;
      const current=pagepilotAgent.active.get(key)?.state;
      render(current?.status==='running'?current:saved||pagepilotAgent.transient?.get(key));
    } catch (e) { if(token===serial)host.status(e.message,true); }
  }
  function toggle(open) {
    panel.classList.toggle('agent-view',open);
    host.status('');
    $('agent-page').hidden=$('agent-controls').hidden=$('agent-help').hidden=!open;
    $('agent-toggle').setAttribute('aria-pressed',String(open)); $('agent-files').setAttribute('aria-pressed',String(!open));
    $('body').hidden=open; nav.style.display=open?'none':'';
    $('prefs').hidden=$('organize').hidden=true;
    $('title').textContent=open?'长任务':'参考工作区';
    panel.querySelector('.subtitle').textContent=open?'进度、证据与工作底稿':'文件留在本机，AI 按需读取';
    if(open) refresh();
    host.place();
  }
  $('agent-more').onclick=()=>{limit+=24;list();};
  $('agent-files').onclick=()=>toggle(false); $('agent-toggle').onclick=()=>toggle(true);
  button.onclick=()=>{if(!panel.matches(':popover-open'))panel.showPopover();toggle(true);};
  $('settings').addEventListener('click',()=>{if(!$('agent-page').hidden)toggle(false);},true);
  $('refresh').addEventListener('click',event=>{
    if($('agent-page').hidden)return;
    event.stopImmediatePropagation();void refresh();
  },true);
  panel.addEventListener('toggle',e=>{if(e.newState==='open')refresh();else if(!$('agent-page').hidden)toggle(false);});
  $('agent-count').onchange=()=>host.run(async()=>{
    await api.workers(Number($('agent-count').value));host.status('已保存并发设置');
  });
  $('agent-clear').onclick=()=>host.run(async()=>{
    if(!task||pagepilotAgent.active.has(session())) return;
    if(!window.confirm('清除本聊天的长任务进度、证据摘要、子任务缓存和草稿？保留聊天、工作区原文、生成文稿和 Excel 底稿。')){host.status('');return;}
    await api.clearTask(session(),task.workspace);await refresh();host.status('已清除长任务记录');
  });
  $('agent-pause').onclick=()=>pagepilotAgent.active.get(session())?.cancel?.();
  $('agent-resume').onclick=()=>{
    const t=document.querySelector('#message-input');
    if(!t||t.value.trim())return host.status('请先处理输入框里的草稿。',true);
    const review=task?.status==='paused'&&/^(word_live_|pagepilot_)/.test(task.pending?.name||'');
    if(review&&!window.confirm('请先在 Word 中检查上次操作的实际结果。确认后会保留这次记录，跳过结果不明的操作，并先回读正文。是否已完成核对？'))return;
    if(panel.matches(':popover-open'))panel.hidePopover();
    t.focus();
    document.execCommand('insertText',false,review?pagepilotAgent.reviewedCommand:pagepilotAgent.command);
  };
  let frame;
  const listener=e=>{
    const s=e.detail;
    if(s.session!==session())return;
    if(s.status!=='running'){clearTimeout(frame);frame=null;void refresh();return;}
    if(frame)return;
    frame=setTimeout(()=>{
      frame=null;
      const run=pagepilotAgent.active.get(session());
      if(run?.state?.status==='running')render(run.state);
      else void refresh();
    },65);
  };
  const openTrace=()=>{
    page='过程';resetFilter();if(!panel.matches(':popover-open'))panel.showPopover();toggle(true);
    requestAnimationFrame(()=>{if(!panel.hasAttribute('wide'))$('agent-tabs').scrollIntoView({block:'start'});});
  };
  return {refresh,files:surface.files,connect(){mountTools();window.addEventListener('pagepilot:task',listener);window.addEventListener('pagepilot:open-trace',openTrace);refresh();},
    disconnect(){++serial;surface.stop();clearTimeout(frame);frame=null;window.removeEventListener('pagepilot:task',listener);window.removeEventListener('pagepilot:open-trace',openTrace);}};
};

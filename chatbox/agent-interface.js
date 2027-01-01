// View state is local to the workspace host, independent of the native
// composer draft and the task checkpoint. No document data is rendered as HTML.
window.pagepilotInterface=(host,labels)=>{
  const $=id=>host.$(id),root=host.shadowRoot,panel=$('panel');
  const style=document.createElement('style');
  style.textContent=`
    :host{--blue:#3666cb;--muted:#65676b;--surface:#fff;--field:#fff;--low:#f6f6f7;--line:#14141919;--hover:#edf3fe;--text:#202124;--tone:#936019;--mint:#3464c8;--tint:#edf3fe;color:var(--text)}
    :host([dark]){--blue:#91b7ff;--muted:#b6b7bc;--surface:#212123;--field:#2b2b2d;--low:#27272a;--line:#eef4ff1c;--hover:#303342;--text:#e9eaf0;--tone:#f5bd6a;--mint:#91b7ff;--tint:#283142;color:var(--text)}
    #panel #agent{--mint:var(--blue);--tint:color-mix(in srgb,var(--blue) 9%,var(--surface));margin:0 13px 10px}
    #panel{background:var(--surface);border-radius:17px;box-shadow:0 12px 42px #13283b23,0 2px 8px #14283d0d;border-color:var(--line);color:var(--text);backdrop-filter:none}
    #panel [hidden]{display:none!important}
    #panel:not(.agent-view) #agent,#panel nav,#panel #file-filter,#panel header{flex:none}
    #crumb button+button::before{content:"›";margin-right:5px;color:var(--muted)}
    #panel header{padding:13px 15px 10px;gap:9px}
    #panel .brand{color:var(--mint);background:var(--tint);border-radius:10px;width:33px;height:33px}
    #panel .brand svg{height:21px;width:21px}
    #panel h2{font-size:15px;letter-spacing:.15px}#panel .subtitle{margin-top:2px;font-size:11px}
    #panel :is(#close,#refresh,#settings){color:var(--muted);width:28px;padding:4px;min-height:28px}
    #panel button{transition:background .1s ease;color:inherit}#panel .icon:hover{background:var(--hover)}
    #panel button:focus-visible,#panel input:focus-visible{outline:2px solid var(--blue);outline-offset:-1px}
    #panel #agent .switch{padding:3px;border-radius:10px;background:var(--low);border:none;gap:3px}
    #panel #agent .switch button{gap:6px;min-height:29px;color:var(--muted)}
    #panel #agent .switch button[aria-pressed=true]{color:var(--text);background:var(--field);box-shadow:0 1px 4px #0f23351a}
    #agent .switch svg{width:15px;height:15px}
    #panel nav{gap:6px;padding:1px 14px 10px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}
    #panel nav button{padding:4px;gap:4px;min-height:31px;color:var(--text);border-radius:8px}
    #panel nav button svg{width:15px;height:15px}
    #panel nav #add,#panel #save{background:#3464c8;color:white;border-color:transparent}#panel nav #add:hover,#panel #save:hover,#agent-controls #agent-resume:hover{background:#294ea4}
    #body{max-height:min(430px,55vh);min-height:50px;margin:0 10px}
    #panel #crumb{gap:2px;padding:0 4px 4px;position:sticky;top:0;z-index:2;background:var(--surface);white-space:nowrap;overflow:auto;scrollbar-width:thin}
    #crumb button{font-size:11px;min-height:24px;padding:2px 5px}
    #list .row{padding:7px;gap:10px}#list .name{font-size:12.5px;color:var(--text);font-weight:500}
    #panel .meta{font-size:11px;line-height:1.4;padding-top:3px}
    #list .fileicon{background:var(--low);color:var(--muted);height:34px;width:32px;border-radius:8px}
    #list .row[data-kind=folder] .fileicon{color:#ad731e;background:#e7ac381a}
    #list .row:is([data-ext^=doc],[data-ext=txt],[data-ext=md]) .fileicon{color:#467bc1;background:#588fe413}
    #list .row:is([data-ext=pdf],[data-ext^=pp]) .fileicon{color:#c35d41;background:#e77a5417}
    #list .row:is([data-ext^=xl],[data-ext=csv],[data-paper]) .fileicon{color:var(--mint);background:var(--tint)}
    #list .row[data-category=code] .fileicon{color:#6d4aff;background:#6d4aff16}
    #list .row[data-category=config] .fileicon{color:#52667a;background:#52667a18}
    #list .row[data-category=database] .fileicon{color:#0f8c6c;background:#0f8c6c18}
    #list .row[data-category=communication] .fileicon{color:#2578c5;background:#2578c516}
    #list .row[data-category=subtitle] .fileicon{color:#b86b15;background:#b86b1518}
    #list .row[data-category=vector] .fileicon{color:#9a3db8;background:#9a3db816}
    #panel :is(.remove,.icon){color:var(--muted)}
    #panel footer{padding:7px 14px;margin-top:5px;font-size:11px}
    .pp-search{display:flex;align-items:center;gap:6px;min-height:30px;border:1px solid var(--line);border-radius:8px;background:var(--low);padding:0 8px;color:var(--muted);margin:0}
    .pp-search:focus-within{border-color:var(--mint);background:var(--field)}
    .pp-search svg{height:14px;width:14px}
    #panel .pp-search input{border:0;background:transparent;min-width:0;width:50px;flex:1;font-size:12px;color:var(--text);padding:4px 0;outline:none}
    .pp-search small{font-size:11px;font-variant-numeric:tabular-nums}
    #file-filter{margin:0 14px 7px}#panel:has(#body[hidden]) #file-filter,#panel.agent-view #file-filter{display:none}
    #panel.agent-view #agent{flex:1;min-height:0}
    #panel #agent-page{max-height:none;min-height:36px;margin-top:11px;padding:0 1px 1px;scrollbar-gutter:auto}
    #panel .overview{padding:12px 13px;background:var(--low);border:1px solid var(--line);border-radius:12px}
    #agent-stage{display:flex;align-items:center;gap:6px}
    #agent-stage:before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor;box-shadow:0 0 0 3px var(--tint)}
    #panel[data-phase=paused] #agent-stage{color:var(--tone)}#panel[data-phase=idle] #agent-stage{color:var(--muted)}
    #panel #agent-goal{font-size:13px;font-weight:600;line-height:1.5;margin-top:9px}
    #agent-goal::marker{font-size:.87em;color:var(--muted)}
    #panel :is(#agent-detail,#agent-time,.meter,#agent-help){font-size:11px;color:var(--muted);line-height:1.55}
    #panel #agent-detail{margin:6px 0 8px}
    #agent-changes{background:var(--tint);padding:5px 8px;border-radius:2px 7px 7px 2px}
    #agent-page .meter{flex-wrap:wrap;gap:1px 7px}#agent-ratio{font-weight:550;color:var(--text)}
    #pp-plan-card{margin-top:8px;padding:8px 10px;border-radius:9px;background:var(--field);border:1px solid var(--line)}
    #pp-plan-head{display:flex;align-items:center;justify-content:space-between;font-size:11px;color:var(--muted);margin-bottom:5px}
    #pp-plan-head strong{color:var(--text);font-weight:600;font-variant-numeric:tabular-nums}
    #pp-plan-list{display:grid;gap:4px;max-height:132px;overflow:auto;scrollbar-width:thin}
    .pp-plan-row{display:flex;align-items:flex-start;gap:6px;font-size:11px;line-height:1.45}
    .pp-plan-glyph{flex:none;width:14px;text-align:center;font-weight:700}
    .pp-plan-row[data-status=verified] .pp-plan-glyph,.pp-plan-row[data-status=completed] .pp-plan-glyph{color:var(--mint)}
    .pp-plan-row[data-status=in_progress] .pp-plan-glyph{color:#2578c5}
    .pp-plan-row[data-status=blocked] .pp-plan-glyph{color:var(--tone)}
    .pp-plan-row[data-status=pending] .pp-plan-glyph{color:var(--muted)}
    .pp-plan-body{min-width:0;flex:1}.pp-plan-title{color:var(--text);display:block;overflow-wrap:anywhere}
    .pp-plan-row[data-status=verified] .pp-plan-title,.pp-plan-row[data-status=completed] .pp-plan-title{opacity:.82}
    .pp-plan-ev{display:block;font-size:10px;color:var(--muted);overflow-wrap:anywhere}
    #pp-work{margin-top:8px;padding:3px 0 5px}
    #pp-work .track{height:6px;margin:5px 0 0}.track>span{display:block;border-radius:inherit}
    #pp-work-text{display:flex;align-items:center;justify-content:space-between;color:var(--muted);font-size:11px}
    #pp-work-text strong{font-weight:600;color:var(--text);font-variant-numeric:tabular-nums}
    #pp-work-bar{background:var(--mint)}#agent-load{background:#6384bb}
    #pp-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));padding:10px 0;margin:5px 0 3px;border-top:1px solid var(--line)}
    #pp-stats>div{display:grid;gap:3px;padding-inline:10px 2px;border-left:1px solid var(--line)}
    #pp-stats>div:first-child{padding-left:0;border:0}
    #pp-stats small{font-size:11px;color:var(--muted)}
    #pp-stats b{font-size:16px;font-weight:600;letter-spacing:-.35px;line-height:1.25;font-variant-numeric:tabular-nums}
    #pp-stats b.long{font-size:13px}#pp-hit{color:var(--mint)}
    #agent-usage{margin-top:5px}#agent-usage-body{font-size:11px}
    #panel #agent-usage-body{max-height:none;overflow-x:auto}
    #panel #agent-usage summary{font-size:11.5px;color:var(--text)}
    #panel #agent-tabs{border-bottom:1px solid var(--line);padding:6px 0 0;margin-bottom:6px;gap:0}
    #panel #agent-tabs button{min-height:35px;font-size:12px;background:none;border-radius:0;color:var(--muted);border-bottom:2px solid transparent;padding:0 1px}
    #panel #agent-tabs button[aria-pressed=true]{color:var(--mint);border-color:var(--mint);font-weight:600}
    #panel #agent-tabs button:hover{background:var(--hover)}
    #agent-list details{padding:8px 4px}#agent-list summary{align-items:center;gap:6px}#agent-list summary span{font-size:12px}
    #panel #agent-list small{font-size:10.5px;line-height:1.4;border-radius:5px;padding:3px 5px;background:var(--low)}
    #panel #agent-list small.ok{background:var(--tint);color:var(--mint)}
    #panel #agent-list small.warn{background:#b77b1b19;color:var(--tone)}
    #panel #agent-list details[open]{background:var(--low);border-radius:7px}
    #panel #agent-list details[open]>div{font-size:11.5px;padding-left:15px}
    .pp-trace-group{border-left:2px solid var(--line);margin:4px 0 8px 6px;padding-left:8px}
    .pp-trace-step{font-size:10.5px;font-weight:600;color:var(--muted);margin:6px 0 2px;display:flex;align-items:center;gap:6px}
    .pp-trace-chips{display:flex;gap:4px;margin:4px 0 6px;flex-wrap:wrap}
    .pp-trace-chips button{min-height:24px;padding:2px 8px;font-size:10.5px;border-radius:999px;background:var(--low);color:var(--muted);border:1px solid var(--line)}
    .pp-trace-chips button[aria-pressed=true]{background:var(--tint);color:var(--mint);border-color:var(--mint);font-weight:600}
    .pp-pill{display:inline-flex;align-items:center;font-size:10px;padding:1px 5px;border-radius:4px;background:var(--low);color:var(--muted);font-variant-numeric:tabular-nums;flex:none}
    .pp-pill.rust{background:#f973161c;color:#c2510a}:host([dark]) .pp-pill.rust{color:#fb923c}
    .pp-pill.subagent{background:#6d4aff18;color:#6d4aff}:host([dark]) .pp-pill.subagent{color:#a78bfa}
    .pp-pill.write{background:#2578c51c;color:#2578c5}:host([dark]) .pp-pill.write{color:#7cc4fa}
    #panel #agent-warning:not(:empty){margin:6px 0 2px;padding:7px 9px;border-radius:8px;font-size:11px;line-height:1.5;color:var(--tone);background:#b77b1b12}
    #panel #agent-controls{padding:10px 1px 0;gap:6px}
    #panel #agent-controls label{font-size:12px}
    #panel #agent-controls button{font-size:12px;padding:6px 11px;min-height:32px}
    #panel #agent-pause,#panel #agent-resume{background:#3464c8;color:white}
    #panel #agent-count{border-radius:8px;padding:5px 7px}
    #panel #agent-help{margin-top:6px;font-size:10.5px}
    #panel[wide] #agent-page{display:grid;grid-template-columns:1fr 1fr;gap:15px;overflow:hidden}
    #panel[wide] #agent-page>.overview,#panel[wide] .pp-results{min-width:0;min-height:0;overflow:auto;scrollbar-width:thin}
    #panel[wide] #agent-tabs{padding-top:0}
    #panel:not([wide]) #agent-page{scroll-padding-top:46px}
    #agent .pp-results{min-width:0}
    #agent #pp-filters{display:flex;gap:6px;margin:7px 0 4px}#pp-filters .pp-search{flex:1;min-width:0}
    #panel #pp-issues{padding:3px 8px;font-size:11px;border-radius:8px;background:var(--low);color:var(--tone)}
    #panel #pp-issues[aria-pressed=true]{background:#b77b1b24;box-shadow:inset 0 0 0 1px #b77b1b65}
    #panel #agent-help{color:var(--muted)}
    @media(max-width:375px){
      #panel header{padding:10px 11px 8px}#panel nav{padding:0 10px 8px;gap:4px}
      #panel nav button,#panel #agent-tabs button{font-size:11px}#panel nav button{padding:3px;gap:2px}
      #panel #agent{margin-inline:9px}#file-filter{margin-inline:10px}
      #panel .overview{padding:9px 10px}#pp-stats>div{padding-left:6px}#pp-stats b{font-size:14px}
      #panel #agent-controls label{font-size:11px}
    }
    @media(max-height:500px){#panel header{padding-block:6px}#panel :is(.subtitle,#agent-help,.brand){display:none}#panel #agent-controls{margin-top:5px;padding-top:5px}#panel #agent-page{margin-top:6px}}
    @media(prefers-reduced-motion:reduce){#panel *{transition:none!important;animation:none!important}}
    @media(prefers-contrast:more){#panel{--muted:CanvasText;--line:CanvasText;--surface:Canvas;--low:Canvas;--text:CanvasText;--blue:LinkText}}
  `;
  root.append(style);
  const icon=content=>'<svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" fill="none" aria-hidden="true">'+content+'</svg>';
  const magnify=icon('<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>');
  const folder=icon('<path d="M3 6h7l3 3h8v11H3z"/>');
  const activity=icon('<path d="M3 12h4l3-8 4 16 3-8h4"/>');
  $('agent-files').insertAdjacentHTML('afterbegin',folder);
  $('agent-toggle').insertAdjacentHTML('afterbegin',activity);
  const brand=panel.querySelector('.brand');
  brand.innerHTML=icon('<path d="M5 3h10l4 4v14H5zM14 3v5h5M8 12h8m-8 4h5"/>');
  $('agent-detail').insertAdjacentHTML('afterend',
    '<div id="pp-plan-card" hidden><div id="pp-plan-head"><span>自主规划</span><strong id="pp-plan-ratio"></strong></div><div id="pp-plan-list"></div></div>'+
    '<div id="pp-work" hidden><div id="pp-work-text"><span>子任务完成</span><strong id="pp-finished"></strong></div><div class="track"><span id="pp-work-bar"></span></div></div>'+
    '<div id="pp-stats" hidden><div><small>输入</small><b id="pp-tokens"></b></div><div><small>缓存命中</small><b id="pp-hit"></b></div><div><small>输出</small><b id="pp-output"></b></div><div><small>生成文件</small><b id="pp-saved"></b></div></div>');
  const results=document.createElement('div');
  results.className='pp-results';$('agent-page').append(results);
  results.append($('agent-tabs'),$('agent-list'),$('agent-more'),$('agent-warning'));
  $('agent-list').insertAdjacentHTML('beforebegin','<div id="pp-filters"><label class="pp-search">'+magnify+'<input type="search" id="pp-query" aria-label="筛选当前任务列表" placeholder="筛选当前列表"></label><button id="pp-issues" aria-pressed="false">需处理</button></div><div id="pp-trace-chips" class="pp-trace-chips" hidden></div>');
  $('body').insertAdjacentHTML('beforebegin','<label id="file-filter" class="pp-search" hidden>'+magnify+'<input id="file-query" aria-label="查找已列出的文件" type="search" placeholder="查找已列出的文件"><small id="file-found"></small></label>');
  $('agent-help').textContent='并发上限下次发送生效。子任务按实际用量计费。';
  $('agent-clear').textContent='清除记录';
  let lastFolder='',timer,liveSince,liveRun;
  function files(directory,key){
    if(key!=null&&key+'\n'+directory!==lastFolder){lastFolder=key+'\n'+directory;$('file-query').value='';}
    const rows=$('list').querySelectorAll('.row'),q=$('file-query').value.trim().toLowerCase();
    $('file-filter').hidden=rows.length<6&&!q;
    let total=0;
    for(const row of rows){
      row.hidden=!!q&&!row.querySelector('.name').textContent.toLowerCase().includes(q);
      if(!row.hidden)total++;
    }
    $('file-found').textContent=q?total+' / '+rows.length:rows.length+' 项';
  }
  $('file-query').oninput=()=>files();
  const number=n=>n.toLocaleString('en-US');
  const fmt=n=>n>=1000000?(n/1000000).toFixed(2)+'M':n>=10000?(n/1000).toFixed(1)+'K':number(n);
  const node=()=>document.querySelector('pagepilot-activity');
  function stop(){
    clearInterval(timer);timer=undefined;liveRun=undefined;
    const el=node();if(el)el.hidden=true;
  }
  function clock(){
    const el=node();if(!el?.shadowRoot)return;
    const t=Math.max(0,Math.floor((Date.now()-liveSince)/1000));
    const remaining=el.shadowRoot.getElementById('remaining');
    if(liveRun?.state.decision?.status==='waiting')
      remaining.textContent=Math.max(0,Math.ceil((liveRun.state.decision.deadline-Date.now())/1000))+' 秒后继续';
    el.shadowRoot.getElementById('elapsed').textContent=Math.floor(t/60)+'∶'+String(t%60).padStart(2,'0');
  }
  function decision(root,run){
    const d=run.state.decision,form=root.getElementById('decision');
    form.hidden=d?.status!=='waiting';
    if(form.hidden){form.dataset.id='';form.reset();return;}
    if(form.dataset.id===d.id)return;
    form.dataset.id=d.id;
    const input=form.querySelector('input');
    const reply=(text,kind)=>{
      if(liveRun!==run||!run.resolveDecision(d.id,text,kind))return;
      form.hidden=true;
      if(root.activeElement?.closest('#decision'))document.getElementById('message-input')?.focus();
    };
    form.querySelector('h3').textContent=d.question;
    form.querySelector('details').open=false;
    form.querySelector('p').textContent=d.reason;
    const choices=form.querySelector('.choices');
    choices.replaceChildren();
    for(const text of d.options){
      const b=document.createElement('button');b.type='button';b.textContent=text;
      b.onclick=()=>reply(text,'option');choices.append(b);
    }
    input.placeholder=d.options.length?'其他答案':'输入答案';
    input.oninput=()=>{run.decisionDraft=input.value;};
    input.value=run.decisionDraft||'';
    form.querySelector('#skip').onclick=()=>reply('','skip');
    form.onsubmit=e=>{e.preventDefault();reply(input.value,'input');};
    form.onkeydown=e=>{e.stopPropagation();if(e.key==='Escape'&&!e.isComposing){e.preventDefault();reply('','skip');}};
    if(!d.shown){d.shown=true;run.state.decisionCounts.shown++;}
  }
  let drawnPlan,drawnStale;
  function renderPlan(items,stale){
    if(drawnPlan===items&&drawnStale===stale)return;
    drawnPlan=items;drawnStale=stale;
    const card=$('pp-plan-card'),list=$('pp-plan-list');
    if(!Array.isArray(items)||!items.length){card.hidden=true;return;}
    card.hidden=false;
    const done=items.filter(x=>x.status==='verified'||x.status==='completed').length;
    $('pp-plan-ratio').textContent=stale?'正在调整计划':done+' / '+items.length+' 已完成';
    const glyphs={verified:'✓',completed:'✓',in_progress:'◉',blocked:'⚠',pending:'○'};
    list.replaceChildren();
    for(const item of items){
      const row=document.createElement('div');row.className='pp-plan-row';row.dataset.status=item.status||'pending';
      const g=document.createElement('span');g.className='pp-plan-glyph';g.textContent=glyphs[item.status]||'○';
      const body=document.createElement('div');body.className='pp-plan-body';
      const title=document.createElement('span');title.className='pp-plan-title';title.textContent=item.title;
      body.append(title);
      if(item.evidence||item.acceptance){
        const ev=document.createElement('span');ev.className='pp-plan-ev';ev.textContent=[item.acceptance&&'验收 · '+item.acceptance,
          item.evidence&&(item.status==='blocked'?'受阻 · ':'依据 · ')+item.evidence].filter(Boolean).join('  ');
        body.append(ev);
      }
      row.append(g,body);list.append(row);
    }
  }
  function render(s,run,status){
    const live=run?.state?.status==='running',jobs=s?.jobs||[],total=jobs.length;
    const planItems=s?.planItems||[],planTotal=planItems.length;
    const planDone=planItems.filter(x=>x.status==='verified'||x.status==='completed').length;
    panel.dataset.phase=live?'running':s?.status||'idle';
    renderPlan(planItems,s?.planStale);
    const done=jobs.filter(j=>j.status==='done').length;
    $('pp-work').hidden=!total;
    if(total){
      $('pp-finished').textContent=number(done)+' / '+number(total);
      $('pp-work-bar').style.width=(done/total*100)+'%';
    }
    const stats=[s?.meter?.main,s?.meter?.worker,s?.meter?.summary,s?.meter?.dialogue].filter(Boolean);
    const sum=k=>stats.reduce((n,g)=>n+(g[k]||0),0),tokens=sum('input')+sum('output'),inputs=sum('cacheInputs'),hits=sum('cacheReads');
    const count=new Set([...(s?.outputs||[]),...(s?.actions||[]).filter(a=>a.status==='saved')].map(a=>a.file_id||a.name)).size;
    $('pp-stats').hidden=!s||(!tokens&&!count);
    $('pp-tokens').textContent=tokens?fmt(sum('input')):'—';
    $('pp-output').textContent=tokens?fmt(sum('output')):'—';
    $('pp-output').title=number(sum('output'))+' 输出 tokens';
    $('pp-tokens').title=number(sum('input'))+' 输入 tokens · 含主模型、追问、子任务与摘要';
    $('pp-hit').textContent=inputs?(100*hits/inputs).toFixed(1)+'%':'—';
    $('pp-hit').title=inputs?'已回报的输入中，读取缓存 '+number(hits)+' / '+number(inputs):'服务商未回报';
    $('pp-saved').textContent=number(count);
    const paused=!live&&s?.status==='paused'&&!s.short;
    if(!live){stop();if(!paused)return;}
    if(live&&liveRun!==run){
      stop();liveRun=run;liveSince=run.startedAt||Date.now();timer=setInterval(clock,1000);
    }
    const el=node();if(!el)return;
    if(!el.shadowRoot){
      el.attachShadow({mode:'open'}).innerHTML=`<style>
        :host{display:block;min-width:0;font-size:12px;line-height:1.45;--accent:#3464c8;--line:color-mix(in srgb,currentColor 12%,transparent);color:inherit}
        :host([hidden]){display:none}:host([dark]){--accent:#91b7ff}
        #decision{background:color-mix(in srgb,var(--accent) 5%,transparent);padding:12px;border:1px solid var(--line);border-radius:14px;max-height:34vh;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;overflow-wrap:anywhere}
        #decision[hidden]{display:none}#decision:not([hidden])+#dialogue #dialogue-answer{max-height:9vh}
        #decision h3{font-size:14px;margin:0;font-weight:620;line-height:1.55}
        #decision summary{font-size:11px;padding:5px 0 8px;opacity:.73;width:fit-content}
        #decision p{opacity:.78;margin:3px 0 9px}
        #decision .choices,.answer,.decision-meta{display:flex;gap:6px;align-items:center}
        #decision .choices{flex-wrap:wrap}
        #decision button,#decision input{border:1px solid var(--line);background:transparent;border-radius:9px;color:inherit;padding:6px 9px;font:inherit;min-width:0}
        #decision input{flex:1}#decision button{cursor:pointer;overflow-wrap:anywhere}
        #decision button:hover{color:var(--accent);border-color:var(--accent)}
        #decision .choices button:first-child,#decision [type=submit]{background:var(--accent);color:white;border-color:transparent}
        :host([dark]) #decision :is(.choices button:first-child,[type=submit]){color:#19191b}
        #decision #skip{font-weight:550;color:var(--accent);padding:3px 0;border:0}
        #remaining{font-size:11px;opacity:.73}
        .decision-meta{justify-content:space-between;margin-top:4px}
        .answer{margin-top:8px}
        #dialogue{border-radius:11px;background:color-mix(in srgb,var(--accent) 6%,transparent);margin:2px 0 6px}
        summary{cursor:pointer;display:flex;align-items:center;gap:8px;list-style:none;padding:8px 10px}
        summary::before{content:"›";font-size:16px;line-height:1;color:var(--accent)}
        details[open] summary::before{transform:rotate(90deg)}
        #dialogue-question{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0}
        #dialogue-state{color:var(--accent);font-size:11px;flex:none}
        #dialogue-answer{font-size:13px;line-height:1.62;overflow:auto;max-height:min(19vh,152px);padding:0 12px 9px;overflow-wrap:anywhere;white-space:pre-wrap;scrollbar-width:thin;user-select:text}
        .bar{display:flex;align-items:center;gap:7px;padding:4px 2px 6px}
        i{width:10px;height:10px;border-radius:50%;flex:none;border:2px solid color-mix(in srgb,var(--accent) 24%,transparent);border-top-color:var(--accent)}
        @media(prefers-reduced-motion:no-preference){i{animation:spin 1.15s linear infinite}}@keyframes spin{to{transform:rotate(360deg)}}
        b{color:var(--accent);font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
        .target{opacity:.72;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:160px;font-size:11px}
        .meta{margin-left:auto;display:inline-flex;align-items:center;gap:6px;white-space:nowrap;opacity:.82;font-size:11px;font-variant-numeric:tabular-nums}
        .chip{border:1px solid var(--line);background:transparent;color:inherit;border-radius:6px;padding:1px 6px;font-size:10.5px;cursor:pointer;line-height:1.45}
        .chip:hover{border-color:var(--accent);color:var(--accent)}
        .rail{height:2px;background:var(--line);border-radius:2px;overflow:hidden;margin-bottom:3px}
        .fill{height:100%;background:var(--accent);width:0;transition:width .25s ease}
        @media(max-width:420px){.target,#tok{display:none}}
        @media(max-width:370px){:host{font-size:11px}.bar{gap:5px}.chip{padding-inline:4px}.meta{gap:4px}}
        @media(max-width:310px){#progress{display:none}}
      </style><form id="decision" role="group" aria-labelledby="decision-question" hidden>
        <h3 id="decision-question" role="status"></h3><details><summary>为什么需要选择</summary><p></p></details><div class="choices"></div>
        <div class="answer"><input type="text" aria-label="输入答案" autocomplete="off" maxlength="600" required><button type="submit">确定</button></div>
        <div class="decision-meta"><span id="remaining"></span><button type="button" id="skip">让模型判断</button></div>
      </form><details id="dialogue" hidden open><summary><span id="dialogue-question"></span><span id="dialogue-state"></span></summary><div id="dialogue-answer" tabindex="0" role="status" aria-live="polite" aria-atomic="true"></div></details><div class="bar"><i aria-hidden="true"></i><b id="doing" role="status"></b><span class="target" id="target"></span><span class="meta"><span id="tok"></span><span id="progress"></span><time id="elapsed"></time><button type="button" class="chip" id="open-trace">详情</button><button type="button" class="chip" id="quick-pause">暂停</button></span></div><div class="rail" id="rail" hidden><div class="fill" id="fill"></div></div>`;
      el.shadowRoot.getElementById('open-trace').onclick=()=>window.dispatchEvent(new CustomEvent('pagepilot:open-trace'));
      el.shadowRoot.getElementById('quick-pause').onclick=()=>liveRun?liveRun.cancel?.():$('agent-resume').click();
    }
    el.hidden=false;
    el.toggleAttribute('dark',host.hasAttribute('dark'));
    const latestTrace=(s?.trace||[]).at(-1);
    const get=id=>el.shadowRoot.getElementById(id);
    get('quick-pause').textContent=paused?'核对并继续':'暂停';
    get('elapsed').hidden=paused;
    el.shadowRoot.querySelector('.bar i').hidden=paused;
    if(paused){
      get('decision').hidden=get('dialogue').hidden=get('rail').hidden=true;
      get('doing').textContent=s.pauseCode==='save'?'Word 保存待核对':s.pending?'写入待核对':'任务已暂停';
      get('doing').title=s.pauseReason||'';
      get('target').textContent=get('tok').textContent='';
      get('progress').textContent=s.steps+' 步';
      return;
    }
    get('doing').title='';
    decision(el.shadowRoot,run);
    const rows=s.dialogue||[],dock=get('dialogue');
    dock.hidden=!rows.length;
    if(rows.length){
      const pending=rows.filter(x=>!x.answer);
      const entry=rows.findLast(x=>x.answer)||rows[0];
      const revision=s.updates?.find(x=>x.id===entry.id&&!x.review);
      const info=pending.length?(pending.length>1?pending.length+' 条正在处理':'正在回复…'):
        revision?(revision.delivered?'已更新目标':'待调整'):entry.intent==='clarify'?'待确认':'已回复';
      get('dialogue-state').textContent=info;
      const key=[s.session,s.answer,entry.id,entry.status].join('/');
      if(dock.dataset.entry!==key){
        dock.dataset.entry=key;dock.open=true;
        get('dialogue-question').title=get('dialogue-question').textContent=entry.text;
        const answer=get('dialogue-answer');
        answer.textContent=entry.answer||'正在查看当前进度…';answer.scrollTop=0;
      }
    }
    const action=s.decision?.status==='waiting'?'等你选择':run.waiting?.()?'准备调整任务':s.pending?'正在确认写入':run.reading?.size?'并行处理 · '+run.reading.size:
      labels[run.current]||planItems.find(p=>p.status==='in_progress')?.title||status;
    const description=el.shadowRoot.getElementById('doing');
    if(description.textContent!==action)description.textContent=action;
    const targetEl=el.shadowRoot.getElementById('target');
    targetEl.textContent=latestTrace?.status==='running'&&latestTrace.target?latestTrace.target:'';
    const tokEl=el.shadowRoot.getElementById('tok');
    tokEl.textContent=tokens?(fmt(tokens)+(inputs?' · 缓存 '+Math.round(100*hits/inputs)+'%':'')):'';
    const progText=s.decision?.status==='waiting'?'':planTotal&&planDone<planTotal?'阶段 '+planDone+'/'+planTotal:total&&done<total?done+' / '+total:s.steps+' 步';
    el.shadowRoot.getElementById('progress').textContent=progText;
    const rail=el.shadowRoot.getElementById('rail'),fill=el.shadowRoot.getElementById('fill');
    const pct=planTotal?planDone/planTotal:total?done/total:0;
    rail.hidden=!(planTotal||total);
    if(!rail.hidden)fill.style.width=Math.max(4,Math.round(pct*100))+'%';
    clock();
  }
  return {render,files,stop};
};
if(!document.getElementById('pp-composer-theme')){
  const style=document.createElement('style');
  style.id='pp-composer-theme';
  style.textContent=`[data-pp-composer]{border-radius:16px!important;box-shadow:0 2px 7px #172b4010;transition:border-color .14s ease,box-shadow .14s ease}
    [data-pp-composer]:focus-within{border-color:color-mix(in srgb,#4176e6 55%,var(--chatbox-border-primary))!important;box-shadow:0 0 0 2px #4176e610}
    [data-pp-composer] pagepilot-activity:not(:defined){display:none}
    [data-pp-composer] pagepilot-activity[hidden]{display:none!important}
    [data-pp-composer] textarea{line-height:1.6!important}
    @media(prefers-reduced-motion:reduce){[data-pp-composer]{transition:none}}
    @media(prefers-contrast:more){[data-pp-composer]:focus-within{outline:2px solid Highlight}}`;
  document.head.append(style);
  if(!customElements.get('pagepilot-activity'))customElements.define('pagepilot-activity',class extends HTMLElement{
    connectedCallback(){if(!this.shadowRoot)this.hidden=true;}
  });
}

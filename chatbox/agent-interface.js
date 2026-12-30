// View state is local to the workspace host, independent of the native
// composer draft and the task checkpoint. No document data is rendered as HTML.
window.pagepilotInterface=(host,labels)=>{
  const $=id=>host.$(id),root=host.shadowRoot,panel=$('panel');
  const style=document.createElement('style');
  style.textContent=`
    :host{--blue:#146f64;--muted:#606d78;--surface:#fff;--field:#fff;--low:#f5f7f9;--line:#172e4219;--hover:#eaf2f0;--text:#172a36;--tone:#936019;--mint:#126d61;--tint:#e8f4f0;color:var(--text)}
    :host([dark]){--blue:#82d9c2;--muted:#aebbc9;--surface:#20252c;--field:#292f38;--low:#252c34;--line:#eef4ff1c;--hover:#30413f;--text:#ecf0f5;--tone:#f5bd6a;--mint:#83d8c0;--tint:#1f3836;color:var(--text)}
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
    #panel nav #add{background:#126d61;color:white;border-color:transparent}#panel nav #add:hover,#agent-controls #agent-resume:hover{background:#0c574d}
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
    #pp-work{margin-top:8px;padding:3px 0 5px}
    #pp-work .track{height:6px;margin:5px 0 0}.track>span{display:block;border-radius:inherit}
    #pp-work-text{display:flex;align-items:center;justify-content:space-between;color:var(--muted);font-size:11px}
    #pp-work-text strong{font-weight:600;color:var(--text);font-variant-numeric:tabular-nums}
    #pp-work-bar{background:var(--mint)}#agent-load{background:#6384bb}
    #pp-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));padding:10px 0;margin:5px 0 3px;border-top:1px solid var(--line)}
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
    #panel #agent-warning:not(:empty){margin:6px 0 2px;padding:7px 9px;border-radius:8px;font-size:11px;line-height:1.5;color:var(--tone);background:#b77b1b12}
    #panel #agent-controls{padding:10px 1px 0;gap:6px}
    #panel #agent-controls label{font-size:12px}
    #panel #agent-controls button{font-size:12px;padding:6px 11px;min-height:32px}
    #panel #agent-pause,#panel #agent-resume{background:#126d61;color:white}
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
    '<div id="pp-work" hidden><div id="pp-work-text"><span>子任务完成</span><strong id="pp-finished"></strong></div><div class="track"><span id="pp-work-bar"></span></div></div>'+
    '<div id="pp-stats" hidden><div><small>累计用量</small><b id="pp-tokens"></b></div><div><small>缓存命中</small><b id="pp-hit"></b></div><div><small>生成文件</small><b id="pp-saved"></b></div></div>');
  const results=document.createElement('div');
  results.className='pp-results';$('agent-page').append(results);
  results.append($('agent-tabs'),$('agent-list'),$('agent-more'),$('agent-warning'));
  $('agent-list').insertAdjacentHTML('beforebegin','<div id="pp-filters"><label class="pp-search">'+magnify+'<input type="search" id="pp-query" aria-label="筛选当前任务列表" placeholder="筛选当前列表"></label><button id="pp-issues" aria-pressed="false">需处理</button></div>');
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
    el.shadowRoot.getElementById('elapsed').textContent=Math.floor(t/60)+'∶'+String(t%60).padStart(2,'0');
  }
  function render(s,run,status){
    const live=run?.state?.status==='running',jobs=s?.jobs||[],total=jobs.length;
    panel.dataset.phase=live?'running':s?.status||'idle';
    const done=jobs.filter(j=>j.status==='done').length;
    $('pp-work').hidden=!total;
    if(total){
      $('pp-finished').textContent=number(done)+' / '+number(total);
      $('pp-work-bar').style.width=(done/total*100)+'%';
    }
    const stats=[s?.meter?.main,s?.meter?.worker,s?.meter?.summary].filter(Boolean);
    const sum=k=>stats.reduce((n,g)=>n+(g[k]||0),0),tokens=sum('input')+sum('output'),inputs=sum('cacheInputs'),hits=sum('cacheReads');
    const count=new Set([...(s?.outputs||[]),...(s?.actions||[]).filter(a=>a.status==='saved')].map(a=>a.file_id||a.name)).size;
    $('pp-stats').hidden=!s||(!tokens&&!count);
    $('pp-tokens').textContent=tokens?fmt(tokens):'—';
    $('pp-tokens').title=number(tokens)+' tokens · 含主模型、子任务与摘要';
    $('pp-hit').textContent=inputs?(100*hits/inputs).toFixed(1)+'%':'—';
    $('pp-hit').title=inputs?'已回报的输入中，读取缓存 '+number(hits)+' / '+number(inputs):'服务商未回报';
    $('pp-saved').textContent=number(count);
    if(!live){stop();return;}
    if(liveRun!==run){
      stop();liveRun=run;liveSince=run.startedAt||Date.now();timer=setInterval(clock,1000);
    }
    const el=node();if(!el)return;
    if(!el.shadowRoot){
      el.attachShadow({mode:'open'}).innerHTML=`<style>
        :host{display:block;min-width:0;font-size:12px;line-height:1.5;--accent:#126d61;color:inherit}
        :host([hidden]){display:none}:host([dark]){--accent:#82d9c2}
        div{display:flex;align-items:center;gap:8px;padding:4px 2px 8px;border-bottom:1px solid color-mix(in srgb,currentColor 12%,transparent)}
        i{width:11px;height:11px;border-radius:50%;flex:none;border:2px solid color-mix(in srgb,var(--accent) 22%,transparent);border-top-color:var(--accent)}
        @media(prefers-reduced-motion:no-preference){i{animation:spin 1.3s linear infinite}}@keyframes spin{to{transform:rotate(360deg)}}
        b{color:var(--accent);font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        span,time{white-space:nowrap;opacity:.78;font-variant-numeric:tabular-nums}span{margin-left:auto}
        @media(max-width:370px){:host{font-size:11px}div{gap:5px}}
      </style><div><i aria-hidden="true"></i><b id="doing" role="status"></b><span id="progress"></span><time id="elapsed"></time></div>`;
    }
    el.hidden=false;
    el.toggleAttribute('dark',host.hasAttribute('dark'));
    const action=run.waiting?.()?'已收到补充要求':s.pending?'正在确认写入':run.reading?.size?'并行处理':labels[run.current]||status;
    const description=el.shadowRoot.getElementById('doing');
    if(description.textContent!==action)description.textContent=action;
    el.shadowRoot.getElementById('progress').textContent=total&&done<total?done+' / '+total:s.steps+' 步';
    clock();
  }
  return {render,files,stop};
};
if(!document.getElementById('pp-composer-theme')){
  const style=document.createElement('style');
  style.id='pp-composer-theme';
  style.textContent=`[data-pp-composer]{border-radius:16px!important;box-shadow:0 2px 7px #172b4010;transition:border-color .14s ease,box-shadow .14s ease}
    [data-pp-composer]:focus-within{border-color:color-mix(in srgb,#218c7a 55%,var(--chatbox-border-primary))!important;box-shadow:0 0 0 2px #218c7a10}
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

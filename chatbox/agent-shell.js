function pagepilotCapabilities(model,provider){
  if(!['openai','qwen'].includes(provider)||!model||
     !['qwen3.8-flash','qwen4-max'].includes(model.modelId)||model.capabilities!=null)return model;
  return {...model,capabilities:['tool_use']};
}
// A thin desktop shell. Native inputs keep IME, history,
// focus, attachments, keybindings and provider settings in one place.
(()=>{
  const style=document.createElement('style');
  style.id='pp-shell';
  style.textContent=`
    .App{--pp-ink:#202124;--pp-muted:#65676b;--pp-accent:#3666cb;--pp-bg:#fff;--pp-side:#f8f8f9;--pp-soft:#f2f3f5;--pp-stroke:#16181e1c}
    :is(.dark,[data-mantine-color-scheme=dark]) .App{--pp-ink:#f2f2f3;--pp-muted:#aeafb3;--pp-accent:#91b7ff;--pp-side:#19191b;--pp-soft:#2c3038;--pp-stroke:#f2fbff24;--pp-bg:#232325}
    .App .MuiDrawer-paper:has(.pp-brand){background:var(--pp-side);border-color:var(--pp-stroke);color:var(--pp-ink)}
    .pp-brand{gap:9px!important;color:var(--pp-ink)}
    .pp-brand span:first-of-type{font:650 17px/1.3 "Segoe UI",sans-serif;letter-spacing:-.45px}
    .pp-brand span+span{display:none}
    pagepilot-mark{display:inline-flex;width:25px;color:var(--pp-accent)}
    .MuiDrawer-paper:has(.pp-brand) [class*="group/session-item"]{border-radius:9px;gap:8px!important;padding-inline:10px!important}
    .MuiDrawer-paper:has(.pp-brand) :is(.mantine-NavLink-root,.mantine-Button-root){border-radius:9px;color:var(--pp-muted)}
    .MuiDrawer-paper:has(.pp-brand) .mantine-Button-root{background:transparent;border:1px solid var(--pp-stroke);font-weight:550}
    .MuiDrawer-paper:has(.pp-brand) .mantine-Button-root:first-child{background:var(--pp-ink);color:var(--pp-bg)}
    .MuiDrawer-paper:has(.pp-brand) .mantine-Button-root:hover{filter:brightness(1.25);border-color:var(--pp-accent)}
    .MuiDrawer-paper:has(.pp-brand) :is(.mantine-NavLink-root,[class*="group/session-item"]):hover{background:var(--pp-stroke)}
    .MuiDrawer-paper:has(.pp-brand) [class*="group/session-item"][class*="bg-chatbox-brand"]{background:var(--pp-soft);color:var(--pp-accent)}
    .MuiDrawer-paper:has(.pp-brand) [data-testid=virtuoso-scroller]{scrollbar-width:thin;scrollbar-color:var(--pp-stroke) transparent}
    .App .MuiDrawer-paper:has(.pp-brand) [class*="group/session-item"].bg-chatbox-background-brand-secondary{background:#8080881c;color:var(--pp-ink)}
    .App .MuiDrawer-paper:has(.pp-brand) .mantine-NavLink-root{min-height:32px;padding-block:6px}
    .App .msg-block{padding-inline:14px}
    .App .msg-block.system-msg{color:var(--pp-muted);border-bottom:1px solid var(--pp-stroke);padding-block:8px;margin-bottom:10px}
    .App .system-msg>summary{font-size:12px;cursor:pointer;user-select:none;width:max-content;letter-spacing:.3px}
    .App .system-msg>summary:hover{color:var(--pp-accent)}
    .App .user-msg .bg-chatbox-background-secondary{background:var(--pp-soft);color:var(--pp-ink);border-radius:5px 16px 16px 16px}
    .App .assistant-msg .msg-content{line-height:1.72}
    .App .assistant-msg .msg-content blockquote{border-color:var(--pp-accent);background:var(--pp-soft);border-radius:0 9px 9px 0;padding:1px 12px}
    .App #input-box-2024-02-22 [data-pp-composer]{background:var(--pp-bg);border-color:var(--pp-stroke)!important;border-radius:20px!important;box-shadow:0 3px 16px #2338490c,0 1px 3px #0e293408}
    .App #input-box-2024-02-22 [data-pp-composer]:focus-within{border-color:color-mix(in srgb,var(--pp-accent) 46%,transparent)!important;box-shadow:0 2px 14px #1a28470e,0 0 0 3px #4176e609}
    .App [data-pp-composer] textarea{color:var(--pp-ink)}
    .App [data-pp-composer] [aria-label="发送"]:not(:disabled){background:var(--pp-ink);color:var(--pp-bg)}
    .App .p-0.flex.flex-col.h-full:has(>div>pagepilot-home){height:auto;min-height:100%;align-items:center;justify-content:center;padding:24px 0 clamp(24px,11vh,118px)}
    .App .p-0.flex.flex-col.h-full>div:has(>pagepilot-home){flex:none!important;margin-bottom:20px}
    .App .p-0.flex.flex-col.h-full>div:has(>pagepilot-home)+div{width:min(740px,100%)}
    .App .p-0.flex.flex-col.h-full:has(pagepilot-home) .disclaimer-safe-area{display:none}
    pagepilot-home{display:flex;flex-direction:column;align-items:center;gap:12px;color:var(--pp-ink)}
    pagepilot-home pagepilot-mark{width:42px}
    pagepilot-home h1{margin:0;font-size:clamp(22px,3vw,29px);font-weight:600;line-height:1.45;letter-spacing:-.55px}
    .App [data-pp-composer]{container:pp-composer / inline-size}
    .App #pagepilot-toolbar-slot{gap:2px!important;flex:none}
    .App #pp-approval{display:inline-grid;place-items:center;width:30px;height:30px;line-height:1;flex:none}
    .App .mantine-Flex-root:has(>#pagepilot-toolbar-slot){display:contents}
    .App .mantine-Flex-root:has(>#pagepilot-toolbar-slot:not([expanded]))>button:not(:has(.tabler-icon-circle-plus)){display:none}
    .App #pagepilot-toolbar-slot>[aria-label="更多工具"]{order:3;display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;color:var(--pp-muted);border:none;border-radius:8px;cursor:pointer;font-size:13px;letter-spacing:1px;background:transparent;line-height:1}
    .App #pagepilot-toolbar-slot>[aria-label="更多工具"]:is(:hover,[aria-expanded="true"]){background:var(--pp-soft);color:var(--pp-accent)}
    .App #pagepilot-toolbar-slot>[aria-label="更多工具"]:focus-visible{outline:2px solid var(--pp-accent)}
    .App [data-pp-composer]>.shrink-0{flex-wrap:nowrap;justify-content:flex-start!important;min-width:0}
    .App [data-pp-composer]>.shrink-0>.ml-auto{flex:1 1 0;min-width:0;justify-content:flex-end}
    .App [data-pp-composer]>.shrink-0>.ml-auto>div:last-child{flex:0 1 auto;min-width:0}
    .App [data-pp-composer]>.shrink-0>.ml-auto button{max-width:100%;white-space:nowrap}
    .App [data-pp-composer]>.shrink-0>.ml-auto button span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .App .mantine-Flex-root:has(>#pagepilot-toolbar-slot)>button:has(.tabler-icon-circle-plus){flex:none;width:32px;padding:4px;justify-content:center}
    /* Extra native tools occupy a separate row. Expansion never displaces
       the approval switch, attachment button or model picker. */
    .App [data-pp-composer]>.shrink-0:has(#pagepilot-toolbar-slot[expanded]){flex-wrap:wrap}
    .App [data-pp-composer]>.shrink-0:has(#pagepilot-toolbar-slot[expanded])::after{content:"";order:1;flex-basis:100%;height:0}
    .App .mantine-Flex-root:has(>#pagepilot-toolbar-slot[expanded])>button:not(:has(.tabler-icon-circle-plus)){order:2;margin-top:4px}
    @container pp-composer (max-width:410px){
      .App [data-pp-composer]>.shrink-0>.ml-auto>div:first-child{padding-inline:3px;max-width:55px;overflow:hidden}
      .App [data-pp-composer]>.shrink-0>.ml-auto button{padding-inline:3px}
    }
    @container pp-composer (max-width:305px){
      .App [data-pp-composer]>.shrink-0>.ml-auto button img{display:none}
      .App [data-pp-composer]>.shrink-0>.ml-auto>div:first-child>svg{display:none}
    }
    .App .system-msg:not([open]){padding-block:3px 9px;margin-bottom:0}
    .App :is(.user-msg,.assistant-msg) .mantine-Avatar-root:not(:has(img)){background:var(--pp-soft)!important}
    .App :is(.user-msg,.assistant-msg) .mantine-Avatar-root:not(:has(img)) svg{color:var(--pp-ink)!important}
    @media(max-width:540px){
      .App .msg-block{padding-inline:6px}
    }
    @media(max-height:460px){pagepilot-home h1{font-size:19px}pagepilot-home pagepilot-mark{display:none}}
  `;
  document.head.append(style);
  customElements.define('pagepilot-mark',class extends HTMLElement{
    connectedCallback(){
      if(this.childElementCount)return;
      this.setAttribute('aria-hidden','true');
      this.innerHTML='<svg viewBox="0 0 40 40" fill="none" width="100%"><path fill="currentColor" opacity=".15" d="M5 10 30 3l-3 33-22-4z"/><path d="M8 30V9a3 3 0 0 1 3-3h14l7 7v18a3 3 0 0 1-3 3H18M24 6v8h8" stroke="currentColor" stroke-width="2.7" stroke-linejoin="round" stroke-linecap="round"/><path d="m3 25 23-8-13 16-.6-7Z" fill="currentColor"/></svg>';
    }
  });
  customElements.define('pagepilot-home',class extends HTMLElement{
    connectedCallback(){
      if(this.childElementCount)return;
      const greeting=this.getAttribute('greeting')||'PagePilot';
      const zh=/[\u3400-\u9fff]/.test(greeting);
      const title=document.createElement('h1');
      title.textContent=zh?'今天想做什么？':greeting;
      this.append(document.createElement('pagepilot-mark'),title);
    }
  });
})();

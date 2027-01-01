let theme=0;const $=id=>document.getElementById(id);function palette(){document.querySelectorAll('[data-theme]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.theme)===theme)));}function gap(){$('gapValue').textContent=$('gap').value+' px';}document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{document.querySelectorAll('[data-tab],main section').forEach(n=>n.classList.remove('active'));b.classList.add('active');$(b.dataset.tab).classList.add('active');});document.querySelectorAll('[data-theme]').forEach(b=>b.onclick=()=>{theme=Number(b.dataset.theme);palette();});$('gap').oninput=gap;
// The settings window is cached even when hidden. Reconcile only fields
// editable from the assistant. Never overwrite a pending user choice.
const settings=window.pagepilotSettings;
const baseline=new Map();
let loaded=false,saving=false,revision=0;
function mergeField(id,value){
  const el=$(id),next=String(value);
  if(!baseline.has(id)||el.value===baseline.get(id))el.value=next;
  baseline.set(id,next);
}
async function syncAssistant(initial=false){
  const ticket=++revision;
  const [word,workspace]=await Promise.all([settings.read(),settings.workspace()]);
  if(ticket!==revision)return;
  mergeField('mode',word.aiMode);
  mergeField('workspaceLimit',workspace.maxFileMB);
  mergeField('workspaceStream',workspace.maxStreamMB??workspace.maxFileMB);
  mergeField('workspaceDepth',workspace.searchDepth||3);
  if(initial){
    theme=word.theme;$('gap').value=word.navigationGap;$('rules').value=word.headingRules;
    loadNavigation(word.navigationAppearance);palette();gap();
    loaded=true;$('save').disabled=false;$('status').textContent='设置已载入';
    requestAnimationFrame(()=>settings.ready().catch(()=>{}));
  }
}
function syncOnReturn(){
  if(!saving&&!document.hidden)syncAssistant(!loaded).catch(e=>$('status').textContent=e.message);
}
window.addEventListener('focus',syncOnReturn);
document.addEventListener('visibilitychange',syncOnReturn);
$('save').disabled=true;
syncAssistant(true).catch(e=>$('status').textContent=e.message);
$('save').onclick=async()=>{
  if(saving||!loaded)return;
  saving=true;$('save').disabled=true;
  try{
    saveLevel();
    await syncAssistant();
    const mode=$('mode').value,limit=$('workspaceLimit').value,stream=$('workspaceStream').value,depth=$('workspaceDepth').value;
    if(limit!==baseline.get('workspaceLimit')||stream!==baseline.get('workspaceStream')||depth!==baseline.get('workspaceDepth')){
      await settings.workspace({maxFileMB:Number(limit),maxStreamMB:Number(stream),searchDepth:Number(depth)});
      baseline.set('workspaceLimit',limit);baseline.set('workspaceStream',stream);baseline.set('workspaceDepth',depth);
    }
    await settings.write({navigationAppearance:navAppearance,theme,navigationGap:Number($('gap').value),aiMode:mode,headingRules:$('rules').value});
    baseline.set('mode',mode);
    $('status').textContent='已保存 · 设置已生效';
  }catch(e){$('status').textContent=e.message;}
  finally{saving=false;$('save').disabled=false;}
};
$('provider').onclick=()=>settings.provider().catch(e=>$('status').textContent=e.message);

let navAppearance,navSelected=0;
function defaultNavigation(){return {VisualStyle:'colorful',Background:'#f8fafc',Preset:'light',Accent:'#0f766e',HighlightColor:'#b8780a',SelectionBackground:'#ddf3ed',SelectionForeground:'#115e59',RowPadding:8,Indent:20,MaxLines:2,MaxLevel:9,IncludeDocumentTitle:false,InferTypography:true,Levels:Array.from({length:9},(_,i)=>({Font:'Microsoft YaHei UI',Size:i===0?15:13,Bold:i===0,Color:i===0?'#1e293b':'#475569'}))};}
function saveLevel(){if(!navAppearance)return;const size=Number($('navSize').value);if(!Number.isFinite(size)||size<9||size>32||!$('navFont').value.trim())throw Error('请填写字体名称，字号应为 9–32。');navAppearance.Levels[navSelected]={Font:$('navFont').value.trim(),Size:size,Bold:$('navBold').checked,Color:$('navColor').value};navAppearance.VisualStyle=$('navVisualStyle').value;navAppearance.Background=$('navBackground').value;for(const [id,key] of [['navHighlight','HighlightColor'],['navAccent','Accent'],['navSelectedBg','SelectionBackground'],['navSelectedFg','SelectionForeground']])navAppearance[key]=$(id).value;for(const [id,key,min,max] of [['navPadding','RowPadding',3,16],['navIndent','Indent',12,32],['navLines','MaxLines',1,4],['navMaxLevel','MaxLevel',1,9]]){const n=Number($(id).value);if(!Number.isInteger(n)||n<min||n>max)throw Error('请填写有效的间距、行数和级数。');navAppearance[key]=n;}navAppearance.IncludeDocumentTitle=$('navIncludeTitle').checked;navAppearance.InferTypography=$('navTypography').checked;}
function showLevel(){const s=navAppearance.Levels[navSelected];$('navFont').value=s.Font;$('navSize').value=s.Size;$('navBold').checked=s.Bold;$('navColor').value=s.Color;previewNavigation();}
function previewNavigation(){$('highlightPreview').style.borderColor=navAppearance.HighlightColor;$('highlightPreview').style.backgroundColor='color-mix(in srgb, '+navAppearance.HighlightColor+' 35%, white)';const professional=navAppearance.VisualStyle==='acrobat',box=$('navPreview');for(const id of ['navSize','navBold','navColor','navBackground','navAccent','navSelectedBg','navSelectedFg','navPadding','navIndent','navPreset'])document.getElementById(id).disabled=professional;box.replaceChildren();box.style.border=professional?'0':'1px solid #e2e8e4';box.style.borderRadius=professional?'0':'9px';box.style.background=professional?'#f5f5f5':navAppearance.Background;navAppearance.Levels.forEach((saved,i)=>{const s=professional?{...saved,Size:13,Bold:false,Color:'#4b4b4b'}:saved;const row=document.createElement('div');row.textContent=i===0?'第一章  文档结构':i===1?'1.1  Introduction':`${i+1} 级标题 · Heading ${i+1}`;row.style.cssText=`margin-left:${Math.min(i,4)*12}px`;row.style.fontFamily=s.Font;row.style.fontSize=s.Size+'px';row.style.fontWeight=s.Bold?'700':'400';row.style.color=s.Color;row.style.padding=`${professional?5:navAppearance.RowPadding}px 10px`;row.style.borderRadius=professional?'0':'8px';row.style.marginLeft=`${Math.min(i,4)*(professional?18:navAppearance.Indent)}px`;if(i===1){row.style.background=professional?'#e1efff':navAppearance.SelectionBackground;row.style.color=professional?'#2c2c2c':navAppearance.SelectionForeground;}box.append(row);});}
function loadNavigation(value){navAppearance={...defaultNavigation(),...value};for(const [id,key] of [['navVisualStyle','VisualStyle'],['navBackground','Background'],['navPreset','Preset'],['navHighlight','HighlightColor'],['navAccent','Accent'],['navSelectedBg','SelectionBackground'],['navSelectedFg','SelectionForeground'],['navPadding','RowPadding'],['navIndent','Indent'],['navLines','MaxLines'],['navMaxLevel','MaxLevel']])$(id).value=navAppearance[key];$('navIncludeTitle').checked=navAppearance.IncludeDocumentTitle;$('navTypography').checked=navAppearance.InferTypography;showLevel();}
for(let i=0;i<9;i++){const option=document.createElement('option');option.value=i;option.textContent=`第 ${i+1} 级`;$('navLevel').append(option);}
$('navLevel').onchange=()=>{try{saveLevel();navSelected=Number($('navLevel').value);showLevel();}catch(e){$('navLevel').value=navSelected;$('status').textContent=e.message;}};
for(const id of ['navVisualStyle','navFont','navSize','navBold','navColor','navBackground','navHighlight','navAccent','navSelectedBg','navSelectedFg','navPadding','navIndent','navLines','navMaxLevel','navIncludeTitle','navTypography'])$(id).oninput=()=>{try{saveLevel();previewNavigation();}catch(e){$('status').textContent=e.message;}};
$('navReset').onclick=()=>loadNavigation(defaultNavigation());

$('navPreset').onchange=()=>{const preset=$('navPreset').value,a=defaultNavigation();a.Preset=preset;if(preset==='paper'){a.Background='#faf7f0';a.Accent='#895b35';a.SelectionBackground='#f1e4ce';a.SelectionForeground='#68411f';a.Levels.forEach((s,i)=>s.Color=i===0?'#493a2b':'#665745');}if(preset==='dark'){a.Background='#192333';a.Accent='#5ee0c2';a.SelectionBackground='#254b49';a.SelectionForeground='#d1fff3';a.Levels.forEach((s,i)=>s.Color=i===0?'#edf2f7':'#bac8d9');}loadNavigation(a);};

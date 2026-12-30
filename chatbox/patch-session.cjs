// Auditable seams in Chatbox 1.20.3. Each replacement must match exactly once.
// See docs/CHATBOX-RECOVERY.md for the TypeScript source locations and policy.
const fs=require('node:fs'),path=require('node:path');
function apply(patch,append){
  const renderer='dist/renderer/js/index.TlLbGKvw.js';
  const edit=(source,target)=>patch(renderer,source,target);
  append(renderer,'\n'+fs.readFileSync(path.join(__dirname,'agent-session.js'),'utf8'));
  // UpdateQueue formerly left scheduled=true and never settled its callers
  // if its initial read rejected. Keep the queue usable after a failed read.
  edit('async flush(){if(this.state===null&&(typeof this.initial=="function"?this.state=await this.initial():this.state=this.initial),this.q.length===0)',
    'async flush(){if(this.state===null)try{this.state=typeof this.initial=="function"?await this.initial():this.initial}catch(e){const failed=this.q.splice(0);this.scheduled=!1;for(const item of failed)item.reject(e);return}if(this.q.length===0)');
  // A session row and its sidebar index are separate writes. A retry after
  // an ambiguous sidebar update must not append the same message twice.
  edit('async function insertMessage(eu,uu,au){await updateSessionWithMessages(eu,tu=>{if(!tu)',
    'async function insertMessage(eu,uu,au){await updateSessionWithMessages(eu,tu=>{if(tu&&uu.id&&(tu.messages.some(m=>m.id===uu.id)||tu.threads?.some(t=>t.messages.some(m=>m.id===uu.id))))return tu;if(!tu)');
  edit('await insertMessage(au.id,uu)}async function insertMessageAfter',
    'await pagepilotSession.local(()=>insertMessage(au.id,uu))}async function insertMessageAfter');
  edit('await insertMessage(eu,uu,au))}async function modifyMessage',
    'await pagepilotSession.local(()=>insertMessage(eu,uu,au)))}async function modifyMessage');
  edit('uu.onUserMessageReady?.();const{newUserMsg:ou,needGenerating:iu}=uu',
    'const{newUserMsg:ou,needGenerating:iu}=uu');
  edit('await insertMessage$1(eu,ou);const lu=settingsStore.getState().getSettings(),cu=isPro(),mu=await getRemoteConfig();',
    'await insertMessage$1(eu,ou);uu.onUserMessageReady?.();const lu=settingsStore.getState().getSettings(),cu=isPro(),mu=await Promise.resolve().then(()=>getRemoteConfig()).catch(()=>({}));');
  edit('try{const Eu=await createModel(nu);if(su&&platform.type==="web"',
    'try{const Eu=await pagepilotSession.local(()=>createModel(nu));if(su&&platform.type==="web"');
  // Keep preflight reads retryable. Never retry the generation as a unit.
  edit('async function generate(eu,uu,au){const tu=await getSession(eu),nu=await getSessionSettings(eu);if(!(!tu||!nu)){',
    'async function generate(eu,uu,au){let tu,nu;const setup=fn=>pagepilotSession.setup(fn,uu,(m,f)=>persistStreamingMessage(eu,m,{refreshCounting:f}),m=>updateStreamingCache(eu,m));await setup(async()=>{tu=await pagepilotSession.local(()=>getSession(eu));nu=await pagepilotSession.local(()=>getSessionSettings(eu));if(tu&&!nu)throw Error("无法读取当前聊天的模型设置。")});if(tu&&nu){');
  edit('await orchestrateGeneration(eu,uu,au);return}await orchestratePictureGeneration',
    'await setup(()=>orchestrateGeneration(eu,uu,au));return}await orchestratePictureGeneration');
  edit('async function orchestrateGeneration(eu,uu,au){const tu=await getSession(eu),nu=await getSessionSettings(eu),ou=settingsStore.getState().getSettings(),iu=await platform.getConfig();',
    'async function orchestrateGeneration(eu,uu,au){const tu=await pagepilotSession.local(()=>getSession(eu)),nu=await pagepilotSession.local(()=>getSessionSettings(eu)),ou=settingsStore.getState().getSettings(),iu=await pagepilotSession.local(()=>platform.getConfig());');
  edit('uu=await initializeTargetMessage(uu,nu,ou,tu.type),await persistStreamingMessage(eu,uu);const du=findTargetMessageIndex(tu,uu.id);if(!du)return;const{messages:Eu,index:pu}=du,xu=new AbortController;try{const gu=await createModelDependencies(),Du=await createModel(nu,gu),',
    'const du=findTargetMessageIndex(tu,uu.id);if(!du)return;const{messages:Eu,index:pu}=du,xu=new AbortController,ppWriter=pagepilotSession.writer((m,f)=>persistStreamingMessage(eu,m,{refreshCounting:f}),m=>updateStreamingCache(eu,m));try{uu={...await pagepilotSession.local(()=>initializeTargetMessage(uu,nu,ou,tu.type),xu.signal),cancel:()=>xu.abort()};updateStreamingCache(eu,uu);await ppWriter.save(uu);const gu=await pagepilotSession.local(()=>createModelDependencies(),xu.signal),Du=await pagepilotSession.local(()=>createModel(nu,gu),xu.signal),');
  edit('Cu=createAttachmentResolver();let ku=await buildContext(Eu.slice(0,pu),',
    'Cu=pagepilotSession.resolver({read:key=>storage$1.getBlob(key)});let ku=await buildContext(Eu.slice(0,pu),');
  const ocr='const yu=[];if(!Du.isSupportVision()&&ku.some(Ju=>Ju.contentParts.some($u=>$u.type==="image"&&!$u.ocrResult))){const Ju=getOCRModel(ou,iu,gu);if(!Ju)throw ChatboxAIAPIError.fromCodeName("model_not_support_image_2","model_not_support_image_2");try{await ocrImagesInMessages(ku,Ju.model)}catch($u){throw new OCRError(Ju.providerName,$u instanceof Error?$u:new Error(§${$u}§))}yu.push({type:"info",text:t$I("Current model {{modelName}} does not support image input, using OCR to process images",{modelName:Du.modelId})})}'.replaceAll('§','\x60').replace('\\$','$');
  edit(ocr,'const yu=[],ppVision=pagepilotAgent.visionAllowed(Du,{settings:nu,global:ou});ku=ku.map(m=>({...m}));pagepilotSession.reportMissing(ku,Cu,yu);await pagepilotSession.images(ku,ppVision,()=>getOCRModel(ou,iu,gu),ocrImagesInMessages,yu,xu.signal);');
  edit('await applyLegacyToolFallback({model:Du,promptMsgs:ku,knowledgeBase:fu,webBrowsing:Iu,signal:xu.signal});ku=Fu;',
    'await pagepilotSession.fallback({model:Du,promptMsgs:ku,knowledgeBase:fu,webBrowsing:Iu,signal:xu.signal},applyLegacyToolFallback,yu);ku=Fu;');
  edit('await convertToModelMessages(Su,{modelSupportVision:Du.isSupportVision(),preserveReasoning:',
    'await convertToModelMessages(Su,{modelSupportVision:ppVision,preserveReasoning:');
  edit('const ou=await resolveImageData(nu.storageKey,au);return ou?{type:"image",image:ou.base64Data,mediaType:ou.mediaType}:null',
    'const ou=await resolveImageData(nu.storageKey,au);return ou?{type:"image",image:ou.base64Data,mediaType:ou.mediaType}:{type:"text",text:"[Image could not be loaded. Report the gap, do not infer visual facts.]"}');
  edit('for await(const Ju of Tu){const $u=await processStreamChunk(Ju,Lu,Pu);',
    'for await(const Ju of pagepilotSession.files(Tu,Pu.onFileReceived,xu.signal)){const $u=await processStreamChunk(Ju,Lu,Pu);');
  edit('const lu=await au.onFileReceived(eu.file.mediaType,eu.file.base64);',
    'const lu=eu.pagepilotFileKey??await au.onFileReceived(eu.file.mediaType,eu.file.base64);');
  edit('qu?persistStreamingMessage(eu,uu):updateStreamingCache(eu,uu),qu&&(mu=Date.now())',
    'updateStreamingCache(eu,uu),qu&&(ppWriter.save(uu),mu=Date.now())');
  edit('usage:Lu.usage},await persistStreamingMessage(eu,uu,{refreshCounting:!0})}catch(gu){if(xu.signal.aborted){uu={...uu,generating:!1,cancel:void 0,status:[]},await persistStreamingMessage(eu,uu,{refreshCounting:!0});return}uu=handleGenerationError(gu,uu,nu),await persistStreamingMessage(eu,uu,{refreshCounting:!0})}',
    'usage:Lu.usage},await ppWriter.save(uu,true)}catch(gu){if(xu.signal.aborted){uu={...uu,generating:!1,cancel:void 0,status:[]}}else if(Eu.slice(0,pu).findLast(m=>m.role==="user")?.pagepilotWorkspace){const msg="本轮已暂停。"+pagepilotSession.clean(gu);uu={...uu,generating:false,cancel:void 0,status:[],contentParts:[...uu.contentParts,{type:"text",text:"\\n\\n"+msg}]}}else uu=handleGenerationError(gu,uu,nu);await ppWriter.save(uu,true)}');
}
module.exports={apply};

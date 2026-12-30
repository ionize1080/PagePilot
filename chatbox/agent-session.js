// Boundary around Chatbox 1.20.3. Native message persistence, projections,
// attachment reads, and provider/tool execution have different replay rules.
const pagepilotSession=(()=>{
  const clean=error=>pagepilotRecovery.clean(error);
  // Only pass idempotent local actions, never model or MCP execution here.
  async function local(work,signal){
    for(let i=0;;i++){
      signal?.throwIfAborted();
      try{return await work();}
      catch(error){
        signal?.throwIfAborted();
        if(i>=2||!pagepilotRecovery.transient(pagepilotRecovery.classify(error)))throw error;
        await new Promise(resolve=>setTimeout(resolve,120*(i+1)));
      }
    }
  }
  async function available(tools,needWord){
    const deadline=Date.now()+12000;
    for(;;){
      const missing=[];
      let current={};
      try{current=tools()||{};}catch{}
      if(!current.mcp__pagepilot_workspace__workspace_list)missing.push('工作区');
      if(needWord&&!current.mcp__pagepilot_word__pagepilot_context)missing.push('Word');
      if(!missing.length||Date.now()>=deadline)return missing;
      await new Promise(resolve=>setTimeout(resolve,200));
    }
  }
  // Keep timer flushes serialized with the final write. A missed interim
  // snapshot cannot fail the generator, nor win a race with a later snapshot.
  function writer(persist,cache){
    let tail=Promise.resolve(),latest,queued=false,warning;
    const write=async(msg,final)=>{
      try{await local(()=>persist(msg,final));warning=null;}
      catch(error){
        warning=clean(error);
        const status=final?'聊天记录未能写入本机，请在关闭窗口前复制本次回复。':'聊天记录暂存内存，稍后会再次尝试保存。';
        const last={...msg,contentParts:[...(msg.contentParts||[]),{type:'info',text:status+' '+warning}]};
        if(final){last.generating=false;last.cancel=undefined;last.status=[];}
        cache(last);
      }
    };
    function save(msg,final=false){
      if(final){
        latest=null;
        return tail=tail.then(()=>write(msg,true));
      }
      latest=msg;
      if(!queued){
        queued=true;
        tail=tail.then(()=>{
          const target=latest;latest=null;queued=false;
          return target?write(target,false):undefined;
        });
      }
      return tail;
    }
    return {save,get warning(){return warning;}};
  }
  function info(text){return {type:'info',text};}
  function note(messages,text){
    const user=messages.findLast(m=>m.role==='user');
    if(user)user.contentParts=[...user.contentParts,{type:'text',text:'[PagePilot] '+text}];
  }
  async function images(messages,vision,getOCR,ocr,notes,signal){
    if(vision)return;
    const pending=[];
    for(const m of messages){
      m.contentParts=(m.contentParts||[]).map(p=>{
        if(p.type!=='image'||p.ocrResult)return p;
        const part={...p};pending.push(part);return part;
      });
    }
    if(!pending.length)return;
    let engine;
    try{engine=getOCR()?.model;}catch{}
    let failed=0,next=0;
    // Existing explicitly configured OCR path only. Never switch AI providers
    // on failure or let one missing blob invalidate other pages.
    async function run(){
      while(next<pending.length){
        signal.throwIfAborted();
        const part=pending[next++];
        if(engine){
          try{await ocr([{role:'user',contentParts:[part]}],engine);}
          catch{signal.throwIfAborted();}
        }
        if(!part.ocrResult?.trim()){
          failed++;
          part.ocrResult='[Image unavailable. No verified OCR. Do not infer its contents.]';
        }
      }
    }
    await Promise.all(Array.from({length:Math.min(3,pending.length)},run));
    const summary='文字模型 · 图片 '+pending.length+' 张，OCR 读取 '+(pending.length-failed)+' 张'+(failed?'，'+failed+' 张无法识别。':'。');
    notes.push(info(summary));
    if(failed)note(messages,summary+'仅使用可验证的文字。可检查工作区是否有文字层或其他已授权来源，缺失的图像内容须说明。');
  }
  async function fallback(options,legacy,notes){
    try{return await legacy(options);}
    catch(error){
      options.signal.throwIfAborted();
      const text='辅助检索失败，已保留当前对话。'+clean(error);
      notes.push(info(text));note(options.promptMsgs,text+' 未获取到的资料不能作为依据。请尝试其他已授权来源或说明缺口。');
      return {promptMsgs:options.promptMsgs};
    }
  }
  function resolver(original){
    const missing=new Set();
    return {missing,async read(key){
      let value;
      try{value=await local(()=>original.read(key));}catch{}
      if(value==null){missing.add(key);return null;}
      return value;
    }};
  }
  function reportMissing(messages,resolver,notes){
    const missing=resolver.missing.size+messages.reduce((n,m)=>n+[...(m.files||[]),...(m.links||[])].filter(a=>!a.storageKey).length,0);
    if(missing){
      const text=missing+' 个附件或链接未读到。请按需检查已授权的工作区，未读资料不得当作已查证。';
      notes.push(info(text));note(messages,text);
    }
    const user=messages.findLast(m=>m.role==='user');
    if(user?.pagepilotMissing?.length){
      const text=user.pagepilotMissing.join('、')+' 服务暂时不可用。可处理其他部分，使用 agent_tools 检查服务是否已恢复，不能声称已执行未连接的工具。';
      notes.push(info(text));note(messages,text);
    }
  }
  async function* files(stream,store,signal){
    for await(const chunk of stream){
      if(chunk.type!=='file'||!chunk.file?.mediaType?.startsWith('image/')||!chunk.file.base64){yield chunk;continue;}
      try{
        const key=await local(()=>store(chunk.file.mediaType,chunk.file.base64),signal);
        yield {...chunk,pagepilotFileKey:key};
      }catch(e){
        signal.throwIfAborted();
        yield {type:'text-delta',text:'\n\n[附件保存失败，已保留其余回复。'+clean(e)+']\n'};
      }
    }
  }
  // A deleted session is never recreated here. If setup fails before the SDK
  // starts, clear the spinner on this exact message and keep it editable.
  async function setup(work,msg,store,cache){
    try{return await work();}
    catch(error){
      const reason='无法启动本轮回复。'+clean(error);
      await writer(store,cache).save({...msg,cancel:undefined,generating:false,status:[],
        contentParts:[...(msg.contentParts||[]),info(reason)],error:reason},true);
    }
  }
  return {local,available,writer,images,fallback,resolver,reportMissing,files,setup,info,clean};
})();

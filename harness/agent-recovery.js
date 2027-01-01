// Failure boundaries for a single run. Classification never grants permission
// to execute a tool. Only callers holding a replay-safe operation opt in.
const pagepilotRecovery=(()=>{
  const advice={
    busy:'文件暂时被占用。稍后只重试该项，可先处理其他来源。',
    io:'本地读写中断。核对文件和已保存的片段，暂时跳过失效的来源。不要重放未经确认的写入。',
    network:'连接暂时中断。先核对已完成项，避免重复操作。',
    throttle:'服务繁忙或限流，稍后再试。不要并发重发同一请求。',
    access:'权限、密钥或配额不足。不要绕过授权，继续处理可访问的来源。',
    source:'来源不可用。重新列出父目录并核对编号，不要猜测路径或替换原件。',
    changed:'文档、授权或版本已变化。重新读取核对，不沿用旧定位或混用版本。',
    format:'格式或内容无法解析。换用兼容的只读工具或缩小范围，仍失败则标记缺口。',
    vision:'当前模型不能查看图片。只使用可验证的文字层，明确列出仍需识别的页码。',
    input:'核对工具参数、文件编号、工作表名称和范围，再采用不同参数或工具。',
    space:'本机存储空间不足。保留原件和已有结果，不自动删除文件。',
    uncertain:'写入结果未确认。不要重复提交，先只读核对目标和回执。',
    canceled:'操作已取消或未批准，不要重复发起。',
    unknown:'核查目标和上次结果。换一种可验证的方法，保留失败项并继续独立工作。'
  };
  function clean(error){
    return String(error?.message||error||'操作失败').slice(0,1500)
      .replace(/(?:Bearer\s+|(?:api[_-]?key|authorization)\s*[:=]\s*)\S+|sk-[\w-]{8,}/ig,'[已隐藏]')
      .replace(/(https?:\/\/[^\s?#]+)[?#]\S+/gi,'$1').replace(/\s+/g,' ').slice(0,360);
  }
  // Accept only the managed Word bridge's complete error frame. A marker
  // in a document, quoted exception, other tool or prose is not a receipt.
  function wordRejection(error,name){
    const msg=String(error?.message||error);
    const prefix="Error calling tool '"+name+"': ";
    const frame=msg.startsWith(prefix)?msg.slice(prefix.length):msg;
    if(/^pagepilot_object_(?:edit|create)$/.test(name)&&/^\[PP_NO_COMMIT\] WORD_STYLE@[a-z][a-z_]{0,31}$/.test(frame))return 'STYLE';
    if(name==='word_live_replace_text'){
      const find=/^\[PP_NO_COMMIT\] WORD_(FIND_INPUT|TRACKING)$/.exec(frame);
      if(find)return find[1];
    }
    if(name==='word_live_save'){
      const save=/^\[PP_NO_COMMIT\] WORD_(SAVE_PATH|FILE_INVALID|FILE_EXISTS)$/.exec(frame);
      if(save)return save[1];
    }
    if(name==='merge_documents'){
      const file=/^\[PP_NO_COMMIT\] WORD_(FILE_(?:INVALID|CHANGED|BUSY|TRACKED|EXISTS|COMPLEX|LIMIT))$/.exec(frame);
      if(file)return file[1];
    }
    if(name==='track_replace'||name==='search_and_replace'){
      const file=/^\[PP_NO_COMMIT\] WORD_(FILE_(?:INVALID|CHANGED|BUSY|TRACKED|MISS|COMPLEX|LIMIT))$/.exec(frame);
      if(file)return file[1];
    }
    if(name==='pagepilot_replace_batch'){
      const item=/^\[PP_NO_COMMIT\] WORD_(AMBIGUOUS|UNSUPPORTED|OVERLAP|INVALID)@([1-9]|[12]\d|3[0-2])$/.exec(frame);
      if(item)return item[1];
    }
    return /^\[PP_NO_COMMIT\] WORD_(CHANGED|DENIED|INVALID|UNSUPPORTED|OVERLAP|AMBIGUOUS|ROLLED_BACK|LINKED|OBJECT_INVALID|STALE_HANDLE|PROTECTED|UNDO_BUSY|ARGUMENTS|PREFLIGHT)$/.exec(
      frame)?.[1];
  }
  function classify(error){
    const list=[];
    for(let e=error;e&&list.length<5&&!list.includes(e);e=e.cause||e.lastError||e.originalError)list.push(e);
    const msg=list.map(e=>[e.name,e.code,clean(e)].join(' ')).join(' ');
    const code=Number(list.map(e=>e.statusCode??e.status??e.response?.status).find(c=>Number.isInteger(Number(c)))||
      msg.match(/(?:HTTP(?: status)?|status(?: code)?|ApiError)[\s:=(]+([45]\d\d)\b/i)?.[1]);
    if(/\[PP_NO_COMMIT\] WORD_(FILE_|SAVE_PATH|FIND_INPUT|TRACKING)/.test(msg))return 'input';
    if(/\[PP_NO_COMMIT\] WORD_DENIED|User denied this operation/i.test(msg))return 'canceled';
    if(/\[PP_NO_COMMIT\] WORD_(CHANGED|STALE_HANDLE)|Document or selection changed during approval/i.test(msg))return 'changed';
    if(/\[PP_NO_COMMIT\] WORD_(INVALID|UNSUPPORTED|OVERLAP|AMBIGUOUS|ROLLED_BACK|LINKED|OBJECT_INVALID|PROTECTED|UNDO_BUSY|ARGUMENTS|PREFLIGHT)/.test(msg))return 'input';
    if(/AbortError|epipe.*cancel|cancelled by user|拒绝操作|未批准|取消操作|已取消/i.test(msg))return 'canceled';
    if([401,402,403].includes(code)||/quota.*exceed|insufficient[_ ](?:balance|quota)|invalid.api.key|额度不足|余额不足|超出配额|授权不足/i.test(msg))return 'access';
    if(/ENOSPC|disk (?:is )?full|磁盘空间/i.test(msg))return 'space';
    if(/\bEIO\b|I\/O (?:device )?error|input\/output error|WinError 1117\b|设备错误|磁盘读写失败/i.test(msg))return 'io';
    if(/版本.*(?:不一致|变化|失效)|文档已切换|工作区.*变|快照.*变|revision mismatch|stale.revision|source has changed/i.test(msg))return 'changed';
    if(/视觉模型|不支持视觉|不支持图片|vision unavailable|image input.*unsupported/i.test(msg))return 'vision';
    if([429,503,529].includes(code)||/rate.limit|too many requests|overloaded|限流|服务繁忙/i.test(msg))return 'throttle';
    if(/EBUSY|EAGAIN|ETXTBSY|SQLITE_BUSY|database (?:table )?is locked|sharing violation|WinError (32|33)\b|file.+in use|used by another process|RPC_E_CALL_REJECTED|RPC_E_SERVERCALL_RETRYLATER|0x80010(?:001|10a)|-2147418111|-2147417846|另一个程序|被占用|正由其他|暂时锁定|应用程序正忙/i.test(msg))return 'busy';
    if(/[Ee](?:ACCES|PERM)\b|permission denied|access denied|拒绝访问|无权|权限不足|未授权/i.test(msg))return 'access';
    if(/ENOENT|FileNotFound|no such file|找不到文件|路径不存在|文件不存在|找不到资料|文件已移除/i.test(msg))return 'source';
    if([408,425,500,502,504].includes(code)||/ECONN(?:RESET|REFUSED|ABORTED)|EPIPE|ENETUNREACH|EAI_AGAIN|ETIMEDOUT|UND_ERR_|socket hang up|timed? ?out|network error|NetworkError|fetch failed|failed to fetch|connection (?:closed|lost|reset)|broken pipe|disconnected|premature close|超时|连接已关闭|连接断开|流提前结束|网络连接失败|本地缓存进程已退出/i.test(msg))return 'network';
    if(/BadZipFile|not a zip|corrupt|encrypted|password|加密|密码保护|损坏|无法解析|不支持.*格式/i.test(msg))return 'format';
    if([400,422].includes(code)||/invalid|参数|validation|range|工作表|字段|应为|无效|必须|must be\b|not found|不存在|未找到|本批次未保存|unavailable tool/i.test(msg))return 'input';
    return 'unknown';
  }
  const transient=type=>['network','throttle','busy','io'].includes(type);
  function delayFor(error,type,attempt,now=Date.now()){
    const h=error?.responseHeaders||error?.headers||error?.response?.headers;
    const get=k=>h?.get?.(k)??h?.[k]??h?.[k==='retry-after'?'Retry-After':'Retry-After-Ms'];
    const ms=get('retry-after-ms'), seconds=get('retry-after');
    const suggested=ms!=null?Number(ms):seconds!=null?(Number.isFinite(Number(seconds))?Number(seconds)*1000:Date.parse(seconds)-now):0;
    const base=type==='busy'?160:type==='throttle'?1500:550;
    return Math.ceil(Math.max((base*(2**attempt))*(.85+Math.random()*.3),Number.isFinite(suggested)?suggested:0));
  }
  function sleep(ms,signal){
    signal.throwIfAborted();
    return new Promise((resolve,reject)=>{
      const stop=()=>{clearTimeout(timer);reject(signal.reason);};
      const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve();},ms);
      signal.addEventListener('abort',stop,{once:true});
    });
  }
  function create(run,wait=sleep){
    const {state,signal}=run;
    const summary=state.recovery||={retries:0,recovered:0,exhausted:0,events:[]};
    const circuit={until:0,outages:0};
    let retries=0;
    function note(scope,type,outcome,ms=0){
      const event={step:state.steps+1,scope:String(scope).slice(0,60),type,outcome,ms};
      if(outcome==='retry')summary.retries++;
      if(outcome==='recovered')summary.recovered++;
      if(outcome==='exhausted')summary.exhausted++;
      summary.events.push(event);
      if(summary.events.length>32)summary.events.shift();
      run.update(0);
    }
    // All workers share a cooldown. Quota and login failures are terminal
    // for a worker wave so a bad credential cannot generate hundreds of calls.
    async function ready(scope){
      signal.throwIfAborted();
      if(run.fatal)throw run.fatal;
      if(scope==='worker'&&(circuit.outages>=3||circuit.until-Date.now()>30000))
        throw Error('服务连续不可用，保留未完成项，稍后按原批次编号继续。');
      const delay=circuit.until-Date.now();
      if(delay>30000)throw Error('服务限流要求等待较长时间，已保留进度。');
      if(delay>0)await wait(delay,signal);
      signal.throwIfAborted();
    }
    async function retry(error,scope,attempt,provider=false){
      signal.throwIfAborted();
      if(run.fatal)return false;
      const type=classify(error);
      if(provider&&type==='access')circuit.outages=3;
      if(!transient(type))return false;
      const ms=delayFor(error,type,attempt);
      if(provider&&type==='throttle')circuit.until=Math.max(circuit.until,Date.now()+ms);
      if(attempt>=2||ms>30000||retries>=32||(scope==='worker'&&circuit.outages>=3)){
        if(provider)circuit.outages++;
        note(scope,type,'exhausted');
        return false;
      }
      retries++;
      note(scope,type,'retry',ms);
      await wait(ms,signal);
      signal.throwIfAborted();
      return !run.fatal;
    }
    function success(scope,attempt,provider=false){
      if(provider)circuit.outages=0;
      if(attempt)note(scope,'ok','recovered');
    }
    // This function must never receive a Word write, approval, publication,
    // arbitrary external MCP action or mutable Excel operation.
    async function safe(scope,work,provider=false){
      let attempt=0;
      for(;;){
        signal.throwIfAborted();
        if(provider)await ready(scope);
        try{
          const value=await work();
          success(scope,attempt,provider);
          return value;
        }catch(error){
          if(!await retry(error,scope,attempt,provider))throw error;
          attempt++;
        }
      }
    }
    return {safe,retry,success,ready,note};
  }
  function hint(error,pending=false,tool=''){
    const type=pending?'uncertain':classify(error);
    const alias=clean(error).match(/unavailable tool ['"]mcp__pagepilot_(?:word|workspace)__(agent_\w+)['"]/i);
    if(!pending&&alias){
      const local=alias[1].match(/^agent_(?:tools|note|memory|tasks|batch|research|publish|insert)(?:_|$)/)?.[0].replace(/_$/,'');
      return {type,message:'工具名无效',next:'在当前清单核对 '+(local||'agent_tools')+'，本地 agent 工具没有 MCP 前缀。检查参数类型和写入状态后再调用。'};
    }
    const message=clean(error),name=tool.split('__').at(-1);
    const code=!pending&&wordRejection(error,name);
    if(code){
      if(name==='word_live_save'&&['SAVE_PATH','FILE_INVALID','FILE_EXISTS'].includes(code))
        return {type:'input',message:'文档未保存。请用 save_as 指定有权写入的新文件绝对路径，避免覆盖已有文件。'};
      if(name==='merge_documents'){
        const detail={FILE_BUSY:'原文件被占用或目标不可写',FILE_CHANGED:'审批后来源已改变',
          FILE_COMPLEX:'节设置、外链或文档结构无法无损合并',FILE_TRACKED:'文件受保护',
          FILE_LIMIT:'合并超出文件或大小限制',FILE_INVALID:'需要有效且不重复的 DOCX 源文件和目标目录',
          FILE_EXISTS:'目标文件已存在，已保留原件',ARGUMENTS:'请检查来源列表和输出路径'};
        if(detail[code])return {type:'input',message:detail[code]+'，本次未写入。',next:'先核对已有结果，禁止覆盖或重复合并。只合并已关闭的 DOCX 文件。'};
      }
      if(name==='track_replace'||name==='search_and_replace'){
        const detail={FILE_CHANGED:'审批期间原件改变',FILE_INVALID:'原件、路径或格式不支持',
          FILE_BUSY:'文件被占用或不可写',FILE_TRACKED:'文档已启用修订，需要保留修订',
          FILE_MISS:'找不到原文',FILE_COMPLEX:'仅在复杂结构中找到原文',FILE_LIMIT:'替换超出安全限额',
          ARGUMENTS:'原文为空、参数无效或替换前后相同',PROTECTED:'文档受保护'};
        if(detail[code])return {type,message:detail[code]+'，未写入。',next:'重新核对来源、范围及文档状态，保留保护和修订。先完成其他独立部分。'};
      }
      if(code==='STYLE')return {type:'input',message:'此对象不支持样式属性 '+message.split('@').at(-1)+'，未提交。',next:'核对 schema.drawing.style 和当前对象，只对支持的属性重拟操作。'};
      if(['INVALID','UNSUPPORTED'].includes(code)){
        const reason={
          word_live_insert_paragraphs:'追加用 position=end 且省略定位参数。前插或后插用从 0 开始的段号或唯一目标文字。省略 filename。每项一段，样式可用 Normal、Heading 1–9、Title、Subtitle 或 Caption。',
          word_live_format_text:'请用从 1 开始的 start_paragraph 或字符范围 start/end。标题样式只能用于表外正文。内置样式可用 Heading 1–9、标题 1–9 或 Normal，自定义样式必须使用当前文档中的准确名称。',
          word_live_add_table:'检查 rows、cols 和二维 data 的大小，position 用 end、start 或表格外的字符偏移。autofit 用 window、content 或 fixed。',
          word_live_format_table:'重新读取表格，核对从 1 开始的表号、行列及样式。合并表避免指定整列宽度。',
          pagepilot_table_layout:'核对物理单元格、标题行数和公式目标。公式只写入空单元格。',
          pagepilot_text_layout:'只传指定项。悬挂用负 first_line，左缩进另传 left_indent。缩进用 ch 或 cm，段距用 line 或 pt，行距用 1.5x 或 exact 20pt。',
          pagepilot_export_pdf:'导出失败，请检查数据目录的写权限及 Word PDF 支持。'
        }[name];
        if(reason)return {type:'input',message:'未写入。'+reason,next:'核对目标，继续可独立处理的部分。'};
      }
      const header=name==='pagepilot_remove_header_lines';
      const object=name==='pagepilot_object_edit'||name==='pagepilot_object_create';
      const reason={
        STALE_HANDLE:'对象句柄已失效。请重新枚举，勿沿用旧句柄。',
        FIND_INPUT:'Word 原生查找需要非空原文，每段查找或替换最多 255 个 UTF-16 单位，不能含单元格标记等控制符。可改用精确段落定位。',
        TRACKING:'保留修订设置。请核对唯一位置，按需使用 track_changes=true 和 replace_all=false 逐处修改，不重复处理已修订的原文。',
        UNDO_BUSY:'Word 正在执行其他撤销组。本次未写入，待其他操作完成后核对。',
        PROTECTED:'文档只读或受保护。保留保护状态，继续可读部分。',
        LINKED:'页眉或页脚链接范围不符。不可扩大到用户未指定的节或擅自取消链接。',
        ARGUMENTS:'参数与工具定义不符，尚未提交。检查工具定义、必填字段和类型。',
        OBJECT_INVALID:'对象、范围或属性不适用。用 pagepilot_objects 的 schema 和实际对象属性核对。合并表格按 cell 枚举，避免依赖行列编号。',
        PREFLIGHT:'Word 预检未通过，尚未写入。检查文档状态和目标对象。',
        CHANGED:'审批时文档或定位已变化，本次未写入。',
        DENIED:'用户未批准，本次未写入。没有新指令不得再次请求或换工具写入。',
        INVALID:header?'目标边框不存在或格式有误。复制最新的 target 对象。':'本批未写入。每批 1–32 处，使用不同的非空原文和替换文本，每项最多 512 字符。',
        UNSUPPORTED:header?'目标不可改。跳过表内段落、控件、修订、保护或自动更新样式。':'本批未写入。仅支持可编辑、无修订的普通正文段落，避开表格、域和控件。',
        OVERLAP:header?'目标边框重复，请去重。':'本批未写入。目标重叠，请合并同一段的相关改动。',
        AMBIGUOUS:'本批未写入。原文缺失或不唯一，请带上相邻文字再定位。',
        ROLLED_BACK:'本批未完成，已核实回滚。请先检查文档。'
      }[code];
      const item=name==='pagepilot_replace_batch'&&message.match(/@(\d+)$/)?.[1];
      return {type,message:(item?'第 '+item+' 项有误。':'')+reason,next:code==='DENIED'?advice.canceled:
        '本次没有写入。'+(header?'重新读取 pagepilot_header_lines，核对 area、整组节和 revision。':
         object?'用 pagepilot_objects 重新定位和核对。':'检查最新 pagepilot_context 和已完成项。')+
        '缩小到可独立完成的部分，修正后按原审批规则提交。暂时跳过受阻项，继续其他工作，最后说明缺口。'};
    }
    let next=advice[type];
    if(!pending&&['input','source','format','unknown'].includes(type)){
      if(type==='format')
        next+=' 若属于损坏、缺失或加密的原件，检查其他已授权材料、签署版本或备份，交叉验证并注明缺口。避免对同一原件反复切换同类解析工具。';
      else if(name==='workspace_analyze')
        next+=' 检查实际表头，metrics 每项都需要 op 和已有的 column，包括计数。只需要回读时用 workspace_excel_read，避免新建重复底稿。';
      else if(/^workspace_excel/.test(name))
        next+=' 先用 workspace_excel_info 检查文件版本与工作表，再用 workspace_excel_read 小范围核对名称、维度和公式。若整批未保存，修正失败的那一项再提交。';
      else if(name==='agent_publish'||name==='agent_batch'||name==='agent_tasks')
        next+=' 用 agent_memory 查询 jobs 或 batch:名称 的未完成项。只补齐缺项，必要时用新批次和 from_batch 修正范围。';
      else if(/^workspace_/.test(name))
        next+=' 用 workspace_list 或 workspace_find 核实目录和编号，改用 outline、search 或更小的分页。勿猜测连续编号。';
      else if(/^pagepilot_/.test(name))
        next+=' 核实 pagepilot_capabilities 和 pagepilot_context，必要时重新定位。先验证先前写入，勿重复修改。';
    }
    return {type,message,next};
  }
  // Distinguish a provider stop from task completion. Keep only bounded
  // signatures, never full transcripts or private reasoning in the controller.
  function continuation(run){
    const s=run.state;
    let empty=0,repairs=0,interrupted=0,lastProgress='',failed=[],tails=[];
    const record=(type,outcome)=>run.recovery.note('continuation',type,outcome);
    function reset(){
      empty=repairs=interrupted=0;lastProgress='';failed=[];tails=[];
    }
    function observe(errors){
      const progress=[s.segments,s.outputs.length,s.jobs.reduce((n,j)=>n+j.count,0),
        s.actions.filter(a=>a.status==='saved'||a.status==='completed').length].join('/');
      if(progress!==lastProgress){repairs=0;lastProgress=progress;}
      failed=errors.slice(-5);
      empty=0;tails=[];
    }
    function decide({reason,text,measured,media=false,interruption=false,unpaired=false}){
      const halt=message=>({pause:message});
      if(s.pending)return halt(advice.uncertain);
      if(['content-filter','content_filter','safety','blocked','refusal'].includes(reason))
        return halt('服务商限制了本轮输出。已保留进度，未自动重发。');
      if(['cancelled','canceled','abort','aborted'].includes(reason))return halt(advice.canceled);
      if(interruption&&interrupted++>=2)return halt('输出多次中断，已保留当前内容。');
      const body=(text||'').trim();
      if(body&&!unpaired&&(reason==='length'||interruption)){
        const tail=body.slice(-240);
        if(tails.includes(tail))return halt('后续输出与先前内容重复，已暂停以避免重复生成。');
        tails=[...tails.slice(-7),tail];empty=0;
        record('length','continue');
        return {next:'Continue exactly where the last response ended. Do not repeat any text, already applied actions or unconfirmed writes. Use one short section at a time. Save verified sections and assemble them using local tools. For complex work checkpoint each subtotal or section before proceeding.'};
      }
      if(unpaired||(!body&&!media&&(measured||['length','error','tool-calls'].includes(reason)))){
        if(++empty>2)return halt('连续未收到可用正文或完整工具回执。已保留进度。');
        record('incomplete','redirect');
        return {drop:true,next:unpaired?
          'The previous tool exchange was incomplete. Its result is not verified. Inspect existing receipts with agent_memory index. Never resend edits or assume success. Use a smaller, valid read-only call or a different method.':
          'The previous step produced no usable answer. Work on ONE small unit now, not a full plan. '+
          (empty===1?'Make one short read-only call or checkpoint ONE verified subtotal in memory. For linear diagrams use pagepilot_object_create flowchart with labels instead of calculating coordinates. ':
          'Give a concise partial result based on available evidence and identify the unresolved step. ')+
          'Avoid repeating the previous request. No edits may be replayed.'};
      }
      const unfinished=s.jobs.filter(j=>j.status!=='done');
      const openPlan=(s.planItems||[]).filter(p=>p.status==='pending'||p.status==='in_progress');
      const stale=!!s.planStale&&!!s.planItems?.length;
      const prohibited=['canceled','access','uncertain','space','changed','vision','throttle'];
      const retryable=failed.length&&failed.some(f=>!prohibited.includes(f.type));
      const open=unfinished.filter(j=>j.status!=='blocked'||!prohibited.includes(classify(j.error)));
      if(measured&&!media&&(open.length||openPlan.length||stale||retryable)&&!failed.some(f=>prohibited.includes(f.type))&&repairs<(open.length||openPlan.length||stale?2:1)){
        // Give the coordinator a chance to correct its plan. It may choose a
        // different tool, report a real limitation or ask a necessary question.
        repairs++;
        record(openPlan.length&&!open.length?'plan-verify':'unfinished','redirect');
        return {next:'Before ending, review the unresolved work. '+(open.length?
          open.length+' delegated items unfinished. Inspect agent_memory jobs or batch:name. Resume only missing work and recheck coverage. ':'')+
          (openPlan.length?openPlan.length+' planned milestone(s) still open ('+openPlan.slice(0,4).map(p=>p.id+':'+p.title).join('; ')+'). Complete them or update their status via agent_plan with verified evidence or explicit block reason. ':'')+
          (stale?'The user revised the goal. Reconcile existing milestones with agent_plan and preserve previous evidence. ':'')+
          (!open.length&&!openPlan.length&&!stale?'The preceding tool operation failed. Consult its result and consider a different valid method. ':'')+
          'Continue authorized independent work if feasible. Never repeat a refused or uncertain edit, bypass a permission, or guess missing data. If blocked or intentionally superseded, give the concrete gap without repeating your previous answer.',review:true};
      }
      if(unfinished.length)return halt(unfinished.length+' 个子任务未完成，请在长任务面板复核。');
      if(stale)return halt('计划尚未按新目标核对，请检查后继续。');
      if(openPlan.length)return halt('仍有 '+openPlan.length+' 个计划步骤未完成，请核对后继续。');
      const blocked=(s.planItems||[]).filter(p=>p.status==='blocked');
      if(blocked.length)return halt(blocked.length+' 个计划步骤受阻。'+(blocked[0].evidence||'').slice(0,150));
      if(['error','length','tool-calls'].includes(reason))return halt('本轮输出不完整，已保留进度。');
      return {};
    }
    return {decide,reset,observe};
  }
  // Preserve the exact SDK messages if the stream disconnects after the
  // step callback and before the final finish event. Never fabricate pairs.
  function completeStep(step){
    const messages=step?.response?.messages;
    if(!Array.isArray(messages)||step.finishReason!=='tool-calls')return false;
    const calls=new Map(),seen=new Set();
    for(const m of messages)for(const p of Array.isArray(m.content)?m.content:[]){
      if(p.type==='tool-call'){
        if(m.role!=='assistant'||!p.toolCallId||!p.toolName||calls.has(p.toolCallId))return false;
        calls.set(p.toolCallId,p.toolName);
      }
      if(p.type==='tool-result'){
        if(m.role!=='tool'||!calls.has(p.toolCallId)||calls.get(p.toolCallId)!==p.toolName||!p.output||seen.has(p.toolCallId))return false;
        seen.add(p.toolCallId);
      }
    }
    return calls.size>0&&calls.size===seen.size;
  }
  return {create,clean,classify,transient,wordRejection,hint,completeStep,delayFor,continuation};
})();

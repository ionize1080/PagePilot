// Tool registry for one chat run. The original MCP executors, including their
// approval and backup checks, remain the only way to change a Word document.
const pagepilotAgentTools = (() => {
  const { clip, encode } = pagepilotContextBudget;
  const { payload, register, card, create } = pagepilotResearch;
  const word = 'mcp__pagepilot_word__', files = 'mcp__pagepilot_workspace__';
  const label = name => name.split('__').at(-1);
  // Some compatible providers attach an MCP namespace to a local call.
  // The SDK will validate the unchanged arguments against the actual tool.
  // No edits, publications, jobs, or remote tools are eligible for repair.
  async function repair({toolCall,tools}){
    const original=toolCall.toolName;
    if(typeof original!=='string'||tools[original])return null;
    if(reads.has(original)){
      const target=(original.startsWith('workspace_')?files:word)+original;
      if(Object.hasOwn(tools,target))return {...toolCall,toolName:target};
    }
    if(!/^mcp__pagepilot_(?:workspace|word)__agent_(?:memory|note|plan|tools)$/.test(original))return null;
    const toolName=label(original);
    if(tools[original]||!Object.hasOwn(tools,toolName))return null;
    return {...toolCall,toolName};
  }
  // Parameter order can change across retries. Keep array order for actions.
  const fingerprint = data => JSON.stringify(data, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k,v[k]])) : v);
  const reads = new Set([...pagepilotReadOnly,'workspace_list','workspace_find','workspace_read','workspace_read_batch','workspace_outline',
    'workspace_search','workspace_grep','workspace_view','workspace_excel_read','workspace_excel_info']);
  const composition=new Set(['word_live_format_text','word_live_add_table','word_live_format_table','word_live_insert_paragraphs',
    'pagepilot_table_layout','pagepilot_text_layout','pagepilot_export_pdf']);
  const core = ['workspace_list','workspace_find','workspace_grep','pagepilot_capabilities','pagepilot_context','workspace_read',
    'workspace_read_batch','workspace_search','workspace_view','pagepilot_view','workspace_outline','workspace_excel_info',
    'workspace_excel_read','pagepilot_objects','pagepilot_replace_batch','pagepilot_object_edit','workspace_excel_edit','workspace_analyze',
    'pagepilot_object_create','pagepilot_table_layout','pagepilot_text_layout','pagepilot_export_pdf','word_live_add_table','word_live_format_table','pagepilot_selection','pagepilot_header_lines','pagepilot_remove_header_lines','pagepilot_read_embedded','pagepilot_set_navigation','word_live_insert_paragraphs','word_live_get_text'];
  function condense(value, name) {
    if (name !== 'pagepilot_capabilities' || !Array.isArray(value?.tools)) return value;
    const groups = [];
    for (const t of value.tools) {
      let group = groups.find(g => g.status === t.status && g.guidance === t.guidance);
      if (!group) groups.push(group = { status: t.status, guidance: t.guidance, names: [] });
      group.names.push(t.name);
    }
    return { ...value, tools: groups, hint: 'Call agent_tools to enable any missing tool by name.' };
  }
  function registry(run, tools, z) {
    const { state, budget, save, signal, generate, count, update, hasVision } = run;
    let light=run.lightStart;
    const requested = new Set(), observed=new Map(),rejected=new Map();
    // Exact, versioned parser failures only. Do not memoize locks, permission
    // decisions, I/O faults, searches with different arguments, or any write.
    function fileFailure(source,name,error){
      if(!source||pagepilotRecovery.classify(error)!=='format')return;
      const item=source.parseFailure||={attempts:0,methods:[],revision:source.revision};
      item.attempts++;
      if(!item.methods.includes(name))item.methods.push(name);
      item.message=clip(pagepilotRecovery.clean(error),125);
      if(source.status==='unread'){source.status='blocked';source.error=item.message;}
    }
    function recordRead(name,args){
      if(!reads.has(name))return;
      const key=fingerprint([name,args]);
      const n=(observed.get(key)||0)+1;
      observed.set(key,n);
      if(observed.size>256)observed.delete(observed.keys().next().value);
      if(n>=2){
        const item=state.sources.find(f=>f.id===args.file_id);
        state.duplicateRead={step:state.steps+1,tool:name,source:item?.ref||args.sheet||args.key,count:n};
      }
    }
    const deniedRefs=new Map();
    // Never try an OS path as an opaque workspace identifier, including nested
    // imports, batches or write tools. Authorization is a desktop UI action.
    function refsOf(a){
      return [a.file_id,a.directory_id,...(Array.isArray(a.requests)?a.requests.map(x=>x?.file_id):[]),
        ...(Array.isArray(a.actions)?a.actions.flatMap(x=>[x?.file_id,x?.source_file_id]):[])].filter(x=>typeof x==='string'&&x);
    }
    function refuseMissing(args){
      if(!refsOf(args).some(x=>/^(?:[a-z]:[\\/]|[\\/]{1,2}|file:)/i.test(x.trim())||(deniedRefs.get(x)||0)>=2))return;
      run.accessBlocked=true;
      throw Error('文件未授权。只使用工作区已列出的编号。请通过工作区添加文件，不要改用其他接口或写入文档说明。');
    }
    function recordDenial(args,error){
      if(!/文件已移除或未授权|文件未授权|未授权的文件/.test(String(error?.message||error)))return;
      run.accessBlocked=true;
      for(const key of refsOf(args))deniedRefs.set(key,(deniedRefs.get(key)||0)+1);
    }
    const originals = Object.keys(tools).sort();
    const scheduler=pagepilotScheduler.create({signal,onShare:()=>{
      state.meter.sharedReads=(state.meter.sharedReads||0)+1;
    }});
    const {serial}=scheduler;
    run.boundWord=async()=>{
      const doc=await run.identity();
      if(!doc||doc.id!==run.doc?.id||doc.path!==run.doc?.path){
        run.emptyRanges.clear();run.inspected=false;run.wordAway=true;
        throw Error('当前 Word 文档已切换。可继续处理资料，切回原文档并重新读取正文后再编辑。');
      }
      return doc;
    };
    // Shared by direct calls and isolated workers. Only replay reads from
    // our own inventory. Preserve the binding and check it before each try.
    function readOnly(name, work) {
      if(!reads.has(name))return work();
      return run.recovery.safe(name,async()=>{
        if(!name.startsWith('workspace_'))await run.boundWord();
        const value=await work();
        if(value?.isError)payload(value);
        return value;
      });
    }
    async function invoke(name, args, options) {
      signal.throwIfAborted();
      const tool = tools[(name.startsWith('workspace_') ? files : word) + name];
      if (!tool?.execute) throw Error('未连接工具 ' + name);
      return readOnly(name,()=>tool.execute(args, options || { toolCallId: crypto.randomUUID(), messages: [], abortSignal: signal }));
    }
    // A single admission gate for the shared research + jobs pool. Drain all
    // outstanding segment commits before checking the next group of 96.
    const inFlight = new Set();
    let requests=0, gate;
    async function slot(work) {
      signal.throwIfAborted();
      if (run.fatal) throw run.fatal;
      if (requests >= 96) {
        gate ||= Promise.allSettled([...inFlight]).then(()=>run.handoff('readers')).then(()=>{
          requests=0; gate=null;
        });
        await gate;
        signal.throwIfAborted();
      }
      requests++;
      state.workerCalls++;
      const item=Promise.resolve().then(work);
      inFlight.add(item);
      try { return await item; } finally { inFlight.delete(item); }
    }
    const shared = {invoke, pool:pagepilotResearch.readers(Math.max(1,count)),
      slot, readBatch:!!tools[files+'workspace_read_batch']?.execute,
      maxChars: Math.max(512, Math.min(9000, Math.floor(budget.window * .36))) };
    const research = count ? create({ state, count, signal, generate, save, update, hasVision, waiting:run.waiting, ...shared }) : null;
    const jobs=pagepilotJobs.create(run,shared);
    run.verifyWord=async()=>{
      const rev=state.wordCursor?.revision;
      if(!rev)return;
      const current=await run.boundWord();
      if(!current || current.id!==state.documentId || current.path!==state.document)
        throw Error('Word 文档已切换或重新打开，旧快照已失效。请重新读取正文后开始新任务。');
      const check=payload(await invoke('pagepilot_context',{start:1,count:1,max_chars:128,expected_revision:rev}));
      if(check?.document?.revision!==rev)throw Error('Word 快照已变化，不能接续旧游标。');
    };
    // Refresh only a small page after a proven pre-dispatch rejection. No
    // write is retried here. A new model step has to inspect and submit it.
    run.refreshWord=async()=>{
      const review=state.wordReview;
      if(!review||review.at!==state.steps-1||!tools[word+'pagepilot_context']?.execute)return;
      try{
        const page=result('pagepilot_context',await invoke('pagepilot_context',{start:review.first,count:3,max_chars:1200}));
        if(!state.wordReview){
          run.wordReadAt=undefined;
          run.recovery.note('word.context','changed','refreshed');
          return page.document;
        }
      }catch(error){
        signal.throwIfAborted();
        run.recovery.note('word.context',pagepilotRecovery.classify(error),'recheck');
      }
    };
    function result(name, raw, args={}) {
      const value0=payload(raw);
      if(name.startsWith('workspace_')){
        for(const item of name==='workspace_read_batch'?value0?.results||[]:[value0]){
          if(!item?.file_id || item.skipped)continue;
          const source=state.sources.find(f=>f.id===item.file_id);
          if(item.error){fileFailure(source,name,item.error);continue;}
          if(source&&source.revision===item.revision){
            source.used=true;
            if(source.parseFailure&&item.units?.length){
              if(source.error===source.parseFailure.message){source.error='';source.status='sampled';}
              delete source.parseFailure;
            }
            if(source.status==='unread')source.status='sampled';
            if(item.units?.length&&!item.units.some(u=>u.location?.startsWith('embedded image '))&&
               (name==='workspace_read'||name==='workspace_read_batch')){
              // An end cursor proves coverage only after a contiguous read
              // starting at the first unit, against the same source revision.
              const first=item.units[0],expected=source.textNext||{start:1,offset:0};
              if(!source.fullText&&first.unit===expected.start&&(first.offset||0)===(expected.offset||0)&&
                 !item.units.some(u=>u.visual||u.sampleOnly)){
                source.textNext=item.next;
                source.fullText=item.next===null&&item.units.at(-1).complete===true;
              }
            }
            if(item.units?.length)source.sampled={from:item.units[0].location,to:item.units.at(-1).location,
              next:item.next,excerpt:clip(item.units.map(u=>u.text).join('\n'),340)};
          }
        }
      }
      const media = raw?.content?.filter?.(p => /image/.test(p.type));
      if (media?.length) {
        if(!hasVision)throw Error('当前模型不支持视觉，图片未进入对话。');
        // Internal workers call the native executor directly and count their
        // images on commit. This path covers the coordinator's own views.
        state.images += media.length;
        const viewSource=state.sources.find(f=>f.id===value0?.file_id);
        state.views=[...(state.views||[]),{step:state.steps+1,name:viewSource?.name||value0?.name||value0?.document,ref:viewSource?.ref,
          page:value0?.page,asset:value0?.asset,region:value0?.region,tool:name}].slice(-24);
        return {...raw,content:raw.content.map(p=>{
          if(p.type!=='text'||!value0||typeof value0!=='object')return p;
          return {...p,text:encode({...value0,file_id:viewSource?.ref||value0.file_id,
            retention:'Images may leave the prompt at a checkpoint. For longer work, call agent_note to record exact observations and source. Reopen a region only for unresolved details.'})};
        })};
      }
      let value = value0;
      if (['workspace_list','workspace_find'].includes(name)) value = register(state, value,name==='workspace_list'?args.directory_id:undefined);
      if (name==='workspace_grep' && Array.isArray(value?.hits)) {
        // Hits are excerpts, never proof a whole file was read. Bind their
        // canonical revisions to F refs so subsequent reads and resume verify them.
        const entries=value.hits.map(h=>({id:h.file_id,revision:h.revision,name:h.name,kind:'file',supported:true}));
        const refs=register(state,{entries}).entries;
        const byRef=new Map(state.sources.map(f=>[f.ref,f]));
        value={...value,hits:value.hits.map((hit,i)=>{
          const file=byRef.get(refs[i].ref);
          if(!file)return hit;
          file.used=true;
          if(file.status==='unread')file.status='sampled';
          file.sampled={from:hit.location,to:hit.location,excerpt:clip(hit.snippet||'',260)};
          return {...hit,file_id:file.ref};
        })};
      }
      if (name === 'workspace_excel_info') {
        state.excel = { version: value.version, modern: value.modern_functions };
        for (const n of ['workspace_excel_read','workspace_excel_edit']) if (tools[files+n]) requested.add(files+n);
      }
      if (name === 'workspace_excel_read' || name === 'workspace_excel_edit') {
        if(!state.excel&&tools[files+'workspace_excel_info'])requested.add(files+'workspace_excel_info');
        for (const sample of name === 'workspace_excel_read' ? [value] : value?.verified || []) {
          if (!sample?.sheet || !sample?.returned_range) continue;
          const source = state.sources.find(f => f.id === value.file_id);
          if (source?.status === 'unread') source.status = 'sampled';
          const literals = sample.values?.flat().filter(v => typeof v === 'string' && v.startsWith('=')).length || 0;
          if (literals) sample.warning = 'Values beginning with "=" are TEXT, not calculated numbers. Use op=formula to calculate, then verify the new version.';
          state.cells.push({ file_id: value.file_id, name: value.name || source?.name, sheet: sample.sheet, range: sample.returned_range,
            formulas: sample.formulas?.length || 0, literals,
            revision: value.revision, preview: clip(encode(sample.values), 700), errors: sample.errors?.length || 0 });
        }
        state.cells = state.cells.slice(-32);
      }
      if (name === 'pagepilot_context'&&value?.document) {
        const d=value.document;
        if(d.path&&d.path!==run.doc?.path)throw Error('返回的 Word 文档和绑定不一致。');
        if(d.revision&&d.path===run.doc?.path&&d.paragraphs?.length){
          if(run.wordAway){run.wordAway=false;run.wordReadAt=state.steps;}
          run.wordCheckDue=false;
        }
        if(state.wordReview&&state.steps>state.wordReview.at&&d.path===run.doc?.path&&d.revision&&d.paragraphs?.length){
          delete state.wordReview;
          // Calls already queued alongside a model-requested read cannot
          // have seen that read. Automatic refresh is between SDK steps.
          run.wordReadAt=state.steps;
        }
        run.inspected=true;
        state.wordCursor={revision:d.revision,total:d.totalParagraphs,first:d.paragraphs?.[0]?.index,
          last:d.paragraphs?.at(-1)?.index,more:d.truncated,nextStart:d.nextStart,nextOffset:d.nextOffset||0};
      }
      if (name === 'pagepilot_capabilities') run.capabilities = true;
      if(name.startsWith('workspace_')&&reads.has(name)&&value&&typeof value==='object'){
        const project=item=>{
          const src=item?.file_id&&state.sources.find(f=>f.id===item.file_id);
          return src?{...item,file_id:src.ref}:item;
        };
        if(Array.isArray(value.results)){
          value={...value,results:value.results.map(project)};
          if(name==='workspace_read_batch'){
            const unfinished=value.results.filter(r=>r?.next||r?.error||r?.skipped)
              .map(r=>({file_id:r.file_id,...(r.next||{blocked:!!r.error,skipped:!!r.skipped})}));
            if(unfinished.length)value={partial_read:unfinished,
              guidance:'Partial evidence. For complete-file tasks follow every remaining cursor before calculating or claiming coverage. Mark unreadable sources as gaps.',...value};
          }
        }
        value=project(value);
      }
      return condense(value, name);
    }
    function resolveSource(args) {
      // Only the catalog for this chat can resolve an alias. A similarly
      // named file from another directory or an invented ID is never guessed.
      if (!args?.file_id || typeof args.file_id !== 'string') return args;
      if (typeof args.revision === 'string') {
        const { revision, ...rest } = args;
        if (rest.expected_revision && rest.expected_revision !== revision) throw Error('两个来源版本不一致，请重新列出文件。');
        args = { ...rest, expected_revision: revision };
      }
      const id = args.file_id;
      const published=state.outputs.find(d=>d.ref===id||d.file_id===id);
      if(published)return {...args,file_id:published.file_id,expected_revision:args.expected_revision||published.revision};
      const receipt = state.actions.find(a => a.status === 'saved' && a.file_id?.startsWith('results:') &&
        (a.file_id === id || a.name === id || a.paper_ref === id));
      if (receipt) return { ...args, file_id: receipt.file_id, expected_revision: args.expected_revision || receipt.revision };
      const source = state.sources.find(s => s.id === id || s.ref === id || s.id === id + ':');
      if (!source) return args;
      return { ...args, file_id: source.id, expected_revision: args.expected_revision || source.revision };
    }
    function mergeSource(value) {
      if(typeof value!=='string'||/^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(value))return value;
      const path=value.replaceAll('\\','/').toLowerCase();
      if(path.startsWith('ppref:')||path.split('/').includes('..'))throw Error('请使用当前工作区的 F 编号或完整 DOCX 文件路径。');
      const matches=state.sources.filter(f=>{
        if(f.ref===value||f.id===value)return true;
        const parent=state.folders?.find(g=>g.ref===f.origin);
        return f.name?.toLowerCase()===path||parent&&(parent.name+'/'+f.name).toLowerCase()===path;
      });
      if(!matches.length&&!state.sources.length&&/\.docx$/i.test(path))return value;
      if(matches.length!==1||!matches[0].revision||!/\.docx$/i.test(matches[0].name))
        throw Error('请先用 workspace_list 列出源目录，再按顺序指定唯一的 DOCX 文件编号（如 F1、F2）。');
      const source=matches[0];
      source.used=true;
      return 'ppref:'+state.workspace+':'+source.revision+':'+source.id;
    }
    async function execute(key, args, options, sections) {
      signal.throwIfAborted();
      const name = label(key);
      if(!hasVision&&(name==='workspace_view'||name==='pagepilot_view'||name==='pagepilot_read_embedded'&&args.operation==='view'))
        throw Error('当前模型不支持视觉，未读取图片。请使用文字工具或切换视觉模型。');
      if (key.startsWith(files)) {
        if (args.workspace_id != null && args.workspace_id !== state.workspace)
          throw Error('工作区不匹配。省略 workspace_id，工具将使用当前对话已绑定的资料库。');
        args={...args,workspace_id:state.workspace};
        refuseMissing(args);
        if((name==='workspace_find'||name==='workspace_grep')&&typeof args.extensions==='string'){
          let list;
          try{list=JSON.parse(args.extensions);}catch{}
          if(Array.isArray(list)&&list.every(v=>typeof v==='string'))args.extensions=list;
        }
        if((name==='workspace_list'||name==='workspace_grep') && args.directory_id)
          args={...args,directory_id:pagepilotResearch.directory(state,args.directory_id)};
        args = resolveSource(args);
        if (name === 'workspace_read_batch' && Array.isArray(args.requests))
          args = { ...args, requests: args.requests.map(resolveSource) };
        if (name === 'workspace_excel_edit' && Array.isArray(args.actions)) {
          args = { ...args, actions: args.actions.map(a => {
            if (a?.op !== 'import_range') return a;
            if (a.file_id && a.source_file_id && a.file_id !== a.source_file_id) throw Error('导入来源不一致，请指定一个 file_id。');
            return resolveSource({ ...a, file_id: a.file_id || a.source_file_id });
          }) };
        }
      }
      if (key.startsWith(word)) {
        const doc = await run.boundWord();
        if(name==='merge_documents'&&Array.isArray(args.source_filenames))
          args={...args,source_filenames:args.source_filenames.map(mergeSource)};
        if(run.wordCheckDue&&name!=='pagepilot_context'){
          await run.verifyWord();
          run.wordCheckDue=false;
        }
        // Some OpenAI-compatible streams encode the no-argument call as
        // an empty string which the pinned SDK parses as {raw:""}.
        if (name === 'pagepilot_capabilities') args = {};
        if (name === 'pagepilot_context'){
          if(args.raw===''&&Object.keys(args).length===1)args={};
          args=Object.fromEntries(Object.entries(args).filter(([,v])=>v!=null));
          // Some models pass the document hint from adjacent Word tools.
          // Only remove a redundant hint for the bound document, never redirect.
          if(Object.hasOwn(args,'document')){
            const {document,...rest}=args;
            if(!document || (document!==doc.path&&document!==doc.name))
              throw Error('请求的文档与当前 Word 绑定不一致，请核对当前文档。');
            args=rest;
          }
          const pos=state.wordCursor;
          if(args.start===0&&!args.offset)args.start=1;
          if((args.start!=null&&(!Number.isInteger(args.start)||args.start<1))||
              (args.offset!=null&&(!Number.isInteger(args.offset)||args.offset<0)))
            throw Error('段号 start 从 1 开始，offset 从 0 开始。请用上次返回的 nextStart、nextOffset。');
          args={...args,count:Math.max(1,Math.min(80,args.count||40)),max_chars:Math.max(128,Math.min(60000,args.max_chars||12000,Math.max(512,Math.floor(budget.window*.28))))};
          if(pos?.more&&pos.revision&&args.start===pos.nextStart&&(args.start>1||args.offset)){
            args.expected_revision ||= pos.revision;
            args.offset ??=pos.nextOffset;
          }
        }
      }
      signal.throwIfAborted();
      if (reads.has(name)){
        const source=key.startsWith(files)&&args.file_id&&state.sources.find(f=>f.id===args.file_id);
        const id=source?.revision&&args.expected_revision===source.revision?fingerprint([key,args]):'';
        if(id&&source.parseFailure?.revision===source.revision&&rejected.has(id))
          throw Error('同一版本、相同参数已解析失败。'+rejected.get(id)+' 请换用独立来源、校验过的副本或其他格式，明确报告原件缺口。');
        const traceCtx=run.pipeline?.beforeTool({tool:key,args,readOnly:true});
        let value;
        try{
          const dispatch=()=>readOnly(name,()=>tools[key].execute(args,options));
          const share=id&&/^workspace_(read|search|outline)$/.test(name)?id:'';
          value=key.startsWith(files)?await scheduler.read(share,dispatch,raw=>result(name,raw,args)):
            result(name,await dispatch(),args);
        }
        catch(error){
          if(traceCtx)run.pipeline?.afterTool({...traceCtx,error});
          if(key.startsWith(files))recordDenial(args,error);
          if(id&&id.length<3000&&pagepilotRecovery.classify(error)==='format'){
            fileFailure(source,name,error);
            rejected.set(id,source.parseFailure.message);
            if(rejected.size>128)rejected.delete(rejected.keys().next().value);
          }
          throw error;
        }
        if(traceCtx)run.pipeline?.afterTool({...traceCtx,result:value});
        if(name==='workspace_list'&&args.directory_id){
          const archive=state.sources.find(f=>f.archive&&f.id===args.directory_id);
          if(archive){
            archive.used=true;
            if(archive.status==='unread')archive.status='sampled';
            archive.archivePage={listed:value.entries?.length,next:value.next_cursor,skipped:value.skipped};
          }
        }
        recordRead(name,args);
        if(state.duplicateRead?.step===state.steps+1&&state.duplicateRead.tool===name&&
            value&&typeof value==='object'&&!Array.isArray(value)&&!value.content)
          return {...value,pagepilot_repeat:'Already read this range. Use the result or try another range. Do not restart a completed task.'};
        return value;
      }
      await run.settleInbox();
      if(run.decisionBarrier?.())throw Error('请先核对本步的选择结果再修改。');
      if(run.waiting())throw Error('收到新要求，尚未执行此次修改。请先更新计划。');
      if (state.pending) throw Error('上一次写入结果不明。先检查目标文件，再明确开始新任务，不能自动重放。');
      if(key.startsWith(word)){
        if(run.deniedWord)throw Error('用户未批准本轮 Word 写入，不能换工具重复请求。');
        if(run.wordAway||state.wordReview||run.wordReadAt===state.steps)
          throw Error('文档版本已变化，本次未写入。先用 pagepilot_context 重新读取，再核对目标。');
      }
      if (run.resumed && key.startsWith(word) && !run.inspected)
        throw Error('恢复后必须先重新读取 pagepilot_context 并核对已写入内容。');
      const signature = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(fingerprint([key,args])))),
        b => b.toString(16).padStart(2,'0')).join('');
      const inPlace=key===word+'word_live_save'&&!args.save_as;
      const duplicate=state.actions.findLast(a=>a.signature===signature&&!a.status.startsWith('error'));
      if(duplicate){
        // A confirmed save only covers that version. Require a fresh dirty
        // flag on the same open document. Save As and lost receipts stay locked.
        if(!inPlace||duplicate.verified!==true||duplicate.status!=='saved'||(await run.boundWord()).saved!==false){
          if(inPlace)state.blockedSaveStep=state.steps;
          throw Error('本任务已调用过相同的写入，请先核对文件，不能自动重放。');
        }
      }
      const record = { name, step: state.steps, sections, signature, status: 'pending' };
      if (key.startsWith(word)) run.emptyRanges.clear();
      state.pending = record;
      try {
        await save();
        signal.throwIfAborted();
        if(run.responding())await run.settleInbox();
        if(run.fatal)throw run.fatal;
        if(key.startsWith(word))await run.boundWord();
        signal.throwIfAborted();
        if(run.decisionBarrier?.()||run.waiting()||run.responding())throw Error('目标有变化。修改尚未提交，请重新核对。');
      } catch(error) {
        // Still before dispatch. There is no ambiguous remote write here.
        state.pending=null;
        await save();
        throw error;
      }
      const traceCtx=run.pipeline?.beforeTool({tool:key,args,readOnly:false});
      let value;
      try {
        const response = await tools[key].execute(args, options);
        value = result(name, response);
        if(key.startsWith(word)){
          if(typeof value?.result==='string'){
            try{value=JSON.parse(value.result);}catch{}
          }
          if(composition.has(name)&&
             !(value?.status==='completed'&&value.verified===true&&value.operation===name&&Number.isSafeInteger(value.count)&&value.count>0))
            throw Error('[PP_UNCONFIRMED] 缺少对应操作的已核验回执。');
          if(value?.status==='recovery_required'||value?.error&&!value?.rollbackVerified||value?.success===false)
            throw Error('[PP_UNCONFIRMED] Word 未确认修改结果，请核对文档和备份。');
          if(['pagepilot_replace_batch','pagepilot_remove_header_lines'].includes(name)&&
             (value?.status!=='completed'||value.count!==(name==='pagepilot_replace_batch'?args.replacements:args.targets)?.length))
            throw Error('[PP_UNCONFIRMED] Word 未返回完整的批量修改回执。');
          if(name==='word_live_save'&&value?.status!=='exported'){
            const current=await run.identity();
            const rebound=!inPlace&&value?.verified===true&&value?.id===run.doc?.id&&
              current?.path===value?.path&&value?.saved_as?.toLowerCase()===current?.path?.toLowerCase();
            if(value?.success!==true||!current||current.id!==run.doc?.id||current.saved!==true||
                (inPlace?current.path!==run.doc.path:!rebound))
              throw Error('[PP_UNCONFIRMED] Word 未确认保存当前文档，请先核对。');
            if(rebound){
              run.doc=current;
              state.document=current.path;
              state.lastWordRead=undefined;
            }
            value={...value,status:'saved',saved:true,verified:true};
            record.verified=true;
            state.wordSave={step:state.steps,saved:true};
          }else if(/^(word_live_|pagepilot_)/.test(name)&&!['word_live_save','pagepilot_export_pdf','pagepilot_set_navigation'].includes(name)){
            state.wordEdited=true;
            if(state.wordSave)state.wordSave.saved=false;
            if(state.wordSave&&value&&typeof value==='object'&&!Array.isArray(value))
              value={...value,save_check:'An earlier save does not cover new edits. If the user requested a saved document, call word_live_save again after the last change and check saved.'};
          }
        }
        record.status = value?.status || (value?.saved === true ? 'saved' : 'returned; verify result');
        if(name==='merge_documents'&&value?.operation===name&&value?.verified===true&&value?.saved===true)
          Object.assign(record,{name,filename:value.filename,count:value.count,verified:true});
        if (value?.file_id) Object.assign(record, { file_id: value.file_id, name: value.name || name, revision: value.revision });
        if(record.status==='saved'&&record.file_id?.startsWith('results:')){
          state.lastPaper=(state.lastPaper||0)+1;
          record.paper_ref='W'+state.lastPaper;
          value={...value,paper_ref:record.paper_ref,
            next_step:'Read back with workspace_excel_read file_id='+record.paper_ref+' and the exact sheet and range. workspace_analyze creates another file, never use it just to verify.'};
        }
        if (sections && value?.status === 'completed') {
          for (const key of sections) {
            const note = state.notes.find(n => n.key === key);
            if (note) note.inserted = true;
          }
        }
        if(key.startsWith(word)){
          state.wordCursor=null;run.emptyRanges.clear();run.inspected=false;
          if(value?.revision&&composition.has(name))record.revision=value.revision;
          if(name==='pagepilot_replace_batch'||name==='pagepilot_remove_header_lines')record.count=value.count;
          if(name==='word_live_replace_text'&&value?.success===true&&value.replacements>0){
            record.count=value.replacements;record.status='completed';
          }
        }
        if(traceCtx)run.pipeline?.afterTool({...traceCtx,result:value});
      } catch (error) {
        if(traceCtx)run.pipeline?.afterTool({...traceCtx,error});
        // A lost response does not prove the edit failed. Keep the durable
        // pending receipt intact and prevent subsequent writes in this run.
        if(key.startsWith(files))recordDenial(args,error);
        const message=String(error?.message||error);
        const phase=(name==='workspace_analyze'||name==='workspace_excel_edit')&&key===files+name?
          new RegExp("^(?:Error calling tool '"+name+"':\\s*)?\\[PP_(NO_COMMIT|UNCONFIRMED)\\]").exec(message)?.[1]:null;
        const rejection=key===word+name&&pagepilotRecovery.wordRejection(error,name);
        if(!signal.aborted&&rejection){
          record.status=rejection==='DENIED'?'denied':'error; not applied';
          record.reason=rejection;
          state.wordCursor=null;run.inspected=false;run.emptyRanges.clear();
          if(rejection==='DENIED')run.deniedWord=true;
          // Invalid composition arguments fail at validation, before any
          // mutation. Preserve genuine revision barriers and rollback checks.
          else if(!(name==='word_live_save'&&['SAVE_PATH','FILE_INVALID','FILE_EXISTS'].includes(rejection))&&
                  !['track_replace','search_and_replace','merge_documents'].includes(name)&&
                  !(composition.has(name)&&['INVALID','ARGUMENTS','UNSUPPORTED'].includes(rejection))){
            const failed=name==='pagepilot_replace_batch'&&Number(message.match(/@(\d+)$/)?.[1]);
            if(failed)record.item=failed;
            const start=args.replacements?.[(failed||1)-1]?.paragraph;
            state.wordReview={at:state.steps,first:Number.isSafeInteger(start)&&start>0?start:1};
          }
        }
        else if(!signal.aborted&&phase==='NO_COMMIT')record.status='error; not published';
        else if(!key.startsWith(word)&&!signal.aborted&&!phase&&!['network','throttle','busy','io','space','unknown'].includes(pagepilotRecovery.classify(error))&&
            !/disconnect|断开|EIO|I\/O error|failed to write|结果不明|PP_UNCONFIRMED/i.test(message))
          record.status='error; verify before retry';
        throw error;
      } finally {
        if (!signal.aborted && record.status !== 'pending') {
          state.actions.push(record);
          state.actions = state.actions.slice(-128);
          state.pending = null;
          await save();
        }
      }
      return value;
    }
    function memory({ key, offset = 0, chunk=0 }) {
      if(key==='plan'){
        const items=state.planItems||[];
        const metrics=typeof pagepilotPipeline!=='undefined'?pagepilotPipeline.planMetrics(items):{total:items.length};
        return {plan:state.plan,metrics,items};
      }
      if(key==='trace'){
        const list=(state.trace||[]).slice(offset,offset+24);
        return {total:(state.trace||[]).length,offset,engines:state.engines||{},events:list,
          next:offset+list.length<(state.trace||[]).length?offset+list.length:null};
      }
      if(key==='dialogue'){
        const list=state.dialogue||[];
        return {messages:list.slice(offset,offset+4).map(({text,intent,answer})=>({text,intent,answer})),
          next:offset+4<list.length?offset+4:null};
      }
      if(key==='updates'){
        const text=state.updates.filter(u=>!u.review).map(u=>u.text).join('\n\n'),end=offset+3000;
        return {text:text.slice(offset,end),next:end<text.length?end:null};
      }
      if(key==='jobs')return jobs.index(offset);
      if(key.startsWith('batch:'))return jobs.batchPage(key.slice(6),offset);
      if(key.startsWith('issues:'))return jobs.batchPage(key.slice(7),offset,true);
      if(key.startsWith('job:'))return jobs.memory(key.slice(4),chunk,offset);
      if (key === 'sources') return { count: state.sources.length, start: offset,
        folders:state.folders?.slice(offset,offset+20).map(f=>({directory_id:f.ref,name:f.name})),
        files: state.sources.slice(offset, offset + 20).map(({ref, name, status, next, error}) => ({ref, name, status, next, error})) };
      if (/^F\d+$/i.test(key)) {
        const item = state.sources.find(s => s.ref === key.toUpperCase());
        if (!item) throw Error('没有这个文件编号');
        return { ...card(item, offset), file_id: item.ref, focus: item.focus };
      }
      if (key === 'index') return { earlierPlan: state.plan, planItems:(state.planItems||[]).map(({id,title,status})=>({id,title,status})), notes: state.notes.map(n => ({ key: n.key, length: n.text.length, inserted: n.inserted })),
        actions: state.actions.slice(-6), cells: state.cells.slice(-2), logs: state.log.slice(-6),
        recovery: state.recovery?.events.slice(-6), results: budget.keys() };
      if (key === 'input' || /^R\d+$/.test(key)) return budget.read(key, offset);
      const note = state.notes.find(n => n.key === key);
      if(!note&&/^[DW]\d+$/i.test(key)){
        const ref=key.toUpperCase(),paper=ref[0]==='W';
        const record=paper?state.actions.find(a=>a.paper_ref===ref&&a.status==='saved'):state.outputs.find(d=>d.ref===ref);
        if(record)return {file_id:ref,name:record.name,revision:record.revision,characters:record.characters,
          readBackMatched:record.readBackMatched,audit:record.audit,next:paper?'workspace_excel_info / workspace_excel_read':'workspace_read'};
      }
      if(!note&&state.batches.some(b=>b.key===key)&&!state.jobs.some(j=>j.key===key))return jobs.batchPage(key,offset);
      if(!note&&state.jobs.some(j=>j.key===key)&&!state.batches.some(b=>b.key===key))return jobs.memory(key,chunk,offset);
      if (!note) throw Error('未找到记录，请先查看 index');
      const end = offset + Math.min(4000, Math.floor(budget.window / 13));
      return { key, offset, text: note.text.slice(offset, end),
        next: end < note.text.length ? end : null, inserted: note.inserted };
    }
    const local = {};
    const discoveryText = new Map();
    const add = (name, description, shape, execute) => {
      local[name] = { description, inputSchema: z.object(shape), execute: async (args, options) => {
        signal.throwIfAborted();
        const traceCtx=run.pipeline?.beforeTool({tool:name,args,readOnly:['agent_ask','agent_tools','agent_memory','agent_plan','agent_note','agent_research'].includes(name)});
        try{
          const res=await execute(args, options);
          if(traceCtx)run.pipeline?.afterTool({...traceCtx,result:res});
          return res;
        }catch(error){
          if(traceCtx)run.pipeline?.afterTool({...traceCtx,error});
          throw error;
        }
      } };
    };
    add('agent_tools', 'Find tools by EN/ZH intent, exact name, parameter or error. Enabled next step. Query a returned @ref for detail. Page tools with offset=next or guides with guide_offset=guides.next. guide_limit requests 1-5 summaries.',
      { query: z.string().min(1).max(140), offset: z.number().int().nonnegative().optional(),
        guide_offset:z.number().int().nonnegative().optional(),guide_limit:z.number().int().min(1).max(5).optional() },
      async ({ query, offset = 0, guide_offset, guide_limit }) => {
        const q = query.normalize("NFKC").toLowerCase().trim();
        // A managed MCP server may become ready after this turn was sent.
        // Install exactly the same scoped wrappers as the initial catalog.
        if(run.currentTools){
          const live=run.currentTools();
          for(const key of Object.keys(live).sort()){
            if(!(key.startsWith(files)||(run.doc&&key.startsWith(word)))||!live[key]?.execute)continue;
            if(!Object.hasOwn(tools,key)){
              tools[key]=live[key];originals.push(key);install(key,live[key]);
            }
          }
        }
        if(light){light=false;previous=null;}
        const available=[...originals,...Object.keys(local)].filter(n=>hasVision||![word+'pagepilot_view',files+'workspace_view'].includes(n));
        const exact=available.find(n=>n.toLowerCase()===q)||available.find(n=>label(n).toLowerCase()===q);
        const address=q.startsWith('@');
        const managed=new Map(available.filter(n=>n.startsWith(word)||n.startsWith(files)||Object.hasOwn(local,n)).map(n=>[label(n),n]));
        let result;
        try {
          if(q)result=await globalThis.window?.pagepilotFiles?.guide?.({
            query:exact&&managed.get(label(exact))===exact?label(exact):q,
            available:[...managed.keys()],offset:guide_offset??0,limit:guide_limit??(exact?1:3)
          });
        } catch { /* Keep native tool discovery usable without the optional guide. */ }
        const {related:ranked=[],...guides}=result||{};
        const related=ranked.map(t=>managed.get(t)).filter(Boolean);
        // The cards are excerpts. Keep every result pageable and expose a
        // single direct lookup for examples instead of guessing synonyms.
        if(guides.items&&guide_limit===undefined&&guide_offset===undefined&&!address){
          guides.items=guides.items.map((item,i)=>i&&item.ref?{topic:item.topic,ref:item.ref}:item);
        }
        const found = exact?[exact]:!q||address?[]:available.filter(n=>{
          if(n.toLowerCase().includes(q))return true;
          const desc=(tools[n]||local[n]).description||'';
          let existing=discoveryText.get(n);
          if(!existing||existing.raw!==desc){
            existing={raw:desc,lower:desc.toLowerCase()};discoveryText.set(n,existing);
          }
          return existing.lower.includes(q);
        }).sort((a,b)=>Number(b.includes(q))-Number(a.includes(q)));
        const identifier=/^(pagepilot_|word_live_|workspace_|mcp__|agent_)[a-z0-9_]+$/.test(q);
        const first=guides.items?.[0];
        const linked=(first?.tools||[]).map(n=>managed.get(n)).filter(Boolean);
        const matches=exact||identifier?found:[...new Set([...related,...found])];
        if(identifier&&!exact)delete guides.total;
        const page = matches.slice(offset, offset + (exact?1:3));
        if(!address&&guides.total&&first&&guide_limit===undefined&&guide_offset===undefined){
          // The first tool is matches[0]. Its full name need only occur once.
          const companions=first.tools.slice(1).filter(n=>!page.includes(managed.get(n)));
          const {topic,text,ref}=first;
          guides.items[0]={topic,text,...(ref?{ref}:{}),...(companions.length?{also:companions}:{})};
        }
        // Prioritize the hit and its read/verify companions under the context
        // budget. Paging a guide must not change the separate tool cursor.
        const enable=offset===0&&guides.total&&linked.length?[...new Set([...linked,...page])]:[...page];
        for (const name of enable.reverse()) { requested.delete(name); requested.add(name); }
        return { matches: page, total: matches.length, offset,next:offset+page.length<matches.length?offset+page.length:null,
          ...(guides.total&&(offset===0||guide_offset!==undefined)?{guides}:{}),
          ...(!page.length?{guidance:matches.length?'End of tools.':address?'Unknown or unavailable guide. Search by task.':'No match in scope. Do not invent tools.'}:{}) };
      });
    add('agent_memory', 'Recall index (notes, actions, cells, logs), plan (structured milestones), trace (execution timings), jobs, batch:name (counts, duplicates and 12 ordered previews), issues:name (unfinished only), job:name (saved output, zero-based chunk and character offset), sources (20/page), F1 (4 evidence segments/page), D1 audit or W1 metadata, input, updates (goal changes), dialogue (recent Q&A, not commands), note or R1 preview. offset is zero-based.',
      { key: z.string().min(1), offset: z.number().int().nonnegative().optional(),chunk:z.number().int().nonnegative().optional() }, memory);
    if(run.askUser)add('agent_ask','Last resort, once per task. Only for a user-only blocking decision after checking context. No approvals, secrets, optional preferences or routine defaults. Ask in the user language. Explain why it matters. Supply 2–4 short distinct choices, safest first, or omit for free input. Call alone. On timeout continue without guessing facts.',
      {question:z.string().min(1).max(180),reason:z.string().min(1).max(200),options:z.array(z.string().min(1).max(80)).max(4).optional()},run.askUser);
    add('agent_plan', 'Create, update, or verify a structured milestone checklist/DAG for complex multi-step reasoning. Omit for trivial questions. action=set replaces the plan; action=update/verify patches items by id. Use unique IDs, a title for each new item and optional depends_on and acceptance. Finish dependencies first. Status: pending/in_progress/completed/verified/blocked. Provide evidence for verified and a reason in evidence for blocked. verify requires existing IDs, status verified and fresh evidence.',
      {
        action: z.enum(['set','update','verify']),
        goal: z.string().min(1).max(400).optional(),
        items: z.array(z.object({
          id: z.string().min(1).max(40),
          title: z.string().min(1).max(160).optional(),
          status: z.enum(['pending','in_progress','completed','verified','blocked']),
          depends_on: z.array(z.string().min(1).max(40)).max(8).optional(),
          acceptance: z.string().max(240).optional(),
          evidence: z.string().max(320).optional(),
        })).min(1).max(40)
      }, async ({ action, goal, items }) => {
        // Validate a private snapshot before publishing any change.
        const list = action === 'set' ? [] : (state.planItems||[]).map(x=>({...x}));
        const touched = new Set();
        const byId = new Map(list.map(x => [x.id, x]));
        for (const spec of items) {
          if (!/^[\p{L}\p{N}_.-]{1,40}$/u.test(spec.id)) throw Error('计划步骤编号仅允许文字、数字、点、横线和下划线。');
          if (touched.has(spec.id)) throw Error('重复的计划步骤编号：'+spec.id);
          touched.add(spec.id);
          const existing = byId.get(spec.id);
          if (action!=='set' && !existing) throw Error('计划中没有此编号：'+spec.id);
          if (action==='verify' && spec.status!=='verified') throw Error('核验步骤应标为 verified。');
          if (['verified','blocked'].includes(spec.status) && !spec.evidence?.trim())
            throw Error('请为步骤 '+spec.id+' 提供本次核验依据或受阻原因。');
          if (spec.title!==undefined && !spec.title.trim()) throw Error('步骤标题不能为空。');
          if (action === 'set' && existing) throw Error('重复的计划步骤编号：' + spec.id);
          if (existing) {
            if (spec.title) existing.title = clip(spec.title, 160);
            if(existing.status!==spec.status)delete existing.evidence;
            existing.status = spec.status;
            if (spec.depends_on) existing.depends_on = spec.depends_on;
            if (spec.acceptance !== undefined) existing.acceptance = clip(spec.acceptance, 240);
            if (spec.evidence !== undefined) existing.evidence = clip(spec.evidence, 320);
            existing.updatedAt = state.steps + 1;
          } else {
            if (!spec.title) throw Error('新增计划步骤必须提供 title：' + spec.id);
            const node = {
              id: spec.id, title: clip(spec.title, 160), status: spec.status,
              ...(spec.depends_on?.length ? { depends_on: spec.depends_on } : {}),
              ...(spec.acceptance ? { acceptance: clip(spec.acceptance, 240) } : {}),
              ...(spec.evidence ? { evidence: clip(spec.evidence, 320) } : {}),
              updatedAt: state.steps + 1,
            };
            list.push(node);
            byId.set(node.id, node);
          }
        }
        if (list.length > 40) throw Error('结构化计划最多包含 40 个步骤。');
        // Cycle check on depends_on DAG
        const stateMark = new Map();
        const visit = id => {
          const m = stateMark.get(id);
          if (m === 1) throw Error('计划步骤存在循环依赖：' + id);
          if (m === 2) return;
          stateMark.set(id, 1);
          const item = byId.get(id);
          for (const dep of item.depends_on||[]) {
            if (!byId.has(dep)) throw Error('未知的计划依赖：'+dep);
            visit(dep);
            if (!['pending','blocked'].includes(item.status) && !['completed','verified'].includes(byId.get(dep).status))
              throw Error('尚未完成依赖步骤：'+dep);
          }
          stateMark.set(id, 2);
        };
        for (const item of list) visit(item.id);
        state.planItems = list;
        state.planGoal = goal?.trim() || (action==='set'?'':state.planGoal);
        state.planStale = false;
        const marks = { verified: '✓', completed: '✓', in_progress: '◉', blocked: '⚠', pending: '○' };
        const summaryLines = [
          ...(state.planGoal ? [clip(state.planGoal, 300)] : []),
          ...list.map(x => `${marks[x.status] || '○'} [${x.id}] ${x.title}${x.evidence ? ' — ' + clip(x.evidence, 80) : ''}`),
        ];
        state.plan = clip(summaryLines.join('\n'), 1800);
        state.planAt = state.steps + 1;
        const metrics = typeof pagepilotPipeline !== 'undefined' ? pagepilotPipeline.planMetrics(list) : { total: list.length };
        run.pipeline?.onPlanUpdate({ action, metrics, items: list });
        await save();
        return { saved: 'plan', action, metrics, planSummary: `${metrics.done || 0}/${metrics.total} 已完成`, items: list.map(({ id, title, status, evidence }) => ({ id, title, status, evidence })) };
      });
    add('agent_note', 'Checkpoint a plan (key=plan), evidence with location, or a complete report chapter by unique key. Same key replaces that note. Does not write Word.',
      { key: z.string().min(1).max(60), text: z.string().min(1).max(14000) }, async ({ key, text }) => {
        if (/^(sources|input|index|jobs|updates|dialogue|trace|[RF]\d+)$/i.test(key)||key.startsWith('job:')) throw Error('保留编号，请换一个名称。');
        if (key === 'plan') {state.plan = clip(text, 1800);state.planAt=state.steps+1;}
        else {
          const existing = state.notes.find(n => n.key === key);
          if (existing?.inserted) throw Error('该章节已插入，另存新章节并先核对文档。');
          if (existing) existing.text = text;
          else {
            if (state.notes.length >= 150) throw Error('章节记录已满');
            state.notes.push({ key, text });
          }
        }
        await save();
        return { saved: key, length: key === 'plan' ? state.plan.length : text.length };
      });
    if(count)add('agent_tasks','Define and run arbitrary isolated subtasks. Each item has unique key, goal, inputs (F1, F2-F5, D1 published document, note:key, job:key for earlier job or dependency). Include inputs explicitly; workers have no tools or history. mode auto/text/vision, or verbatim to copy ONE PDF text layer exactly without a model (no images or layout). Use ocr to transcribe PDF, images or ONLY the embedded bitmaps of an Office file. ocr_local disables model review. Default transforms each input segment separately. join=true combines small inputs. Resume partial jobs via keys. steps=segments per job per call.',
      {items:z.array(z.object({key:z.string().min(1).max(60),goal:z.string().min(1).max(1800),inputs:z.array(z.string()).max(64).optional(),mode:z.enum(['auto','text','vision','verbatim','ocr','ocr_local']).optional(),join:z.boolean().optional()})).max(16).optional(),
        keys:z.array(z.string()).max(16).optional(),steps:z.number().int().min(1).max(12).optional()},jobs.dispatch);
    if(count)add('agent_batch','Optional large fan-out. New batch requires key and goal. For an entire folder use directory_id="G1" and OMIT refs. All immediate supported non-archive files, auto-paginated, filename order. Only for a subset, instead give refs=["F1-F300"]. Up to 500. Use mode=verbatim for full PDF text-only transcription, no model or paraphrase; Use mode=ocr for scanned/mixed PDF, images or ONLY embedded Office images. Local OCR first, model reviews suspect spans and requests crops as needed. ocr_local skips model review. Native Office text and cells require separate reads. For exact extraction use check=source_token (one literal token from text) and optionally anchor (exact marker on same line). Other checks: line, number, json. Invalid outputs retried individually. Key alone resumes unfinished items. Inspect skipped/errors. Publish all via parts=["batch:key"].',
      {key:z.string().min(1).max(48),goal:z.string().min(1).max(1800).optional(),refs:z.array(z.string()).min(1).max(500).optional(),directory_id:z.string().optional(),mode:z.enum(['auto','text','vision','verbatim','ocr','ocr_local']).optional(),
        check:z.enum(['line','number','json','source_token']).optional(),anchor:z.string().min(1).max(100).optional(),
        repair_hint:z.string().min(1).max(480).optional().describe('After failed output checks only, clarify the original format with key and repair_hint. Retries unverified work only. Never change the target value.'),
        from_batch:z.string().min(1).max(48).optional().describe('Repair coverage under a NEW batch key. Supply old key, correct directory_id or refs, omit goal. Reuse only identical, verified source versions and preserve the old batch.'),
        pack:z.boolean().optional().describe('Optional for short texts with check=source_token AND a literal anchor. Share one worker request across up to 6 items, each verified independently with individual fallback. Omit if isolation required.')},jobs.batch);
    add('agent_publish','Make a new workspace file from ordered parts: batch:key, job:key (all chunks), note:key, D1 (previous publication), or generated document F ref. Title is added automatically. For authored DOCX reports use layout=report to turn note lines into paragraphs and ##/### headings into Word styles. For verbatim work use literal (default). labels adds source headings, breaks starts each part on a new page. Text assembly only. Never changes active Word or originals.',
      {title:z.string().min(1).max(100),parts:z.array(z.string()).min(1).max(500),format:z.enum(['docx','md','txt']).optional(),labels:z.boolean().optional(),breaks:z.boolean().optional(),layout:z.enum(['literal','report']).optional()},jobs.publish);
    if (research) add('agent_research', 'For multi-file research, run parallel isolated readers on listed file refs e.g. ["F1-F8","F12"]. Up to 16 files, 3 segments each. Scans/images use vision. Repeat partial refs for next segments. Read means extracted text or specified images only. No writes.',
      { refs: z.array(z.string()).min(1).max(16), focus: z.string().min(1).max(1000) }, research);
    if (tools[word+'pagepilot_object_edit']) add('agent_insert', 'Only for user-requested Word writing. Join saved chapter keys in order, insert plain text once at a fresh inspected empty main-story range handle via approved pagepilot_object_edit. Re-read to verify.',
      { keys: z.array(z.string()).min(1).max(30), handle: z.string().min(1) }, ({ keys, handle }, options) => serial(async () => {
        if(new Set(keys).size!==keys.length)throw Error('章节键重复。每个章节只能插入一次。');
        if(!run.emptyRanges.has(handle))throw Error('缺少本轮有效的正文空范围。请用 pagepilot_objects 的 range 检查 start=end 的插入位置。');
        const text = keys.map(key => {
          const n = state.notes.find(n => n.key === key);
          if (!n || n.inserted) throw Error('章节不存在或已经插入：' + key);
          return n.text;
        }).join('\r\r').replace(/\r?\n/g, '\r') + '\r';
        if (text.length > 60000) throw Error('每批最多 60000 字符，请分章插入。');
        run.emptyRanges.delete(handle);
        return execute(word+'pagepilot_object_edit', { document: run.doc.path, handle, operation: 'text', parameters: { text } }, options, keys);
      }));
    const wrapped = {};
    // Bind the workspace once. Asking the model to copy a long opaque ID on
    // every call wastes tokens and creates avoidable errors after compaction.
    function scopedSchema(key,tool){
      if(!key.startsWith(files)||!tool.inputSchema||typeof jsonSchema!=='function')return {};
      const src=asSchema(tool.inputSchema),schema=src.jsonSchema;
      if(!schema?.properties?.workspace_id)return {};
      const {workspace_id,...properties}=schema.properties;
      const required=(schema.required||[]).filter(n=>n!=='workspace_id');
      return {inputSchema:jsonSchema({...schema,properties,required}, {validate:async value=>{
        if(value?.workspace_id!=null&&value.workspace_id!==state.workspace)
          return {success:false,error:Error('Omit workspace_id. This tool is bound to the current chat.')};
        const args={...value,workspace_id:state.workspace};
        return src.validate?src.validate(args):{success:true,value:args};
      }})};
    }
    function install(key,tool){
      if (!tool.execute || !(key.startsWith(word) || key.startsWith(files))) { wrapped[key] = tool; return; }
      // MCP's original adapter expects an envelope and uses "content" in
      // output. Our projection also returns plain text and JSON scalars.
      const adapter=typeof tool.toModelOutput==='function'?{toModelOutput:part=>{
        const value=part.output;
        if(typeof value==='string')return {type:'text',value};
        if(value==null||typeof value!=='object')return {type:'json',value:value??null};
        return tool.toModelOutput(part);
      }}:{};
      if(key===word+'word_live_save')tool={...tool,description:'Save after the last edit when requested. Omit filename. For an untitled document use save_as with a NEW absolute filename. For Save As on a local file, a relative destination resolves beside that document. Do not overwrite existing destinations. A PDF export does not save the editable document.'};
      if(key===word+'merge_documents')tool={...tool,description:'Merge 2–500 closed DOCX files in source_filenames order, keeping editable content. Use F refs from workspace_list in source_filenames, or absolute paths. Give a NEW target_filename beside the active document, which stays unchanged. Report the resulting path and any omitted external settings. First document sets the theme. add_page_breaks starts each document on a new page. Do not repeat a completed merge.'};
      if(key===word+'word_live_format_text')tool={...tool,description:'Format by start/end offsets OR 1-based start_paragraph and optional end_paragraph. style_name accepts Heading 1..9 or 标题 1..9, Normal, Title, Subtitle, Caption or exact local names. Apply headings only to body paragraphs outside tables. Check the returned style and verified receipt.'};
      if(key===word+'word_live_insert_paragraphs')tool={...tool,description:'Insert 1..256 plain strings, one per paragraph. Omit filename for bound Word. Append with position="end" and NO target, or use before/after with target_paragraph_index (context index MINUS ONE) or target_text, never both. Styles: Normal, Heading 1..9, Title, Subtitle, Caption or exact local name. Recheck before editing.'};
      wrapped[key] = { ...tool, ...scopedSchema(key,tool), ...adapter, execute: async (args, options) => {
        if(light){light=false;previous=null;}
        const act = () => execute(key, args, options);
        const value = await (key.startsWith(word) || !reads.has(label(key)) ? serial(act) : act());
        if (key === word+'pagepilot_objects' && (args.kind || 'schema') === 'schema') run.schema = true;
        if (key === word+'pagepilot_objects' && args.kind === 'range' && (args.scope?.area ?? 'main') === 'main' &&
            Number.isInteger(args.scope?.start) && args.scope.start === args.scope.end) {
          for (const obj of value?.objects || []) {
            if (obj.handle && obj.properties?.start === args.scope.start && obj.properties.end === args.scope.end)
              run.emptyRanges.set(obj.handle, args.scope.start);
          }
        }
        return value;
      } };
    }
    for(const [key,tool] of Object.entries(tools))install(key,tool);
    let previous,previousWindow,toolLimit=Infinity;
    function tighten(){
      const ceiling=Math.floor((budget.window-budget.output-256)*.92/budget.adjustment);
      const available=ceiling-budget.system.reduce((n,m)=>n+budget.cost(m),0)-1010;
      const next=Math.max(0,Math.min(available,Math.floor((budget.window-budget.output)*.19)));
      if(next>=toolLimit)return false;
      toolLimit=next;previous=null;
      return true;
    }
    function choose() {
      // Ordinary steps reuse the manifest byte for byte. Recalibration of
      // token estimates alone must not reshuffle the available tools.
      const same=previous&&budget.window===previousWindow;
      const wanted=[...requested].reverse().filter(n=>wrapped[n]&&
        (hasVision||![word+'pagepilot_view',files+'workspace_view'].includes(n)));
      if(same&&wanted.every(key=>previous[key]))return previous;
      const set = {};
      const max = Math.min(toolLimit,Math.floor((budget.window - budget.output) * .42));
      let cost = 0;
      function take(key, t, force = false) {
        if (!t || set[key]) return;
        if(!hasVision && [word+'pagepilot_view',files+'workspace_view'].includes(key))return;
        const n = budget.toolCost(key, t);
        if (force || cost + n <= max) { set[key] = t; cost += n; }
      }
      if(same){
        const additions=wanted.filter(key=>!previous[key]);
        const need=Object.entries(previous).reduce((n,[k,t])=>n+budget.toolCost(k,t),0)+
          additions.reduce((n,k)=>n+budget.toolCost(k,wrapped[k]),0);
        if(need<=max){
          previous={...previous,...Object.fromEntries(additions.map(k=>[k,wrapped[k]]))};
          return previous;
        }
      }
      for(const key of ['agent_tools','agent_memory'])take(key,local[key],true);
      if(light){
        for(const key of ['agent_ask','agent_plan'])take(key,local[key]);
        for(const key of [files+'workspace_list',word+'pagepilot_context',word+'pagepilot_capabilities'])take(key,wrapped[key]);
        for(const key of originals)if(!key.startsWith(word)&&!key.startsWith(files))take(key,wrapped[key]);
        previousWindow=budget.window;
        previous=set;
        return set;
      }
      if(Number.isFinite(toolLimit))for(const key of wanted)take(key,wrapped[key]);
      for (const [key, t] of Object.entries(local)) take(key,t);
      for (const key of wanted) take(key, wrapped[key]);
      for (const key of originals) if (!key.startsWith(word) && !key.startsWith(files)) take(key, wrapped[key]);
      for (const name of core) {
        const key = (name.startsWith('workspace_') ? files : word) + name;
        take(key, wrapped[key]);
      }
      previousWindow=budget.window;
      previous=set;
      return previous;
    }
    // A missing Word receipt stays durable. Offer a narrow read-only
    // inventory for verification and independent work, including on hosts
    // with third-party tools installed. Do not trust external annotations.
    function readbackTools(){
      const allowed=new Set(['agent_memory','agent_plan','agent_note',
        word+'pagepilot_context',word+'pagepilot_objects',word+'pagepilot_header_lines',
        word+'pagepilot_inspect_objects',word+'pagepilot_view']);
      const filtered=Object.entries(choose()).filter(([key])=>allowed.has(key)||
        key.startsWith(files)&&reads.has(label(key))&&key===files+label(key));
      if(!filtered.some(([key])=>key.startsWith(word)||key.startsWith(files)))return null;
      return Object.fromEntries(filtered);
    }
    return { choose,readbackTools,tighten,memory,expand(){light=false;previous=null;}, settle: () => Promise.all([scheduler.settle(),jobs.settle()]) };
  }
  return { registry, label, condense, repair };
})();

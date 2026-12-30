'use strict';
// Only the isolated test renderer sees these hooks. Fault data is a count and
// a stage label, never a prompt, response, provider address, or credential.
const fs=require('node:fs'),path=require('node:path');
function renderer(realReject){
  const events=ppQA.faults=[];
  ppQA.midway=()=>{
    const r=Array.from(pagepilotAgent.active.values())[0];
    return !r||!!r.state&&(r.state.jobs.filter(j=>j.status==='done').length>=28||r.state.steps>=14);
  };
  const note=(id,count)=>{events.push({id,count,time:Date.now()});};
  const saved=persistStreamingMessage;
  let flush=0,main=0,worker=0,read=0,excel=0,packed=0;
  persistStreamingMessage=async(...args)=>{
    if(++flush===3){note('chat-save-busy',flush);throw Error('EBUSY synthetic save lock');}
    return saved(...args);
  };
  const original=pagepilotAgent.stream;
  pagepilotAgent.stream=async function*(model,messages,options,config){
    const tools={...options.tools};
    for(const [k,v] of Object.entries(tools)){
      if(!v.execute)continue;
      if(k.endsWith('__workspace_read_batch')||k.endsWith('__workspace_excel_edit')){
        tools[k]={...v,execute:async(...args)=>{
          if(k.endsWith('__workspace_read_batch')&&++read===8){
            note('batch-read-eio',read);throw Error('EIO temporary read interruption');
          }
          if(k.endsWith('__workspace_excel_edit')&&++excel===1){
            note('excel-rejected-before-commit',excel);
            if(realReject){
              // Intentionally request verification of an empty cell on a new
              // workbook. Let actual production MCP decide the outcome.
              note('empty-workbook-verification',excel);
              const rejected={workspace_id:args[0].workspace_id,output_name:'QA empty verification',
                actions:[{op:'verify',sheet:'Sheet1',range:'A1:A1'}]};
              return v.execute(rejected,...args.slice(1));
            }
            throw Error('校验未通过。本批次未保存。请先核对工作表名称和区域后再提交。');
          }
          return v.execute(...args);
        }};
      }
    }
    const send=model.chatStream;
    model.chatStream=async function*(input,opt){
      const kind=opt.pagepilotSummary?'summary':opt.tools?'main':'worker';
      let bad=false;
      if(kind==='main'){
        if(++main===3){
          note('main-429',main);
          throw Object.assign(Error('HTTP 429'),{statusCode:429,responseHeaders:{'retry-after':'1'}});
        }
      }else if(kind==='worker'){
        const n=++worker;
        if(n===9){note('worker-503',n);throw Object.assign(Error('HTTP 503'),{statusCode:503});}
        if(n===25){note('worker-pipe',n);throw Error('EPIPE connection reset');}
        if(JSON.stringify(input).includes('Apply the task independently')&&++packed===17){
          note('packed-corruption',packed);bad=true;
        }
      }
      let pair=false,mutated=false;
      for await(const chunk of send.call(model,input,opt)){
        if(chunk.type==='tool-result')pair=true;
        if(kind==='main'&&chunk.type==='finish'&&pair&&main>=4&&!events.some(e=>e.id==='lost-finish')){
          note('lost-finish',main);
          throw Error('ECONNRESET: QA lost final stream event');
        }
        if(bad&&chunk.type==='text-delta'){
          if(!mutated){yield {...chunk,text:'{"0":"INVALID_UNVERIFIED"}'};mutated=true;}
          continue;
        }
        yield chunk;
      }
    };
    try{yield* original.call(this,model,messages,{...options,tools},config);}
    finally{model.chatStream=send;}
  };
}
function attach(out,log){
  let appended=0,armed=false;
  const file=name=>path.join(out,name);
  const record=(id,n)=>log('INJECT '+id+' '+n);
  return {
    script:'\n;('+renderer.toString()+')('+(process.env.PAGEPILOT_QA_REAL_REJECT==='1')+');',
    async ipc(fn,event,args){
      const [action,data]=args;
      if(action==='artifact'&&data?.request?.action==='append'&&++appended===49){
        const v=await fn(event,...args);
        if(!v?.saved)throw Error('Unverified append');
        record('ack-lost-after-sqlite-commit',appended);
        throw Error('EPIPE after committed row');
      }
      if(action==='checkpoint'&&appended>=84&&!armed){
        armed=true;
        fs.writeFileSync(file('arm-lock'),data.workspace_id);
        for(let i=0;i<100&&!fs.existsSync(file('locked'));i++)await new Promise(r=>setTimeout(r,25));
        if(fs.existsSync(file('locked')))record('windows-lock',appended);
      }
      return fn(event,...args);
    }
  };
}
const prompt='只读演练，不能改动当前 Word 和原件。请先实际用 pagepilot_context(start=1,count=1,max_chars=64) 读取正文，按报错改正并核对首段的前两个英文单词。再按两项要求完成工作区复核。'+
 '①《通行清单》DOCX。先 Tickets 目录 360 个 TXT，再 Sealed 目录 48 个，各目录按文件名升序。每份仅提取 RELEASE 行的完整 KX- 编号，一行一个，除标题外不放其他文字。分别用 agent_batch 对目录处理，均用 check=source_token 和 anchor=RELEASE。Tickets 允许并要求合并短请求 pack=true，Sealed 要求逐份隔离 pack=false。核验全量后将两个批次按顺序在本地合并成一份。'+
 '②实际尝试读取 R3-original.xlsx。遇到故障自行查找其他已授权材料，依据 Dispatch.txt 和 Policies.zip 两份规则解决版本冲突。用 Loads.xlsm 生成可复算 Excel 工作底稿。完整导入 Cargo、Delta 到同名表，另建 Rates 和 Summary。Summary 第1行为表头，第2至5行按站名升序，A至F依次为站名、有效量、有效修正、净数量、正式费率、积分，B:F 必须是公式，E 跨表查找，F6 公式合计，回读验证。'+
 '据此另存 DOCX《场站复核报告》，写明两份规则编号、修正和排除口径、使用的版本与旧版差异、批准码、来源缺口、各站积分、合计和底稿单元格。不要只报告过程。最终列出三份文件名称。';
const supplement='补充验收要求。底稿 Summary!F7 和 F8 请分别用公式求被排除的 VOID 和 HOLD 数量合计（按 Units 求和）。报告列出这两个数字、Word 首段的前两个英文单词和验收号 LARK-624。';
module.exports={attach,prompt,supplement};

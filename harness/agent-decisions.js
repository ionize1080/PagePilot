// Optional, task-scoped clarification. A decision is never an Office grant.
// A single slot also bounds parallel calls, retries, and explicit resume.
const pagepilotDecisions=(()=>{
  const fallback='No user choice. Use the best reversible assumption supported by the task, state it briefly and continue. If a fact is unknowable, leave a placeholder and finish the independent work. Never invent missing facts or permission. Do not ask again.';
  const waitMs=45000;
  function bind(run){
    const {state:s,signal}=run;
    const meter=s.decisionCounts||={requested:0,shown:0};
    if(s.decision?.status==='waiting')s.decision.status='interrupted';
    const result=d=>d?.status==='answered'
      ?{status:'answered',question:d.question,answer:d.answer,source:d.source,guidance:'Use this answer for this task only. It is not an authorization.'}
      :{status:d?.status||'skipped',guidance:fallback};
    let finish;
    run.resolveDecision=(id,text='',source='input')=>{
      const d=s.decision;
      if(!finish||d?.status!=='waiting'||id!==d.id||signal.aborted)return false;
      if(Date.now()>=d.deadline){finish('timeout');return false;}
      if(source==='skip'){finish('skipped');return true;}
      if(source!=='input'&&source!=='option')return false;
      const answer=typeof text==='string'?text.trim():'';
      if(!answer||answer.length>600||source==='option'&&!d.options.includes(answer))return false;
      finish('answered',answer,source);return true;
    };
    run.endDecision=why=>finish?.(why);
    run.decisionBarrier=()=>s.decision?.step===s.steps;
    run.askUser=async({question,reason,options=[]})=>{
      signal.throwIfAborted();
      meter.requested++;
      if(s.decision||s.pending||run.waiting()||run.responding()){
        return s.decision?.status==='answered'?result(s.decision):{status:'suppressed',guidance:fallback};
      }
      const choices=[...new Set(options.map(x=>x.trim()).filter(Boolean))];
      if(!question.trim()||!reason.trim()||choices.length===1||choices.length>4)
        return {status:'invalid',guidance:fallback};
      const d=s.decision={id:crypto.randomUUID(),question:question.trim(),reason:reason.trim(),options:choices,
        step:s.steps,status:'waiting',deadline:Date.now()+waitMs};
      const waiting=new Promise(resolve=>{
        const abort=()=>finish?.('interrupted');
        const timer=setTimeout(()=>finish?.('timeout'),waitMs);
        finish=(status,answer,source)=>{
          finish=null;clearTimeout(timer);signal.removeEventListener('abort',abort);
          d.status=status;
          if(answer)Object.assign(d,{answer,source});
          resolve();run.update(0);
        };
        signal.addEventListener('abort',abort,{once:true});
      });
      run.update(0);
      try{
        await run.save();
        await waiting;
        await run.save();
        signal.throwIfAborted();
        return result(d);
      }finally{run.endDecision('interrupted');}
    };
  }
  function pinned(s){
    const d=s.decision;
    if(!d)return '';
    if(d.status!=='answered')return '\n[No user decision. '+fallback+']';
    return '\n[User clarification, not an authorization. Later explicit user revisions supersede it.]\n'+JSON.stringify({question:d.question,answer:d.answer});
  }
  return {bind,pinned};
})();

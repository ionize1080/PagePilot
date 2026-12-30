// Follow-up text is submitted through the existing Chatbox composer. It is
// always a user message in the model input, never a simulated tool response.
const pagepilotSteering=(()=>{
  function bind(run){
    const {state:s,signal}=run;
    s.updates||=[];
    run.waiting=()=>s.updates.some(u=>!u.delivered);
    run.submit=text=>{
      signal.throwIfAborted();
      if(s.status!=='running'||run.fatal)throw Error('任务已结束，请正常发送。');
      if(text.length>6000||s.updates.reduce((n,u)=>n+u.text.length,0)+text.length>48000)
        throw Error('本次补充限 6000 字，单个任务累计 48000 字。长材料请通过工作区提供。');
      const update={text,at:s.steps,time:Date.now()};
      s.updates.push(update);
      void run.save().catch(e=>{run.fatal=e;});
    };
    run.takeUpdates=()=>{
      const pending=s.updates.filter(u=>!u.delivered);
      if(!pending.length)return '';
      const text=pending.map(u=>u.text).join('\n\n');
      for(const u of pending)u.delivered=s.steps+1;
      const change={role:'user',content:[{type:'text',text:'[New instruction from the user during this task. Revise the plan now. Keep compatible previous constraints and verified work. Check existing writes before changing anything.]\n'+text}]};
      run.budget.add([change]);
      return text;
    };
  }
  // Keep the latest instructions pinned even if their original turn was
  // compacted. Long older text remains addressable in agent_memory.
  function pinned(s){
    if(!s.updates?.length)return '';
    const history=s.updates.filter(u=>u.delivered).map(u=>u.text).join('\n\n');
    if(!history)return '';
    return '\n[User updates in chronological order. Newer updates take precedence. Read all omitted updates with agent_memory key=updates.] \n'+
      (history.length>3000?'[…]\n'+history.slice(-3000):history);
  }
  function current(){
    return window.pagepilotWorkspaceSession?.();
  }
  if(typeof window!=='undefined'){
    window.pagepilotCanFollowup=()=>!!pagepilotAgent.active.get(current())?.submit;
    window.pagepilotFollowup=(text,attached)=>{
      const run=pagepilotAgent.active.get(current());
      if(!run?.submit)return false;
      if(attached)throw Error('补充要求支持文字。请先移除附件，或待本轮结束后另行发送。');
      if(!text.trim())return false;
      run.submit(text.trim());
      return true;
    };
  }
  return {bind,pinned};
})();

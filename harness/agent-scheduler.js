// Per-run ordered admission. Independent reads can overlap, but reference
// allocation and all mutations land in caller order. A write is a barrier.
const pagepilotScheduler = (() => {
  function create({signal, width=4, onShare=()=>{}}) {
    let tail=Promise.resolve(), fence=tail, busy=0;
    const waiters=[], pending=new Map();
    async function dispatch(work) {
      if(busy>=width)await new Promise(resolve=>waiters.push(resolve));
      else busy++;
      try { signal.throwIfAborted(); return await work(); }
      finally { if(waiters.length)waiters.shift()();else busy--; }
    }
    function read(key, work, commit) {
      // A key includes the fully scoped source ID, revision and exact arguments.
      // Never retain file data across requests, writes, or grant changes.
      let slot=key&&pending.get(key);
      if(slot)onShare();
      else {
        slot=fence.then(()=>dispatch(work)).then(value=>({value}),error=>({error,failed:true}));
        if(key){
          pending.set(key,slot);
          slot.then(()=>{if(pending.get(key)===slot)pending.delete(key);});
        }
      }
      const done=tail.then(()=>slot).then(outcome=>{
        signal.throwIfAborted();
        if(outcome.failed)throw outcome.error;
        return commit(outcome.value);
      });
      tail=done.catch(()=>{});
      return done;
    }
    function serial(work){
      pending.clear();
      const done=tail.then(()=>{signal.throwIfAborted();return work();});
      fence=tail=done.catch(()=>{});
      return done;
    }
    return {read,serial,settle:()=>tail};
  }
  return {create};
})();

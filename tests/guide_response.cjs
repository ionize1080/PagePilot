'use strict';
// Real renderer registry and IPC, stub action executors. Optional offline BPE
// encoder is test-only and is never distributed with PagePilot.
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const {WorkspaceStore}=require('../chatbox/workspace-main.cjs');
const [runtime,out,codec,oldSource]=process.argv.slice(2);
if(oldSource){
  const src=require('../chatbox/agent-source.cjs'),bundle=src.bundle;
  const previous=fs.readFileSync(oldSource,'utf8');
  src.bundle=()=>bundle().replace(src.source('tools'),()=>previous);
}
const {agent,model,opts,config,step,messages,collect,word,ws,api}=require('./agent-harness.cjs');
const store=new WorkspaceStore(path.join(require('node:os').tmpdir(),'pagepilot-response-qa'),path.resolve(runtime));
const defs=['tool-inventory','workspace-tool-inventory'].flatMap(s=>require('../docs/'+s+'.json'));
const catalog=Object.fromEntries(defs.map(t=>[(t.name.startsWith('workspace_')?ws:word)+t.name,
  {description:t.description,execute:async()=>assert.fail('tool discovery performed an action')}]));
const all=fs.readFileSync(path.join(__dirname,'guide_queries.txt'),'utf8').trim().split(/\r?\n/).filter(x=>x&&!x.startsWith('#'))
  .flatMap(x=>{const [names,...queries]=x.split('|');return queries.map(q=>[names.split(' '),q])});
const encoder=codec?require(path.resolve(codec)):null;
api.guide=args=>store.worker('guide',args);
function metrics(rows){
  const values=rows.toSorted((a,b)=>a-b);
  return {mean:+(values.reduce((a,b)=>a+b,0)/values.length).toFixed(3),median:values[values.length>>1],p95:values[Math.floor(values.length*.95)],max:values.at(-1)};
}
(async()=>{
  const records=[];
  await collect(agent.stream(model(async function*(input,o){
    for(const [expected,q] of all){
      const start=performance.now();
      const ans=await o.tools.agent_tools.execute({query:q});
      const ms=+(performance.now()-start).toFixed(4);
      const json=JSON.stringify(ans);
      const rank=ans.matches.findIndex(t=>expected.includes(t.split('__').at(-1)))+1;
      records.push({query:q,bytes:Buffer.byteLength(json),tokens:encoder?.encode(json).length,
                    matched:!!ans.guides,rank,ms,top:ans.matches[0],topic:ans.guides?.items[0]?.topic});
    }
    yield step(o,[],'stop');
  }),messages,opts(catalog),{...config,windowSize:32768}));
  const group=records.filter(r=>r.matched);
  const summary={count:records.length,matched:group.length,top1:records.filter(r=>r.rank===1).length,
    top3:records.filter(r=>r.rank&&r.rank<=3).length,warmMs:metrics(records.slice(1).map(r=>r.ms)),
    utf8Bytes:metrics(records.map(r=>r.bytes)),tokens:encoder?metrics(records.map(r=>r.tokens)):undefined,
    matchedTokens:encoder?metrics(group.map(r=>r.tokens)):undefined};
  if(!oldSource){assert(summary.top1>=150);assert(summary.matched>=170);}
  fs.writeFileSync(out,JSON.stringify({summary,records},null,2)+'\n');
  console.log(JSON.stringify(summary));
})().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>store.guide?.close());

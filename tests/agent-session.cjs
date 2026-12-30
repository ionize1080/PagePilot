'use strict';
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const ctx=vm.createContext({setTimeout,clearTimeout,queueMicrotask});
vm.runInContext(['recovery','session'].map(n=>fs.readFileSync(path.join(root,'chatbox/agent-'+n+'.js'),'utf8')).join('\n')+'\nglobalThis.api=pagepilotSession;',ctx);
const api=ctx.api;
const file=process.argv[2]||path.join(root,'dist/Chatbox/native/dist/renderer/js/index.TlLbGKvw.js');
const bundled=fs.readFileSync(file,'utf8'),start=bundled.indexOf('class UpdateQueue{');
assert(start>0);
vm.runInContext(bundled.slice(start,bundled.indexOf('const log$4=',start))+'\nglobalThis.Q=UpdateQueue',ctx);
async function queue(){
  let attempts=0,saves=0;
  const q=new ctx.Q(async()=>{if(!attempts++)throw Error('EBUSY');return 10},async()=>{saves++;});
  const failed=await Promise.allSettled([q.set(v=>v+1),q.set(v=>v+1)]);
  assert(failed.every(v=>v.status==='rejected'));assert.equal(q.scheduled,false);
  assert.equal(await q.set(v=>v+1),11);assert.equal(saves,1);
  const insert=bundled.slice(bundled.indexOf('async function insertMessage(eu,'),bundled.indexOf('async function updateMessageCache('));
  let data={messages:[]},count=0;
  ctx.updateSessionWithMessages=async(s,fn)=>{data=fn(data);if(!count++)throw Error('EIO');};
  vm.runInContext(insert+';globalThis.insert=insertMessage',ctx);
  await api.local(()=>ctx.insert('s',{id:'m',text:'once'}));
  assert.equal(count,2);assert.equal(data.messages.length,1);
  console.log('PASS real patched Chatbox queue rejects pending calls and recovers; ambiguous insert cannot duplicate message');
}
async function persistence(){
  let count=0;const writes=[],cache=[];
  const w=api.writer(async(m,final)=>{
    if(!count++)throw Error('EBUSY');
    await new Promise(r=>setTimeout(r,7));
    writes.push([m.id,final]);
  },msg=>cache.push(msg));
  w.save({id:1});await new Promise(r=>setTimeout(r,2));
  for(let i=2;i<=300;i++)w.save({id:i});
  await w.save({id:301},true);
  assert.deepEqual(writes,[[1,false],[301,true]]);
  assert.equal(cache.length,0);
  const full=api.writer(async()=>{throw Error('ENOSPC sk-01234567891234')},m=>cache.push(m));
  await full.save({id:'f',generating:true,contentParts:[{type:'text',text:'keep'}]},true);
  assert.equal(cache[0].generating,false);assert.equal(cache[0].contentParts[0].text,'keep');
  assert(!JSON.stringify(cache).includes('sk-'));assert(full.warning);
  await api.setup(async()=>{throw Error('cannot configure')},{id:'s'},async m=>cache.push(m),()=>{});
  assert.equal(cache[1].generating,false);
  console.log('PASS coalesced 300 pending snapshots, ordered final write, disk full, retained reply, secret masking and setup failure');
}
async function media(){
  const signal=new AbortController().signal;
  const images=[{type:'image',storageKey:'bad'},{type:'image',storageKey:'good'}];
  const history=[{role:'user',contentParts:images}],notes=[];
  await api.images(history,false,()=>({model:'ocr'}),async([{contentParts:[p]}])=>{
    if(p.storageKey==='bad')throw Error('invalid image');p.ocrResult='read ok';
  },notes,signal);
  assert.equal(history[0].contentParts[1].ocrResult,'read ok');
  assert(history[0].contentParts[0].ocrResult.includes('unavailable'));assert(!images[1].ocrResult);
  await api.fallback({promptMsgs:history,signal},async()=>{throw Error('KB unavailable')},notes);
  assert(notes.at(-1).text.includes('KB unavailable'));
  const r=api.resolver({read:async()=>{throw Error('missing');}});
  assert.equal(await r.read('x'),null);api.reportMissing(history,r,notes);assert(notes.at(-1).text.includes('附件'));
  const stream=[{type:'file',file:{mediaType:'image/png',base64:'test'}},{type:'text-delta',text:'tail'}];
  const output=[];for await(const c of api.files(stream,async()=>{throw Error('ENOSPC')},signal))output.push(c);
  assert.equal(output[0].type,'text-delta');assert.equal(output[1].text,'tail');
  console.log('PASS per-image OCR failure isolation, legacy search, missing link and output image storage fallback');
}
const timer=setTimeout(()=>{console.error('Timeout: unsettled queue');process.exit(1)},6000);
(async()=>{await queue();await persistence();await media()})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>clearTimeout(timer));

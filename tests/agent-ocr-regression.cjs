'use strict';
// Deterministic model requests. No provider usage.
const assert=require('node:assert/strict');
const {agent,model,opts,config,step,messages,collect,ws,api}=require('./agent-harness.cjs');
async function test(kind){
  let calls=0,answer;
  const crop=[250,310,750,370],pics=[],commits=[];
  const source={name:'report.docx',id:'photo',revision:'rev',supported:true,kind:'file'};
  const lines=['Record 145',kind==='keep'?'Order 03489':'0rder 03489','Next line'];
  const tools={
    [ws+'workspace_list']:{execute:async()=>({entries:[source]})},
    [ws+'workspace_read']:{execute:async a=>{
      assert.equal(a.ocr,'images');
      return {file_id:source.id,revision:'rev',next:null,units:lines.map((text,i)=>({
        unit:i+1,offset:0,text,complete:true,location:'embedded image '+(i+1),ocr:'PP-OCRv6',
        confidence:i===1?.76:.99,review:i===1&&kind!=='clean',review_region:crop
      }))};
    }},
    [ws+'workspace_view']:{execute:async a=>{
      assert.equal(a.expected_revision,'rev');assert.equal(a.asset,2);assert(!a.page);pics.push(a.region);
      return {structuredContent:{file_id:source.id,revision:kind==='changed'?'rev2':'rev',asset:2},
        content:[{type:'image',mimeType:'image/jpeg',data:'AA=='}]};
    }}
  };
  api.artifact=async(s,w,a)=>{
    if(a.action==='read')return {missing:true};
    assert.equal(a.action,'append');commits.push(a.text);
  };
  try{
    const m=model(async function*(input,o){
      if(!o.tools){
        const c=input.at(-1).content,meta=JSON.parse(c[0].text);
        assert.equal(meta.preceding,lines[0]);assert.equal(meta.following,lines[2]);
        assert.equal(c.length,calls?2:1);
        if(kind==='offline'){calls++;throw Error('provider unavailable');}
        const reply=['keep','unverified'].includes(kind)?{action:'keep'}:kind==='guess'?{action:'correct',changes:[{before:'0rder',after:'Order'}]}:
          [{action:'view',scope:'detail'},{action:'view',scope:'wider'},{action:'correct',changes:[{before:'0rder',after:'Order'}]}][calls];
        calls++;
        yield {type:'text-delta',text:JSON.stringify(reply)};yield step(o,[],'stop');return;
      }
      await o.tools[ws+'workspace_list'].execute({});
      answer=await o.tools.agent_batch.execute({key:'photos',mode:kind==='local'?'ocr_local':'ocr',
        goal:'Transcribe embedded scans',refs:['F1']});
      yield step(o,[],'stop');
    });
    await collect(agent.stream(m,messages,opts(tools),{...config,windowSize:65536}));
    if(kind==='changed'){
      assert.equal(answer.completed,0);assert.equal(commits.length,0);
      assert.match(answer.issues[0].error,/变化/);return;
    }
    assert.equal(answer.completed,1,JSON.stringify(answer.issues));
    assert.equal(commits.length,1);assert.equal(answer.ocr.read,3);
    if(kind==='wider'){
      assert.equal(calls,3);assert.equal(answer.ocr.edits,1);
      assert.equal(answer.ocr.pictures,2);assert.equal(pics[0].join(','),crop.join(','));
      assert(pics[1][0]<crop[0]&&pics[1][3]>crop[3]);
      assert.equal(commits[0],lines.join('\n').replace('0rder','Order'));
    }else{
      assert.equal(calls,['local','clean'].includes(kind)?0:1);
      assert.equal(pics.length,0);assert.equal(commits[0],lines.join('\n'));
      assert.equal(answer.ocr.uncertain,['guess','local','offline','unverified'].includes(kind)?1:0);
    }
  }finally{delete api.artifact;}
}
(async()=>{for(const kind of ['clean','local','keep','guess','wider','changed','offline','unverified']){
  await test(kind);console.log('PASS OCR',kind);
}})().catch(e=>{console.error(e);process.exitCode=1;});

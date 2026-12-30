'use strict';
// Opt-in local benchmarks only. A provider's credentials must never be sent
// to a URL from the test fixture, or saved to a test profile.
const fs=require('node:fs'),path=require('node:path');
module.exports=function benchmarkProvider(keyPath){
  if(keyPath==='--deepseek-profile'){
    const file=path.join(process.env.APPDATA,'PagePilot','Chatbox-1.20.3','config.json');
    const {providers}=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')).settings;
    const ds=providers.deepseek;
    if(!ds?.models?.some(m=>m.modelId==='deepseek-flash') || !/^sk-\S+$/.test(ds.apiKey) ||
       !/^https:\/\/api\.deepseek\.com(\/v1)?\/?$/.test(ds.apiHost))throw Error('Expected a configured official DeepSeek Flash provider');
    return {provider:'deepseek',key:ds.apiKey,model:'deepseek-flash',apiHost:ds.apiHost.replace(/\/$/,''),thinking:{thinking:{type:'disabled'}}};
  }
  const key=fs.readFileSync(keyPath,'utf8').replace(/^\uFEFF/,'').trim();
  if(!/^sk-\S+$/.test(key))throw Error('Expected a Qwen key file');
  return {provider:'openai',key,model:'qwen3.8-flash',apiHost:'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',thinking:{enable_thinking:false}};
};

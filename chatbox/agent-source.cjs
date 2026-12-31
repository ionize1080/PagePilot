// The desktop adapter and the deterministic VM tests use the same module order.
const fs=require('node:fs'),path=require('node:path');
const core=['context','recovery','pipeline','scheduler','decisions','steering','research'];
const desktop=['session','jobs','tools','harness'];
function source(name){
  const dir=core.includes(name)?path.resolve(__dirname,'../harness'):__dirname;
  return fs.readFileSync(path.join(dir,'agent-'+name+'.js'),'utf8');
}
function bundle(names=[...core,...desktop]){return names.map(source).join('\n');}
module.exports={source,bundle,core,desktop};

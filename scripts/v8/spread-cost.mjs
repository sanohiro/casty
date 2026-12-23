// Benchmark only the compressed probes on preloaded strings.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import {spread,enoughMiddle,refineMiddle} from './row-middle.mjs';
import {viewWindow,viewSpread,skipWindow,skipSpread,batchWindow,batchSpread} from './row-batch.mjs';
const [root,group]=process.argv.slice(2);
const read=name=>readFileSync(resolve(root,name+'.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
const checks=read('row-spread');
const tests=[];
for(const {scene,samples} of checks){
  if(!scene.startsWith(group))continue;
  const png=i=>readFileSync(resolve(root,group,scene,i+'.png'),'base64');
  for(const [i,,...values] of samples.slice(0,process.env.VERIFY_ALL?23:4)){
    const a=png(i),b=png(i-1);
    const count=values.reduce((n,v)=>n+v.toString(2).replaceAll('0','').length,0);
    assert.equal(spread(a,b),count>=32 && values.slice(-4).some(Boolean));
    if(process.env.VERIFY_ALL){
      const [x,y]=a.length<b.length?[b,a]:[a,b];
      for(let j=1;j<=15;j++)for(const check of [batchWindow,skipWindow,viewWindow])assert.equal(check(x,y,j),values[j-1]);
    }else tests.push({a,b,scene});
  }
}
if(process.env.VERIFY_ALL)process.exit(0);
assert.ok(tests.length);
const fns=[enoughMiddle,refineMiddle,spread,batchSpread,skipSpread,viewSpread];
for(let run=0;run<=12;run++){
  for(let j=0;j<fns.length;j++){
    const fn=fns[(j+run)%fns.length];
    if(process.env.VIEW_ONLY && fn!==viewSpread)continue;
    if(process.env.SKIP_ONLY && fn!==skipSpread)continue;
    if(process.env.BATCH_ONLY && fn!==batchSpread)continue;
    if(process.env.SPREAD_ONLY && fn!==spread)continue;
    const times=[];
    let hits=0;
    for(let k=0;k<16;k++)for(const {a,b} of tests){
      const t=performance.now();
      hits+=+fn(a,b);
      times.push((performance.now()-t)*1000);
    }
    times.sort((a,b)=>a-b);
    if(run)console.log(JSON.stringify({node:process.version,run,method:fn.name,hits,n:times.length,
      us50:times[times.length>>1],us95:times[Math.ceil(times.length*.95)-1]}));
  }
}

// Force local comparisons after position and duplicate filtering. This
// ceiling deliberately excludes display feedback and queue backoff.
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const [dir,source,mode='audit']=process.argv.slice(2);
const corpus=readdirSync(dir).filter(f=>f.endsWith('.json')).map(f=>[f,JSON.parse(readFileSync(resolve(dir,f)))]);
const worker=new Worker(resolve(source));
await once(worker,'online');
const prof=mode==='profile'?await worker.startCpuProfile({sampleInterval:1}):null;
let slot=new ArrayBuffer(2097152);
for(let i=0;i<(prof?5:1);i++)for(const [file,frames] of corpus){
  let last,seed;
  const pairs=[];
  for(const {pos,data,phase} of frames){
    if(data===last?.data && pos===last.pos)continue;
    const skip=!last || pos!==last.pos || data.length<32768;
    last={pos,data};
    if(skip){seed=data;continue;}
    const bytes=Buffer.from(slot);
    const size=bytes.write(data,'base64');
    assert.equal(size,Buffer.byteLength(data,'base64'));
    worker.postMessage({seed,data:bytes.subarray(0,size),local:true,cols:160,rows:40,wireSize:data.length},[slot]);
    const [{patch,buffer}]=await once(worker,'message');
    slot=buffer;seed=undefined;
    pairs.push([phase,size,patch?.map(({col,row,cols,rows,data})=>[col,row,cols,rows,data.length])??null]);
  }
  if(!prof)console.log(JSON.stringify({file,pairs}));
}
if(prof){
  const tally={};
  for(const {hitCount,callFrame} of JSON.parse(await prof.stop()).nodes){
    const name=callFrame.functionName||'(anonymous)';
    if(hitCount)tally[name]=(tally[name]||0)+hitCount;
  }
  console.log(JSON.stringify(tally));
}
worker.postMessage({close:true});
await once(worker,'exit');

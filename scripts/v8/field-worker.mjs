// Force local comparisons after position and duplicate filtering. This
// ceiling deliberately excludes display feedback and queue backoff.
import {createHash} from 'node:crypto';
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
const timed=mode==='time'||mode==='latency';
const latencies=[];
const hash=mode==='check'?createHash('sha256'):null;
let cpu,start,counts=0;
let slot=new ArrayBuffer(2097152);
for(let i=0;i<(prof?5:timed?4:1);i++){
 if(timed && i===1){cpu=process.cpuUsage();start=performance.now();}
 for(const [file,frames] of corpus){
  let last,seed;
  const pairs=[];
  for(const {pos,data,phase} of frames){
    if(data===last?.data && pos===last.pos)continue;
    const skip=!last || pos!==last.pos || data.length<32768;
    last={pos,data};
    if(skip){seed=data;continue;}
    const sent=mode==='latency'?performance.now():0;
    const bytes=Buffer.from(slot);
    const size=bytes.write(data,'base64');
    assert.equal(size,Buffer.byteLength(data,'base64'));
    worker.postMessage({seed,data:bytes.subarray(0,size),local:true,cols:160,rows:40,wireSize:data.length},[slot]);
    const [{patch,buffer}]=await once(worker,'message');
    slot=buffer;seed=undefined;
    if(timed){if(i)counts++;if(i && sent)latencies.push(performance.now()-sent);continue;}
    if(hash){
      assert.ok(Buffer.from(buffer,0,size).equals(Buffer.from(data,'base64')));
      for(const p of patch??[])hash.update(p.data);
    }
    pairs.push([phase,size,patch?.map(({col,row,cols,rows,data})=>[col,row,cols,rows,data.length])??null]);
  }
  if(!prof && !timed)console.log(JSON.stringify({file,pairs}));
 }
}
if(hash)console.log(hash.digest('hex'));
if(timed){
  const wall=performance.now()-start;
  console.log(JSON.stringify({counts,wall,cpu:process.cpuUsage(cpu),...(latencies.length?{latencies}:{})}));
}
if(prof){
  const tally=Object.create(null);
  for(const {hitCount,callFrame} of JSON.parse(await prof.stop()).nodes){
    const name=callFrame.functionName||'(anonymous)';
    if(hitCount)tally[name]=(tally[name]||0)+hitCount;
  }
  console.log(JSON.stringify(tally));
}
worker.postMessage({close:true});
await once(worker,'exit');

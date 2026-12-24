// Best case for overlap: every next frame is already queued, never
// superseded. A second dedicated slot remains local until its own turn.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {once} from 'node:events';
import {Worker} from 'node:worker_threads';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const [root,mode,round]=process.argv.slice(2);
const frames=JSON.parse(readFileSync(resolve(root,'dynamic/video.json')));
const worker=new Worker(resolve(root,'trial/lib/png-patch.js'));
await once(worker,'online');
const slots=Array.from({length:mode==='ahead'?2:mode==='plain'?0:1},()=>new ArrayBuffer(2**21));
function prepare(i){
  const data=frames[i].data;
  if(mode==='plain')return data;
  const bytes=Buffer.from(slots[i%slots.length]);
  const size=bytes.write(data,'base64');
  assert.equal(size,Buffer.byteLength(data,'base64'));
  return bytes.subarray(0,size);
}
const hash=round==='check'?createHash('sha256'):null;
const latencies=[];
let usage,start,patches=0;
for(let pass=0;pass<3;pass++){
  if(pass===1){usage=process.cpuUsage();start=performance.now();}
  let next;
  for(let i=1;i<frames.length;i++){
    const before=performance.now();
    const data=next??prepare(i);
    const response=once(worker,'message');
    worker.postMessage({seed:i===1?frames[0].data:undefined,data,wireSize:frames[i].data.length,
      local:true,cols:160,rows:40},data.buffer?[data.buffer]:[]);
    next=mode==='ahead' && i+1<frames.length?prepare(i+1):null;
    const [result]=await response;
    const patch=mode==='plain'?result:result.patch;
    if(pass)latencies.push(performance.now()-before);
    if(mode!=='plain')slots[i%slots.length]=result.buffer;
    if(patch)patches++;
    if(hash){
      hash.update(JSON.stringify(patch?.map(({data,...rest})=>rest)??null));
      for(const p of patch??[])hash.update(p.data);
      if(mode!=='plain')assert.ok(Buffer.from(result.buffer,0,result.length).equals(Buffer.from(frames[i].data,'base64')));
    }
  }
}
const wall=performance.now()-start,cpu=process.cpuUsage(usage);
worker.postMessage({close:true});await once(worker,'exit');
console.log(JSON.stringify({mode,round,patches,wall,cpu,latencies,peak:process.resourceUsage().maxRSS,digest:hash?.digest('hex')}));

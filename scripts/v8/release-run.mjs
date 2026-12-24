// One fresh process per case. Diagnostics and timing never share a Worker.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {open} from 'node:fs/promises';
import {resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {Worker,MessageChannel} from 'node:worker_threads';

const [lab,method,scene,load,round]=process.argv.slice(2);
const burst=load==='burst';
const diagnostic=load==='diag' || burst;
const file=i=>resolve(lab,'test',scene,i+'.png');
const frames=Array.from({length:24},(_,i)=>readFileSync(file(i)));
const seeds=frames.map(buf=>buf.toString('base64'));
const path=resolve(diagnostic?resolve(lab,'diag-'+method):method==='base'?'kit/base':resolve(lab,method),'lib/png-patch.js');
const io=load==='busy', only=method==='io';
const handle=await open(file(0));
const buffers=Array.from({length:4},()=>Buffer.alloc(262144));
const stats={method,scene,load,round:Number(round)};
let worker,channel;
if (diagnostic) {
  const {port1,port2}=new MessageChannel();
  channel=port1;
  worker=new Worker(new URL('./release-diag.mjs',import.meta.url),
    {workerData:{path,port:port2},transferList:[port2]});
  await once(channel,'message');
} else if (!only) {
  worker=new Worker(path);
  await once(worker,'online');
}
const times=[],reads=[];
let start,usage;
// A burst seeds once per 23 updates, like profile-scenes, without pacing.
for (let i=burst?0:-8;i<(burst?69:46);i++) {
  const index=1+(i+23)%23;
  const data=Buffer.allocUnsafeSlow(frames[index].length);
  frames[index].copy(data);
  if (!i) {
    usage=process.cpuUsage();
    start=performance.now();
  }
  const t=performance.now();
  const jobs=io?buffers.map(async buf=>{
    const {bytesRead}=await handle.read(buf,0,buf.length,0);
    assert.equal(bytesRead,buf.length);
    if (i>=0) reads.push(performance.now()-t);
  }):[];
  if (worker) {
    const reply=once(worker,'message');
    worker.postMessage({seed:burst && index!==1 ? undefined : seeds[index-1],data,cols:128,rows:40,local:true,
      wireSize:4*Math.ceil(data.length/3)},[data.buffer]);
    const [r]=await reply;
    if (i>=0) times.push(performance.now()-t);
    assert.equal(!!r.patch,scene==='topOnly');
  }
  await Promise.all(jobs);
}
const elapsed=performance.now()-start;
const {user,system}=process.cpuUsage(usage);
stats.peakKiB=process.resourceUsage().maxRSS;
if (diagnostic) {
  channel.postMessage('finish');
  [stats.diag]=await once(channel,'message');
  channel.close();
} else Object.assign(stats,{elapsed,cpuMs:(user+system)/1000,times,reads});
if (worker) {
  const done=once(worker,'exit');
  worker.postMessage({close:true});
  assert.deepEqual(await done,[0]);
}
await handle.close();
await sleep(50);
stats.afterKiB=Math.round(process.memoryUsage().rss/1024);
console.log(JSON.stringify(stats));

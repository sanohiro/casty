// Run one fresh process per method. Use the same fixed number of asynchronous
// reads per pair. A faster comparison must not imply less competing I/O.
import {readFileSync} from 'node:fs';
import {open} from 'node:fs/promises';
import {resolve} from 'node:path';
import {once} from 'node:events';
import {Worker} from 'node:worker_threads';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';

const [dir,root,load]=process.argv.slice(2);
const file=name=>resolve(dir,name,'0.png');
const input=['allRows','after14','topOnly'].map(scene=>({
  seed:readFileSync(file(scene),'base64'),data:readFileSync(resolve(dir,scene,'1.png'))
}));
const worker=root==='io'?null:new Worker(resolve(root,'lib/png-patch.js'));
if(worker) await once(worker,'online');
const handle=await open(file('allRows'));
const buffers=Array.from({length:4},()=>Buffer.alloc(262144));
const times=[],reads=[];
const before=process.memoryUsage();
for(let i=0;i<54;i++){
  const {seed,data}=input[i%3];
  const start=performance.now();
  const jobs=load==='busy'?buffers.map(async buf=>{
    const {bytesRead}=await handle.read(buf,0,buf.length,0);
    assert.equal(bytesRead,buf.length);
    if(i>=6) reads.push(performance.now()-start);
  }):[];
  if(worker){
    const reply=once(worker,'message');
    worker.postMessage({seed,data,local:true,cols:128,rows:40,wireSize:4*Math.ceil(data.length/3)});
    const [r]=await reply;
    assert.equal(!!r.patch,i%3===2);
    if(i>=6) times.push(performance.now()-start);
  }
  await Promise.all(jobs);
}
const peakKiB=process.resourceUsage().maxRSS;
await handle.close();
if(worker){
  const done=once(worker,'exit');
  worker.postMessage({close:true});
  await done;
}
await sleep(300);
console.log(JSON.stringify({method:root.split('/').at(-1),load,before,peakKiB,after:process.memoryUsage(),times,reads}));

// Time the first comparison with a cold image base in a warm Worker.
// Normal scheduling skips most later pairs. Do not extrapolate these rates.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {Worker} from 'node:worker_threads';
import {isDeepStrictEqual} from 'node:util';

const [frames,...roots] = process.argv.slice(2);
const workers = roots.map(path=>new Worker(resolve(path,'lib/png-patch.js')));
try {
  for (const scene of (process.env.SCENES||'pan,film,topOnly,harborLane,hud,ad').split(',')) {
    const input = Array.from({length:24},(_,i)=>readFileSync(resolve(frames,scene,i+'.png')));
    const samples=workers.map(()=>[]);
    // process.cpuUsage includes libuv pool threads. Worker-only JS samples
    // cannot show their zlib cost, even when elapsed time falls sharply.
    const cpu=process.env.PAIR_CPU ? workers.map(()=>[]) : null;
    for (let round=-2;round<8;round++) {
      // Four different pairs per rotation keep the slow path in the sample.
      const ids=Array.from({length:4},(_,j)=>1+((round+2)*4+j)%23);
      const pairs=ids.map(i=>[input[i-1].toString('base64'),input[i]]);
      let expected;
      for(let k=0;k<workers.length;k++) {
        const index=(round+2+k)%workers.length, worker=workers[index];
        const results=[];
        const usage=cpu && process.cpuUsage();
        const start=performance.now();
        for(const [seed,image] of pairs) {
          const data=Buffer.allocUnsafeSlow(image.length);
          image.copy(data);
          worker.postMessage({seed,data,local:true,cols:128,rows:40,wireSize:4*Math.ceil(data.length/3)},[data.buffer]);
          const [reply]=await once(worker,'message');
          // Both null and undefined request a full frame. An empty array removes overlays.
          results.push(reply.patch ?? null);
        }
        const ms=(performance.now()-start)/pairs.length;
        if(cpu && round>=0) {
          const delta=process.cpuUsage(usage);
          cpu[index].push((delta.user+delta.system)/1000/pairs.length);
        }
        if(round>=0) samples[index].push(+ms.toFixed(4));
        if(expected) assert.ok(isDeepStrictEqual(expected,results),scene);
        expected=results;
      }
    }
    console.log(JSON.stringify({scene,samples,...(cpu && {cpu})}));
  }
} finally {
  await Promise.all(workers.map(w=>w.terminate()));
}

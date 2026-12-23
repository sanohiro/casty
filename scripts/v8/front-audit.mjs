// Force every adjacent pair against the production Worker, without backoff.
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {resolve,basename} from 'node:path';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {front,denseRows} from './front.mjs';
const worker=new Worker(resolve('kit/base/lib/png-patch.js'));
try {
  for (const dir of process.argv.slice(2)) {
    for (const scene of readdirSync(dir).sort()) {
      if (scene==='profile' || !existsSync(resolve(dir,scene,'23.png'))) continue;
      const seen = new Set();
      const pairs=[];
      let last;
      for (let i=0;i<24;i++) {
        const data=readFileSync(resolve(dir,scene,i+'.png'));
        const seed=data.toString('base64');
        if (seen.has(seed)) continue;
        seen.add(seed);
        const width=data.readUInt32BE(16),height=data.readUInt32BE(20),stride=width*3+1;
        const samples=[4096,16384,65536].map(limit=>front(data,limit));
        if (last) {
          worker.postMessage({seed:last.seed,data,wireSize:seed.length,local:true,cols:128,rows:40});
          const [{patch}]=await once(worker,'message');
          const tests=samples.map((a,k)=>[1,2,4,8,16,32,64,96].map(n=>+denseRows(a,last.samples[k],stride,n)));
          pairs.push({i,size:Math.min(data.length,last.data.length),patch:!!patch,
            saved:patch ? data.length-patch.reduce((n,p)=>n+p.data.length,0):0,
            samples:samples.map(s=>s?.length||0),tests});
        }
        last={data,seed,samples};
      }
      console.log(JSON.stringify({group:basename(dir),scene,pairs}));
    }
  }
} finally { await worker.terminate(); }

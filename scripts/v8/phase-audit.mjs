// Test on independent adjacent pairs. A direct full-frame prediction is
// recorded only. It must not alter the baseline or hide a profitable crop.
import {readFileSync,readdirSync} from 'node:fs';
import {resolve,basename} from 'node:path';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {strategy} from './phase.mjs';

const worker=new Worker(resolve('kit/base/lib/png-patch.js'));
try {
  for(const dir of process.argv.slice(2)){
    for(const scene of readdirSync(dir).sort()){
      if(scene==='profile') continue;
      const root=resolve(dir,scene);
      const read=i=>readFileSync(resolve(root,i+'.png'));
      let prior=read(0);
      const pairs=[];
      const frames=readdirSync(root).filter(f=>f.endsWith('.png')).length;
      for(let i=1;i<frames;i++){
        const seed=prior;
        const data=prior=read(i);
        if(data.equals(seed) || Math.min(seed.length,data.length)<262144 || data.length>2097152) continue;
        const text=seed.toString('base64');
        const choice=strategy(text,data);
        assert.equal(strategy(seed,data),choice);
        // Large changes in encoded length are not evidence of large
        // changed area. Count a conservative and a permissive prediction.
        const delta=Math.abs(data.length-seed.length);
        const broad=choice===0 && !seed.subarray(0,4096).equals(data.subarray(0,4096));
        const response=once(worker,'message');
        worker.postMessage({seed:text,data,local:true,cols:128,rows:40,wireSize:4*Math.ceil(data.length/3)});
        const [{patch}]=await response;
        const saved=patch ? data.length-patch.reduce((sum,p)=>sum+p.data.length,0) : 0;
        pairs.push({i,choice,broad,delta,bytes:data.length,patch:!!patch,saved});
      }
      console.log(JSON.stringify({group:basename(dir),scene,pairs}));
    }
  }
} finally {
  const done=once(worker,'exit');
  worker.postMessage({close:true});
  await done;
}

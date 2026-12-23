import assert from 'node:assert/strict';
import {exceedsQuarter, reject} from './front.mjs';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

const a=Buffer.alloc(3841*720), b=Buffer.alloc(a.length);
for(let y=0;y<720;y++) a[y*3841]=b[y*3841]=2;
for(let i=0;i<1281;i++) {
  const y=Math.floor(i/128)*18;
  b[y*3841+1+(i%128)*30]=1;
}
assert.equal(exceedsQuarter(a,b),false); // Up at a cell boundary can be caused by its neighbor.
for(let i=0;i<1280;i++) b[(Math.floor(i/128)*18+1)*3841+30+(i%128)*30]=1;
assert.equal(exceedsQuarter(a,b),false); // Exactly a quarter is allowed.
const row=181*3841;
b[row+30]=1;
assert.equal(exceedsQuarter(a,b),true);
assert.equal(exceedsQuarter(a,b.subarray(0,row+100)),false);
b[row]=0;
assert.equal(exceedsQuarter(a,b),false);
const frames=process.argv[2];
for(const scene of ['topOnly','allRows']) {
  const load=i=>readFileSync(resolve(frames,scene,i+'.png'));
  const seed=load(0).toString('base64'),data=load(1);
  assert.equal(reject(seed,data,'hint'),true);
  for(const mode of ['proof','tight']) {
    assert.equal(reject(seed,data,mode),scene==='allRows');
    assert.equal(reject(seed,data.subarray(0,100),mode),false);
  }
}

// A rejected candidate becomes the next base. Reuse and overwrite the
// returned allocation to catch any retention of a detached or aliased view.
if (process.argv[3]) {
  const {Worker}=await import('node:worker_threads');
  const {once}=await import('node:events');
  const lab=process.argv[3];
  const workers=['kit/base',...['proof','tight','byte','short'].map(n=>resolve(lab,n))]
    .map(root=>new Worker(resolve(root,'lib/png-patch.js')));
  try {
    const read=(scene,i)=>readFileSync(resolve(frames,scene,i+'.png'));
    const first=read('allRows',0), second=read('allRows',1);
    const next=read('topOnly',1);
    for (const w of workers) w.postMessage({seed:first.toString('base64')});
    for(const [index,image] of [second,second,next,first].entries()) {
      if(index===3) {
        for(const w of workers) {
          w.postMessage({discard:true});
          w.postMessage({seed:first.toString('base64')});
        }
      }
      const results=await Promise.all(workers.map(async w=>{
        const data=Buffer.allocUnsafeSlow(image.length);
        image.copy(data);
        w.postMessage({data,wireSize:4*Math.ceil(image.length/3),local:true,cols:128,rows:40},[data.buffer]);
        const [reply]=await once(w,'message');
        new Uint8Array(reply.buffer).fill(0);
        return reply.patch ?? null;
      }));
      for (const result of results.slice(1)) assert.deepEqual(result,results[0]);
      if(index===0) assert.equal(results[0],null);
      if(index===1 || index===3) assert.deepEqual(results[0],[]);
    }
  } finally {
    await Promise.all(workers.map(w=>w.terminate()));
  }
}

// Separate from timing. Count actual strategy choices and verify every adjacent pair.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import assert from 'node:assert/strict';

const lab=process.argv[2];
const {strategy}=await import(resolve('scripts/v8/phase.mjs'));
const methods=['evalDensity','phaseKeep','phaseLate'];
const workers=['kit/base',...methods.map(m=>resolve(lab,m))].map(p=>new Worker(resolve(p,'lib/png-patch.js')));
const pairs=await Promise.all(methods.map(async m=>(await import(resolve(lab,m,'lib/continue.mjs'))).pair));
async function send(worker,seed,image) {
  const data=Buffer.allocUnsafeSlow(image.length);
  image.copy(data);
  const result=once(worker,'message');
  worker.postMessage({seed,data,local:true,cols:128,rows:40,wireSize:4*Math.ceil(data.length/3)},[data.buffer]);
  assert.equal(data.byteLength,0);
  const [{patch,buffer,length}]=await result;
  assert.ok(Buffer.from(buffer,0,length).equals(image));
  return patch??null;
}
for(const scene of 'allRows topOnly after9 after14 after36 banner center low split bottom'.split(' ')){
  const read=i=>readFileSync(resolve(lab,'test',scene,i+'.png'));
  const choices=[0,0,0], skips=[0,0,0];
  let patches=0;
  for(let i=1;i<24;i++){
    const seed=read(i-1).toString('base64'),image=read(i);
    const choice=strategy(seed,image);
    choices[choice]++;
    for(const [k,pair] of pairs.entries()){
      const result=await pair(seed,image,'density');
      assert.equal(result===undefined,choice===1 && k>0);
      if(result?.skip) skips[k]++;
    }
    const [ref,...others]=await Promise.all(workers.map(w=>send(w,seed,image)));
    for(const patch of others) assert.deepEqual(patch,ref);
    if(ref) patches++;
  }
  console.log(JSON.stringify({scene,choices,skips,patches}));
}
for(const worker of workers){
  const done=once(worker,'exit');
  worker.postMessage({close:true});
  assert.deepEqual(await done,[0]);
}

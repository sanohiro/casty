// Audit the full sequence, including the eight warm-up frames, outside timing.
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const lab=process.argv[2];
const modes=['evalDensity','release','poolSeed','combinedRelease'];
async function send(worker,seed,frame) {
  const data=Buffer.allocUnsafeSlow(frame.length);
  frame.copy(data);
  const reply=once(worker,'message');
  worker.postMessage({seed,data,local:true,cols:128,rows:40,wireSize:4*Math.ceil(data.length/3)},[data.buffer]);
  assert.equal(data.byteLength,0);
  const [{patch,buffer,length}]=await reply;
  const returned=Buffer.from(buffer,0,length);
  assert.ok(returned.equals(frame));
  returned.fill(0);
  return patch??null;
}
for (const scene of ['allRows','after14','topOnly']) {
  const frames=Array.from({length:24},(_,i)=>readFileSync(resolve(lab,'test',scene,i+'.png')));
  for (const load of ['idle','rare']) {
    const workers=['kit/base',...modes.map(m=>resolve(lab,m))].map(dir=>
      new Worker(resolve(dir,'lib/png-patch.js')));
    let seeds=0,patches=0;
    for (let i=-8;i<46;i++) {
      const index=1+(i+23)%23;
      const seed=load==='idle'||i===-8||index===1 ? frames[index-1].toString('base64') : undefined;
      const [expected,...others]=await Promise.all(workers.map(w=>send(w,seed,frames[index])));
      for (const actual of others) assert.deepEqual(actual,expected);
      assert.equal(!!expected,scene==='topOnly');
      if (i>=0) {
        if (seed) seeds++;
        if (expected) patches++;
      }
    }
    for (const w of workers) {
      const done=once(w,'exit');
      w.postMessage({close:true});
      assert.deepEqual(await done,[0]);
    }
    console.log(JSON.stringify({scene,load,seeds,patches,checked:54}));
  }
}

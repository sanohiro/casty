// Compare decisions, complete patches and transferred ownership independently.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {setImmediate as tick} from 'node:timers/promises';
import {Worker} from 'node:worker_threads';

const lab=process.argv[2];
const read=(scene,i)=>readFileSync(resolve(lab,'test',scene,i+'.png'));
const [control,trial]=await Promise.all(['evalDensity','release'].map(async name=>
  (await import(resolve(lab,name,'lib/continue.mjs'))).pair));
const workers=['kit/base',resolve(lab,'evalDensity'),resolve(lab,'release')].map(dir=>
  new Worker(resolve(dir,'lib/png-patch.js')));
async function send(worker,seed,image) {
  const data=Buffer.allocUnsafeSlow(image.length);
  image.copy(data);
  const result=once(worker,'message');
  worker.postMessage({seed:seed.toString('base64'),data,local:true,cols:128,rows:40,
    wireSize:4*Math.ceil(data.length/3)},[data.buffer]);
  assert.equal(data.byteLength,0);
  const [{patch,buffer,length}]=await result;
  const returned=Buffer.from(buffer,0,length);
  assert.ok(returned.equals(image));
  returned.fill(0);
  return patch??null;
}
for (const scene of readdirSync(resolve(lab,'test')).sort()) {
  let skips=0,patches=0;
  for (let i=1;i<24;i++) {
    const seed=read(scene,i-1),image=read(scene,i);
    const expected=await control(seed,image,'density');
    const actual=await trial(seed,image,'density');
    await tick();
    assert.deepEqual(actual,expected);
    if (actual.skip) skips++;
    const [base,density,release]=await Promise.all(workers.map(w=>send(w,seed,image)));
    assert.deepEqual(density,base);
    assert.deepEqual(release,base);
    if (base) patches++;
  }
  console.log(JSON.stringify({scene,pairs:23,skips,patches}));
}
for (const worker of workers) {
  const done=once(worker,'exit');
  worker.postMessage({close:true});
  assert.deepEqual(await done,[0]);
}

// Error on either side, including a failed first write while the peer may
// still be inflating. Never detach an error path or a resumed full output.
const broad=read('allRows',0),top=read('topOnly',1);
const transfer=ArrayBuffer.prototype.transfer;
let calls=0;
ArrayBuffer.prototype.transfer=function(n) {
  calls++;
  return transfer.call(this,n);
};
for (const offset of [41,top.length-17]) {
  const bad=Buffer.from(top);
  bad[offset]^=1;
  await assert.rejects(trial(bad,broad,'density'));
  await assert.rejects(trial(broad,bad,'density'));
}
const kept=await trial(broad,top,'density');
await tick();
assert.equal(calls,0);
assert.equal(kept.frame.length,3841*720);
assert.ok((await trial(broad,read('allRows',1),'density')).skip);
await tick();
assert.equal(calls,2);
ArrayBuffer.prototype.transfer=()=>{throw new DOMException('blocked','DataCloneError');};
assert.ok((await trial(broad,read('allRows',1),'density')).skip);
await tick();
ArrayBuffer.prototype.transfer=transfer;
assert.deepEqual(kept,await control(broad,top,'density'));
console.log(JSON.stringify({rejected:4,detached:calls,retained:true,blocked:true}));

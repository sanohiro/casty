// Count retention decisions outside the timed Workers. Never use the probe to verify a hit.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {Worker} from 'node:worker_threads';

const order = JSON.parse(readFileSync('docs/v8/data/cross/m1-predict-24/inputs.json'));
let source = readFileSync('lib/png-patch.js', 'utf8');
function edit(before, after) {
  assert.equal(source.split(before).length, 2, before);
  source = source.replace(before, after);
}
edit('const cropSlots = [];', 'const cropSlots = [], decisions = [];');
edit('const saved = lookupCrop(slot, raw, width);', `
    const prev = cropSlots[slot];
    const pause = prev?.pause ?? 0;
    const last = prev?.last;
    const saved = lookupCrop(slot, raw, width);
    const state = cropSlots[slot];
    const action = saved ? (saved === last?.png ? 'last' : 'older') :
      state.pause === 8 ? 'release' : state.pause ? 'skip' : 'save';
    decisions.push({slot,width,size,action,pause:state.pause,wake:pause > 1 && !state.pause});`);
edit('{ patch, buffer:', '{ decisions:decisions.splice(0), patch, buffer:');

const workers = [
  new Worker(new URL('../../kit/base/lib/png-patch.js', import.meta.url)),
  new Worker(new URL('data:text/javascript;base64,'+Buffer.from(source).toString('base64')))
];
try {
  for (const [scene,[dir,indices]] of Object.entries(order)) {
    const frame = i => readFileSync('kit/cadence/'+dir+'/'+indices[i]+'.png');
    const seed = frame(0).toString('base64');
    for (const worker of workers) worker.postMessage({seed});
    const frames = [];
    for (let i=1; i<indices.length; i++) {
      const data = frame(i);
      const [base, trial] = await Promise.all(workers.map(async worker => {
        worker.postMessage({data,local:true,cols:128,rows:40,wireSize:4*Math.ceil(data.length/3)});
        return (await once(worker,'message'))[0];
      }));
      assert.ok(base.patch?.length);
      assert.deepEqual(trial.patch,base.patch);
      frames.push(trial.decisions);
    }
    console.log(JSON.stringify({scene,frames}));
  }
} finally {
  await Promise.all(workers.map(worker => worker.terminate()));
}

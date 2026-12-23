// Measure first comparisons without Worker construction or module loading.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {Worker} from 'node:worker_threads';

const roots = process.argv.slice(2);
const frames = Array.from({length:7}, (_,i) =>
  readFileSync(new URL('../../kit/cadence/cadenceFull/'+i+'.png', import.meta.url)));
const seed = frames[0].toString('base64');
for (let run=0; run<12; run++) {
  let expected;
  for (let k=0; k<roots.length; k++) {
    const index = (k+run)%roots.length;
    const worker = new Worker(resolve(roots[index],'lib/png-patch.js'));
    try {
      await once(worker,'online');
      // Discard and send invalid data to synchronize before any valid PNG.
      worker.postMessage({discard:true,data:Buffer.alloc(1)});
      const [ready] = await once(worker,'message');
      assert.equal(ready.patch,null);
      const patches = [], ms = [];
      const start = performance.now();
      worker.postMessage({seed});
      for (const frame of frames.slice(1)) {
        const data = Buffer.allocUnsafeSlow(frame.length);
        frame.copy(data);
        worker.postMessage({data,wireSize:4*Math.ceil(data.length/3),cols:128,rows:40,local:true},[data.buffer]);
        const [reply] = await once(worker,'message');
        ms.push(performance.now()-start);
        assert.ok(reply.patch?.length);
        patches.push(reply.patch);
      }
      if (expected) assert.deepEqual(patches,expected);
      expected = patches;
      console.log(JSON.stringify({run,index,ms}));
    } finally {
      await worker.terminate();
    }
  }
}

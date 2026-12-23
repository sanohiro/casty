// Count payload held in the second slot after each frame, outside timing.
import {readdirSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {once} from 'node:events';
import {Worker} from 'node:worker_threads';
import assert from 'node:assert/strict';

const [inputs,...roots] = process.argv.slice(2);
const workers = roots.map(root => new Worker(resolve(root,'lib/counted.js')));
try {
  for (const scene of readdirSync(inputs).sort()) {
    const read = i => readFileSync(resolve(inputs,scene,i+'.png'));
    const stats = [];
    for (const worker of workers) worker.postMessage({seed:read(0).toString('base64')});
    for (let i=1; i<24; i++) {
      const data = read(i);
      const replies = await Promise.all(workers.map(async worker => {
        worker.postMessage({data,wireSize:4*Math.ceil(data.length/3),cols:128,rows:40,local:true});
        return (await once(worker,'message'))[0];
      }));
      assert.ok(replies[0].patch?.length);
      assert.deepEqual(replies[0].patch,replies[1].patch);
      stats.push(replies.map(reply => reply.stats));
    }
    console.log(JSON.stringify({scene,stats}));
  }
} finally {
  await Promise.all(workers.map(worker => worker.terminate()));
}

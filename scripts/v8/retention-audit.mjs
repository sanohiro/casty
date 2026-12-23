// Count cache use without timing or the sender's motion/backoff decisions.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';

const [lab,...dirs] = process.argv.slice(2);
const workers = ['kit/base','.',resolve(lab,'four'),resolve(lab,'combined'),resolve(lab,'gated')].map(root => {
  let code = readFileSync(resolve(root,'lib/png-patch.js'),'utf8');
  code = 'let crops=0, frames=0, bytes=0;\n'+code
    .replace('if (saved) return copyBytes(saved);','if (saved) { crops++; return copyBytes(saved); }')
    .replace('patch = hit.patch;', 'frames++; patch = hit.patch;')
    .replace('memo.bytes += size;', 'memo.bytes += size; bytes += size;')
    .replace('{ patch, buffer:', '{ patch, crops, frames, bytes, buffer:')
    .replace('if (discard || seed) {','if (discard || seed) { crops=frames=bytes=0;');
  assert.ok(code.includes('{ patch, crops, frames, bytes, buffer:'));
  return new Worker(new URL('data:text/javascript;base64,'+Buffer.from(code).toString('base64')));
});
try {
  for (const dir of dirs) {
    for (const scene of readdirSync(dir).filter(x => x !== 'profile').sort()) {
      const input = i => readFileSync(resolve(dir,scene,i+'.png'));
      for (const worker of workers) worker.postMessage({seed:input(0).toString('base64')});
      let counts, patches = 0;
      for (let i=1;i<24;i++) {
        const data = input(i);
        const replies = await Promise.all(workers.map(async worker => {
          worker.postMessage({data,local:true,cols:128,rows:40,wireSize:4*Math.ceil(data.length/3)});
          return (await once(worker,'message'))[0];
        }));
        if (replies[0].patch) patches++;
        for (const r of replies.slice(1)) assert.deepEqual(r.patch,replies[0].patch);
        counts = replies.slice(1).map(({crops,frames,bytes})=>({crops,frames,bytes}));
      }
      console.log(JSON.stringify({scene,patches,counts}));
    }
  }
} finally {
  await Promise.all(workers.map(worker=>worker.terminate()));
}

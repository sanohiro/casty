// Export forced Worker plans for a separate decoder timing pass.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';

const [dir, lab, out] = process.argv.slice(2);
for (const scene of process.env.SCENES.split(',')) {
  const dest = resolve(out, scene);
  mkdirSync(dest, {recursive:true});
  const full = Array.from({length:24},(_,i) => resolve(dir,scene,i+'.png'));
  const manifest = {full};
  for (const mode of ['base','rle','huffman']) {
    const worker = new Worker(resolve(lab,mode,'lib/png-patch.js'));
    const plan = manifest[mode] = [];
    try {
      worker.postMessage({seed:readFileSync(full[0],'base64')});
      for (let i=1;i<full.length;i++) {
        const data = readFileSync(full[i]);
        worker.postMessage({data,wireSize:4*Math.ceil(data.length/3),cols:128,rows:40,local:true});
        const [reply] = await once(worker,'message');
        assert.notEqual(reply.patch,null);
        plan.push(reply.patch?.map((p,j) => {
          const path = resolve(dest,mode+'-'+i+'-'+j+'.png');
          writeFileSync(path,p.data);
          return {x:p.col*10,y:p.row*18,path};
        }) ?? null);
      }
    } finally { await worker.terminate(); }
  }
  writeFileSync(resolve(dest,'manifest.json'),JSON.stringify(manifest));
}

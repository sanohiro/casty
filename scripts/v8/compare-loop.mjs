// Benchmark comparison without inflation. Use identical decoded inputs.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
const [dir, ...paths] = process.argv.slice(2);
const variants = await Promise.all(paths.map(path => {
  const src = readFileSync(resolve(path, 'lib/png-patch.js'), 'utf8').split("parentPort.on('message'")[0];
  return import('data:text/javascript;base64,' + Buffer.from(src+'export {decode,compare}').toString('base64'));
}));
for (const scene of ['embedded','platform','animation','gallery','sprite','ad','hud','feed']) {
  const frames = Array.from({length: 8}, (_, i) => variants[0].decode(readFileSync(resolve(dir,scene,i+'.png'))));
  const run = v => frames.slice(1).map(f => v.compare(frames[0], f,128,40,true,Infinity,false));
  const expected = run(variants[0]);
  const samples = variants.map(() => []);
  for (let j = -4; j < 12; j++) {
    for (let k = 0; k < variants.length; k++) {
      const idx = (j + k + 4) % variants.length;
      const t = performance.now();
      const output = run(variants[idx]);
      const ms = (performance.now()-t)/7;
      assert.ok(isDeepStrictEqual(output, expected), scene + " variant " + idx);
      if (j >= 0) samples[idx].push(+ms.toFixed(4));
    }
  }
  console.log(JSON.stringify({scene, samples}));
}

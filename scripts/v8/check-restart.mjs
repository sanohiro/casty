import {indexBlocks,unpackIDAT,resume} from './restart.mjs';
import {readFileSync, readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {inflateSync} from 'node:zlib';
import assert from 'node:assert/strict';

const root = process.argv[2];
const offsets = Array(8).fill(0);
for (const scene of readdirSync(root).sort()) {
  if (scene === 'profile') continue;
  const load = i => unpackIDAT(readFileSync(resolve(root,scene,i+'.png')));
  const first = load(0), base = inflateSync(first);
  const blocks = indexBlocks(first);
  for (const p of blocks) {
    assert.ok(resume(first, base, p, base.length).equals(base.subarray(p.out)));
    offsets[p.bit & 7]++;
  }
  let resumed = 0, skipped = 0;
  for (let i=1; i<24; i++) {
    const data = load(i);
    if (data.equals(first)) continue;
    const point = blocks.findLast(p => p.out < base.length && p.bit <= data.length*8 &&
      !data.compare(first,0,Math.ceil(p.bit/8),0,Math.ceil(p.bit/8)));
    if (!point) continue;
    const tail = resume(data, base, point, base.length);
    assert.ok(Buffer.concat([base.subarray(0,point.out),tail]).equals(inflateSync(data)));
    resumed++;
    skipped += point.out;
  }
  console.log(JSON.stringify({scene, blocks:blocks.length, resumed, rows:Math.round(skipped/(resumed||1)/3841)}));
}
assert.ok(offsets.every(Boolean));
console.error(offsets);

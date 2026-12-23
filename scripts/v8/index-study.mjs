// Verify block coordinates before timing both parsers on the same zlib streams.
import { readFileSync,readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { constants,deflateSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { indexBlocks,unpackIDAT } from './restart.mjs';
import { fastIndex } from './fast-index.mjs';

let checked=0, points=0;
function check(data,limit) {
  const blocks=indexBlocks(data,limit);
  assert.deepEqual(fastIndex(data,limit),blocks);
  checked++;
  points+=blocks.length;
}
const input=Buffer.alloc(512*1024);
for (let i=0;i<input.length;i++) input[i]=(i*131+i*i+(i>>12))&255;
for (const options of [{level:0},{strategy:constants.Z_FIXED},{level:1},{level:9}])
  check(deflateSync(input,options));
const cases=[];
for (const dir of process.argv.slice(2)) {
  for (const scene of readdirSync(dir).filter(s=>s!=='profile').sort()) {
    for (let i=0;i<24;i++) {
      const data=unpackIDAT(readFileSync(resolve(dir,scene,i+'.png')));
      check(data);
      if (i) continue;
      check(data,data.length>>>1);
      if (['ad','ads','film','tile580','bottomvideo','gallery'].includes(scene))
        cases.push({scene,data});
    }
  }
}
console.error({checked,points});
for (const {scene,data} of cases) {
  const samples=[[],[]];
  for (let i=-3;i<12;i++) {
    for (const k of [i&1,1-(i&1)]) {
      const fn=k ? fastIndex:indexBlocks;
      const start=performance.now();
      const count=fn(data).length;
      const elapsed=performance.now()-start;
      assert.ok(count);
      if (i>=0) samples[k].push(+elapsed.toFixed(4));
    }
  }
  console.log(JSON.stringify({scene,samples}));
}

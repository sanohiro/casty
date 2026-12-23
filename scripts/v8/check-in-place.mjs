// Check every restart offset and both exits with a nonzero buffer offset.
import assert from 'node:assert/strict';
import { constants, deflateSync, inflateSync } from 'node:zlib';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { indexBlocks, unpackIDAT } from './restart.mjs';
const [dir, build] = process.argv.slice(2);
const { resumeInPlace } = await import(resolve(build,'inPlace/lib/restart.mjs'));
const counts = Array(8).fill(0);
let errors=0;
function check(data) {
  const bytes=inflateSync(data);
  const storage=Buffer.concat([Buffer.alloc(17,71),data,Buffer.alloc(19,33)]);
  const input=storage.subarray(17,-19);
  const pristine=Buffer.from(storage);
  for (const {bit,out} of indexBlocks(data)) {
    const point={bit,out};
    assert.ok(resumeInPlace(input,bytes,point,bytes.length).equals(bytes.subarray(out)));
    assert.ok(storage.equals(pristine));
    input[input.length-1]^=1;
    const damaged=Buffer.from(storage);
    assert.throws(()=>resumeInPlace(input,bytes,point,bytes.length),{code:'Z_DATA_ERROR'});
    assert.ok(storage.equals(damaged));
    input[input.length-1]^=1;
    counts[bit&7]++;
    errors++;
  }
}
const pixels=Buffer.alloc(250000);
let seed=123;
for(let i=0;i<pixels.length;i++) {
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  pixels[i]=seed>>>(i%3?28:24);
}
for(const opts of [{level:0},{level:1},{level:6},{level:9},{strategy:constants.Z_FIXED},
                   {strategy:constants.Z_RLE},{strategy:constants.Z_HUFFMAN_ONLY}])
  check(deflateSync(pixels,opts));
for(const scene of ['ad','ads','film','sprite','article','gallery'])
  check(unpackIDAT(readFileSync(resolve(dir,scene,'0.png'))));
assert.ok(counts.every(Boolean));
console.log(JSON.stringify({node:process.version,counts,errors}));

// Exercise restart points independently of Chrome's choice of DEFLATE blocks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { constants, deflateSync, inflateSync } from 'node:zlib';
import { indexBlocks, resume, partial } from './restart.mjs';

let seed = 941;
const bytes = Buffer.alloc(400000);
for (let i=0; i<bytes.length; i++) {
  seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
  bytes[i] = i % 120000 < 60000 ? seed >>> 24 : seed >>> 28;
}
for (const options of [{level:0}, {level:1}, {level:6}, {level:9},
  {strategy:constants.Z_FIXED}, {strategy:constants.Z_RLE}, {strategy:constants.Z_HUFFMAN_ONLY}]) {
  test('resume '+JSON.stringify(options), () => {
    const data = deflateSync(bytes, options);
    const points = indexBlocks(data);
    assert.ok(points.length);
    for (const point of points) {
      const suffix = resume(data,bytes,point,bytes.length);
      assert.ok(suffix.equals(bytes.subarray(point.out)));
    }
    const other = Buffer.from(bytes);
    other[350000] ^= 1;
    const next = deflateSync(other,options);
    const base = {compressed:data,pixels:bytes};
    const actual = partial(next,base,bytes.length);
    assert.ok(actual?.equals(inflateSync(next)));
    next[next.length-1] ^= 1;
    assert.throws(() => partial(next,base,bytes.length), {code:'Z_DATA_ERROR'});
    const early = Buffer.from(other);
    early[3] ^= 8;
    assert.equal(partial(deflateSync(early,options),base,bytes.length),undefined);
  });
}

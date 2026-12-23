// Cross-check prefix checksums with zlib and a separate scalar implementation.
import assert from 'node:assert/strict';
import { deflateSync,inflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { indexBlocks,unpackIDAT } from './restart.mjs';
import { grouped,prefixSum } from './prefix-sum.mjs';

function scalar(bytes) {
  let a=1,b=0;
  for (let i=0;i<bytes.length;) {
    const end=Math.min(bytes.length,i+5552);
    while(i<end) { a+=bytes[i++]; b+=a; }
    a%=65521;
    b%=65521;
  }
  return b*65536+a;
}
let checks=0;
for (const size of [0,1,3,4,5,2047,2048,2049,5552,65520,65521,65522,131077]) {
  for (const value of [0,1,255,-1]) {
    const pixels=Buffer.alloc(size,value);
    if (value<0) for(let j=0;j<size;j++) pixels[j]=(j*93+(j>>3))&255;
    const base={pixels,compressed:deflateSync(pixels)};
    for (const out of new Set([0,size>>1,Math.ceil(size/2),Math.max(0,size-1),size])) {
      const stream=deflateSync(pixels.subarray(0,out));
      const expected=stream.readUInt32BE(stream.length-4);
      assert.equal(grouped(pixels.subarray(0,out)),expected);
      assert.equal(prefixSum(base,out),expected);
      checks++;
    }
  }
}
console.error({checks});
for (const [dir,scene] of [['tiles','tile580'],['frames','ad'],['frames','ads'],['holdout','bottomvideo']]) {
  const png=i=>unpackIDAT(readFileSync(resolve(process.argv[2],dir,scene,i+'.png')));
  const compressed=png(0),pixels=inflateSync(compressed),base={pixels,compressed};
  const blocks=indexBlocks(compressed);
  const next=png(1);
  const point=blocks.findLast(p=>compressed.subarray(0,Math.ceil(p.bit/8)).equals(next.subarray(0,Math.ceil(p.bit/8))));
  for (const {out} of blocks) assert.equal(prefixSum(base,out),scalar(pixels.subarray(0,out)));
  const out=point.out;
  const bytes=pixels.subarray(0,out);
  const expected=scalar(bytes);
  const modes=[()=>scalar(bytes),()=>grouped(bytes),()=>prefixSum(base,out)];
  const samples=modes.map(()=>[]);
  for(let j=0;j<15;j++) for(let i=0;i<3;i++) {
    const k=(i+j)%3;
    const start=performance.now();
    const sum=modes[k]();
    if(j>=3) samples[k].push(+(performance.now()-start).toFixed(4));
    assert.equal(sum,expected);
  }
  console.log(JSON.stringify({scene,out,size:pixels.length,checked:blocks.length,samples}));
}

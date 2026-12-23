// Compare loop organization and bytewise addition without measuring inflation.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { expand } from './expand.mjs';
import { unpackIDAT } from './restart.mjs';

function restoreLine(input, output, src, dst, count) {
  for (let i=0;i<count;i++) {
    const a = input.getUint32(src+i*4,true), b = output[dst-count+i];
    output[dst+i] = (((a&0xff00ff)+(b&0xff00ff))&0xff00ff) |
                    (((a&0xff00ff00)+(b&0xff00ff00))&0xff00ff00);
  }
}
function highBit(input, output, src, dst, count) {
  for (let i=0;i<count;i++) {
    const a = input.getUint32(src+i*4,true), b = output[dst-count+i];
    output[dst+i] = ((a&0x7f7f7f7f)+(b&0x7f7f7f7f)) ^ ((a^b)&0x80808080);
  }
}
function lineLoop(rows,w,h,line) {
  const stride = w*3;
  const bytes = Buffer.allocUnsafeSlow(h*stride);
  const input = new DataView(rows.buffer,rows.byteOffset,rows.length);
  const output = new Uint32Array(bytes.buffer);
  for (let y=0;y<h;y++) {
    const src = y*(stride+1)+1, dst = y*stride;
    if (!y || rows[src-1]===0) rows.copy(bytes,dst,src,src+stride);
    else line(input,output,src,dst/4,stride/4);
  }
  return bytes;
}
function packed(rows,w,h) {
  const stride = w*3;
  const bytes = Buffer.allocUnsafeSlow(h*stride);
  const input = new DataView(rows.buffer,rows.byteOffset,rows.length);
  const output = new Uint32Array(bytes.buffer);
  for (let y=0;y<h;y++) {
    const src = y*(stride+1)+1, dst = y*stride;
    if (!y || rows[src-1]===0) rows.copy(bytes,dst,src,src+stride);
    else {
      for (let j=0;j<stride;j+=4) {
        const off = (dst+j)>>>2;
        const a = input.getUint32(src+j,true), b = output[off-stride/4];
        output[off] = ((a&0x7f7f7f7f)+(b&0x7f7f7f7f)) ^ ((a^b)&0x80808080);
      }
    }
  }
  return bytes;
}
const paths = [
  rows=>expand(rows,1280,720,'words'),
  rows=>lineLoop(rows,1280,720,restoreLine),
  rows=>lineLoop(rows,1280,720,highBit),
  rows=>packed(rows,1280,720)
];
for (const scene of ['film','ad','animation']) {
  const frames = Array.from({length:8},(_,i)=>inflateSync(unpackIDAT(
    readFileSync(resolve(process.argv[2],scene,i+'.png')))));
  for (const rows of frames) {
    const expected = expand(rows,1280,720,'bytes');
    for (const path of paths) assert.ok(path(rows).equals(expected));
  }
  const samples = paths.map(()=>[]);
  for (let j=0;j<16;j++) {
    for (let i=0;i<paths.length;i++) {
      const index = (j+i)%paths.length;
      const start = performance.now();
      for (const rows of frames) paths[index](rows).buffer.transfer(0);
      if (j>=4) samples[index].push(+((performance.now()-start)/frames.length).toFixed(5));
    }
  }
  console.log(JSON.stringify({scene,samples}));
}

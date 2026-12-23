// Crop actual uniform Up/None scanlines at the right edge. The left pixels
// retain the same filtered representation when the stride changes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { unpackIDAT } from './restart.mjs';
import { expand as view } from './view-rows.mjs';
import { expand as split } from './strip-rows.mjs';

function aligned(rows,w,h,mode,spare) {
  const stride=w*3;
  const rgb=spare.subarray(0,stride*h);
  const input=new DataView(rows.buffer,rows.byteOffset,rows.length);
  const output=new DataView(rgb.buffer,rgb.byteOffset,rgb.length);
  const words=new Uint32Array(rgb.buffer,rgb.byteOffset,rgb.length>>>2);
  for(let y=0;y<h;y++) {
    const src=y*(stride+1)+1,dst=y*stride;
    if (!y || !rows[src-1]) {
      rows.copy(rgb,dst,src,src+stride);
      continue;
    }
    let j=0;
    for(;j<(-dst&3);j++) rgb[dst+j]=rows[src+j]+rgb[dst-stride+j];
    for(;j+4<=stride;j+=4) {
      const a=input.getUint32(src+j,true), b=output.getUint32(dst-stride+j,true);
      words[(dst+j)>>>2]=((a&0x7f7f7f7f)+(b&0x7f7f7f7f)) ^ ((a^b)&0x80808080);
    }
    for(;j<stride;j++) rgb[dst+j]=rows[src+j]+rgb[dst-stride+j];
  }
  return rgb;
}

for (const [folder,width,height] of [['frames',1280,720],['retina',2560,1440]]) {
  const raw=inflateSync(unpackIDAT(readFileSync(resolve(process.argv[2],folder,'film','0.png'))));
  const full=view(raw,width,height);
  for (const w of [width-3,width-2,width-1,width]) {
    const stride=w*3;
    const rows=Buffer.alloc((stride+1)*height),expected=Buffer.alloc(stride*height);
    for (let y=0;y<height;y++) {
      const at=y*(width*3+1);
      raw.copy(rows,y*(stride+1),at,at+stride+1);
      full.copy(expected,y*stride,y*width*3,y*width*3+stride);
    }
    const paths=[[view,'view'],[split,'split'],[split,'strip'],[aligned,'aligned']];
    const samples=paths.map(()=>[]);
    const spare=Buffer.allocUnsafeSlow(rows.length+1);
    for(let j=0;j<20;j++) for(let i=0;i<4;i++) {
      const k=(j+i)%4,[fn,mode]=paths[k];
      if(j<4) spare.fill(j*67);
      const start=performance.now();
      const result=fn(rows,w,height,mode,spare);
      const elapsed=performance.now()-start;
      if(j>=8) samples[k].push(+elapsed.toFixed(4));
      assert.ok(expected.equals(result));
    }
    console.log(JSON.stringify({scene:w+'x'+height,filter:raw[0],samples}));
  }
}

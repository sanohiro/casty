// Exercise the unmodified Worker with 37 cycling cursor updates and periodic reseeding.
// No live page, terminal, CDP traffic, or real browser data.
import {writeFileSync} from 'node:fs';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {resolve} from 'node:path';
import {deflateSync,crc32} from 'node:zlib';
import assert from 'node:assert/strict';
const width=960, height=540, stride=width*3+1;
const raw=Buffer.alloc(height*stride);
let state=123;
for(let r=0;r<height;r++) {
  raw[r*stride]=2;
  if(r%12<4) for(let k=1;k<stride;k++) {
    state = (Math.imul(state,1664525)+1013904223)>>>0;
    raw[r*stride+k]=state>>>30;
  }
}
function png(i){
  const f=Buffer.from(raw);
  if(i>=0){
    const pos=458*stride+1+3*(120+12*i);
    for(let k=0;k<9;k++) { f[pos+k]+=101; f[pos+24*stride+k]-=101; }
  }
  const bytes=deflateSync(f,{level:1});
  const h=Buffer.alloc(41);
  Buffer.from('89504e470d0a1a0a','hex').copy(h);
  h.writeUInt32BE(13,8);h.write('IHDR',12);
  h.writeUInt32BE(width,16);h.writeUInt32BE(height,20);h.writeUInt32BE(0x08020000,24);
  h.writeUInt32BE(crc32(h.subarray(12,29)),29);
  h.writeUInt32BE(bytes.length,33);h.write('IDAT',37);
  const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(bytes,crc32(Buffer.from('IDAT'))));
  return Buffer.concat([h,bytes,crc,Buffer.from('0000000049454e44ae426082','hex')]);
}
const seed=png(-1).toString('base64');
const data=Array.from({length:37},(_,i)=>png(i));
const worker=new Worker(resolve(process.argv[2] || '.', 'lib/png-patch.js'),{execArgv:[]});
await once(worker,'online');
const profile=process.argv[3] ? await worker.startCpuProfile({sampleInterval:1}) : null;
let slot=new ArrayBuffer(Math.max(...data.map(x=>x.length))+4096);
let count=0;
const timings=[];
for (const cycles of [1500,80,80,80,80,80,80]){
  worker.postMessage({seed});
  for(let i=0;i<cycles;i++){
    const f=data[i%data.length];
    const bytes=Buffer.from(slot,0,f.length);
    f.copy(bytes);
    const t=performance.now();
    worker.postMessage({data:bytes,wireSize:4*Math.ceil(f.length/3),cols:80,rows:30,local:true},[slot]);
    const [{patch,buffer}]=await once(worker,'message');
    timings.push(performance.now()-t);
    assert.equal(patch?.length,1);
    slot=buffer;
    count++;
  }
}
if(profile)writeFileSync(process.argv[3],await profile.stop(),{flag:'wx'});
worker.postMessage({close:true});
const [exit]=await once(worker,'exit');
assert.equal(exit,0);
const sorted=timings.slice(100).sort((a,b)=>a-b);
console.log('RESULT',JSON.stringify({frames:count,firstPNG:data[0].length,
  p50:sorted[sorted.length>>1],p95:sorted[Math.ceil(sorted.length*0.95)-1]}));

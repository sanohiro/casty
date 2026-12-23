// Standalone experiment. Use plain Node for timings, --print-opt-code separately.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';

function packedBE(a,b,c,n) {
  for(let i=0;i<n;i+=4) {
    const x=a.getUint32(i), y=b.getUint32(i), z=c.getUint32(i);
    const lo=256+(x&0xff00ff)+(z&0xff00ff)-(y&0xff00ff);
    const hi=65536+(x&~0xff00ff)+(z&~0xff00ff)-(y&~0xff00ff);
    c.setUint32(i,(lo&0xff00ff)|(hi&~0xff00ff));
  }
}
function packedLE(a,b,c,n) {
  for(let i=0;i<n;i+=4) {
    const x=a.getUint32(i,true), y=b.getUint32(i,true), z=c.getUint32(i,true);
    const lo=256+(x&0xff00ff)+(z&0xff00ff)-(y&0xff00ff);
    const hi=65536+(x&~0xff00ff)+(z&~0xff00ff)-(y&~0xff00ff);
    c.setUint32(i,(lo&0xff00ff)|(hi&~0xff00ff),true);
  }
}
function packedFlag(a,b,c,n,le) {
  for(let i=0;i<n;i+=4) {
    const x=a.getUint32(i,le), y=b.getUint32(i,le), z=c.getUint32(i,le);
    const lo=256+(x&0xff00ff)+(z&0xff00ff)-(y&0xff00ff);
    const hi=65536+(x&~0xff00ff)+(z&~0xff00ff)-(y&~0xff00ff);
    c.setUint32(i,(lo&0xff00ff)|(hi&~0xff00ff),le);
  }
}
function packedDispatch(a,b,c,n,le) {
  if(le) packedLE(a,b,c,n);
  else packedBE(a,b,c,n);
}
const n=Number(process.argv[2]||4096);
assert.ok([32,512,4096].includes(n));
const count=64*1024*1024/n+1;
const view=(k)=>new DataView(new ArrayBuffer(n+k),k);
const a=view(1),b=view(2),c=view(3);
let seed=42;
const random=()=> (seed=Math.imul(1664525,seed)+1013904223|0)>>>24;
for(let i=0;i<n;i++)for(const v of [a,b,c])v.setUint8(i,random());
const expected=new Uint8Array(c.buffer,3).slice();
const variants=[packedBE,packedLE,packedFlag,packedDispatch];
for(const fn of variants)for(let j=0;j<32;j++){
  for(let i=0;i<n;i++) expected[i]+=a.getUint8(i)-b.getUint8(i);
  fn(a,b,c,n,!!(j&1));
  assert.deepEqual(new Uint8Array(c.buffer,3),expected);
}
function measure(fn,count) {
  const start=performance.now();
  for(let j=0;j<count;j++)fn(a,b,c,n,!!(j&1));
  const ms=performance.now()-start;
  for(let i=0;i<n;i++) expected[i]+=count*(a.getUint8(i)-b.getUint8(i));
  assert.deepEqual(new Uint8Array(c.buffer,3),expected);
  return ms;
}
for(const fn of variants)measure(fn,8192);
for(let r=0;r<12;r++){
  for(let i=0;i<4;i++){
    const fn=variants[(i+r)%4];
    const ms=measure(fn,count);
    console.log(JSON.stringify({node:process.version,v8:process.versions.v8,arch:process.arch,
      run:r+1,fn:fn.name,n,bytes:count*n,ms}));
  }
}

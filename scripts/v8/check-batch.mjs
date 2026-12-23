// Exercise collisions, repeated words and matches at both legal endpoints.
import assert from 'node:assert/strict';
import {middle} from './row-middle.mjs';
import {batchWindow,skipWindow,viewWindow} from './row-batch.mjs';
let seed=2121;
const random=()=> (seed=Math.imul(1664525,seed)+1013904223|0)>>>24;
const bytes=()=>Buffer.from(Array.from({length:6144},random));
function check(a,b){
  const hay=a.toString('base64'),needles=b.toString('base64');
  // A centered 8192-character window occupies the entire input.
  const expected=middle(hay,needles,4096,8);
  for(const fn of [batchWindow,skipWindow,viewWindow])
    assert.equal(fn(hay,needles,8),expected,fn.name);
  return expected;
}
for(const x of [0,255,0xaa])assert.equal(check(Buffer.alloc(6144,x),Buffer.alloc(6144,x)),255);
for(let r=0;r<256;r++){
  const a=bytes(),b=bytes();
  if(r%3===0)b.fill(0);
  if(r%5===0)for(let i=0;i<b.length;i+=2)b[i]=0;
  let forced=0;
  for(let j=0;j<8;j++){
    if(random()>160)continue;
    const p=384+j*768,offset=j===0?0:j===7?6138:768*j,shift=(r+j)%8;
    for(let k=0;k<6;k++)a[offset+k]=b.readUInt16LE(p+k)>>>shift;
    forced|=1<<j;
  }
  assert.equal(check(a,b)&forced,forced);
}

// Separate modulus interval from grouping. Build monomorphic loop copies
// before warmup so the interval is constant in each optimized function.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { unpackIDAT } from './restart.mjs';
import { grouped } from './prefix-sum.mjs';

function scalar(bytes) {
  let a=1,b=0;
  for (let i=0;i<bytes.length;) {
    const end=Math.min(bytes.length,i+5552);
    while(i<end) {
      a+=bytes[i++];
      b+=a;
    }
    a%=65521;
    b%=65521;
  }
  return b*65536+a;
}
function specialize(fn,interval) {
  const name=fn.name+interval;
  const source=fn.toString().replace('function '+fn.name,'function '+name)
    .replace(/i\+(5552|2048)/,'i+'+interval);
  return Function('"use strict";return ('+source+')')();
}
const intervals=process.env.BOUNDS ? [1024,2048,3072,3840,3852,3856,4096,5552] : [5552,4096,2048];
const modes=[scalar,grouped].flatMap(fn=>intervals.map(n=>specialize(fn,n)));
const size=1876467;
const pixels=inflateSync(unpackIDAT(readFileSync(resolve(process.argv[2],'tile580','0.png'))));
const tile=pixels.subarray(0,size);
const order=process.env.REVERSE ? [['all255',Buffer.alloc(size,255)],['tileAfter',tile]] :
  [['tile580',tile],['all255',Buffer.alloc(size,255)],['tileAgain',tile]];
for(const [scene,bytes] of order) {
  if (process.env.BOUNDS) console.error('stage='+scene);
  const expected=scalar(bytes);
  const samples=modes.map(()=>[]);
  for (let j=0;j<6+Math.max(12,modes.length);j++) for (let i=0;i<modes.length;i++) {
    const k=(i+j)%modes.length;
    const t=performance.now();
    const value=modes[k](bytes);
    if (j>=6) samples[k].push(+(performance.now()-t).toFixed(4));
    assert.equal(value,expected);
  }
  console.log(JSON.stringify({scene,modes:modes.map(fn=>fn.name),samples}));
}

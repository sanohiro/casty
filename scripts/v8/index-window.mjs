// How much verified data does the first 32 KiB step leave unindexed?
import assert from 'node:assert/strict';
import { readFileSync,readdirSync } from 'node:fs';
import { resolve,basename } from 'node:path';
import { inflateSync } from 'node:zlib';
import { fastIndex } from './fast-index.mjs';
import { deferred,unpackIDAT,resume } from './restart.mjs';

function sameBits(a,b,bit) {
  const i=bit>>>3;
  return i<b.length && !a.compare(b,0,i,0,i) && !((a[i]^b[i])&((1<<(bit&7))-1));
}
for (const dir of process.argv.slice(2)) {
  for (const scene of readdirSync(dir).sort()) {
    if (scene==='profile') continue;
    const read=i=>unpackIDAT(readFileSync(resolve(dir,scene,i+'.png')));
    const compressed=read(0);
    if (compressed.length<131072) continue;
    const pixels=inflateSync(compressed);
    const base={compressed,pixels};
    const points=fastIndex(compressed).filter(p=>p.out>=pixels.length/5 && p.out<pixels.length);
    const samples=[];
    for(let i=1;i<24;i++) {
      const data=read(i);
      if (data.equals(compressed)) continue;
      deferred(data,base,pixels.length);
      const limit=base.limit;
      if (!limit) continue;
      const exact=points.findLast(p=>sameBits(compressed,data,p.bit));
      if (!exact) continue;
      const full=inflateSync(data);
      const suffix=resume(data,pixels,exact,full.length);
      assert.ok(suffix.equals(full.subarray(exact.out)));
      assert.equal(pixels.compare(full,0,exact.out,0,exact.out),0);
      const byte=points.findLast(p=>p.bit<=data.length*8 &&
        !compressed.compare(data,0,Math.ceil(p.bit/8),0,Math.ceil(p.bit/8)));
      let common=limit;
      while (common<Math.min(data.length,compressed.length) && data[common]===compressed[common]) common++;
      samples.push({i,limit,common,bit:exact.bit,out:exact.out,byte:byte?.out||0});
    }
    if(!samples.length) continue;
    const plans=[];
    for (const first of [0,1]) {
      const limit=samples[first]?.limit;
      if (!limit) continue;
      for (const extra of [0,4096,16384,32768,65536]) {
        const stop=points.findLast(p=>p.bit<=(limit+extra)*8)?.out||0;
        const chosen=samples.slice(first+1);
        plans.push({first:samples[first].i,limit,extra,stop,
          byte:chosen.reduce((n,p)=>n+Math.min(stop,p.byte),0),
          bits:chosen.reduce((n,p)=>n+Math.min(stop,p.out),0)});
      }
    }
    console.log(JSON.stringify({dir:basename(dir),scene,size:pixels.length,points:points.map(p=>[Math.ceil(p.bit/8),p.out]),samples,plans}));
  }
}

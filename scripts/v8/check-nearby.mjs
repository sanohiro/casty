// Use zlib's trailer as an independent reference at every tested offset.
import assert from 'node:assert/strict';
import { deflateSync,inflateSync } from 'node:zlib';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { unpackIDAT } from './restart.mjs';
const [root,sweep]=process.argv.slice(2);
const {nearby}=await import(resolve(root,'nearby/lib/prefix-sum.mjs'));
let checks=0;
function verify(pixels,offsets) {
  const trailer=data=>{
    const packed=deflateSync(data,{level:0});
    return packed.readUInt32BE(packed.length-4);
  };
  const compressed=deflateSync(pixels);
  const targets=[...new Set(offsets.filter(i=>i>=0&&i<=pixels.length))].sort((a,b)=>a-b);
  const expected=targets.map(out=>trailer(pixels.subarray(0,out)));
  const blocks=targets.map(out=>({out,sum:null}));
  const base={pixels,compressed,blocks};
  const order=blocks.map((_,i)=>i);
  for (const indexes of [order,[...order].reverse(),order.slice().sort((a,b)=>((a*17)%31)-((b*17)%31))]) {
    for(const p of blocks)p.sum=null;
    for (const j of indexes) {
      const p=blocks[j];
      p.sum=nearby(base,p.out);
      assert.equal(p.sum,expected[j]);
      assert.equal(nearby(base,p.out),expected[j]);
      checks+=2;
    }
  }
}
for (const n of [0,1,3,2048,65521,131083]) {
  for(const value of [0,255,1,17]) {
    const data=Buffer.alloc(n,value);
    if (value===17)for(let i=0;i<n;i++)data[i]=(i*97+(i>>3))&255;
    verify(data,[0,1,2,n-1,n,2047,2048,2049,32767,32768,32769,65519,65520,65521,65522,65523,131040]);
  }
}
for (const name of ['sweepDown','sweepFlash']){
  const data=inflateSync(unpackIDAT(readFileSync(resolve(sweep,name,'0.png'))));
  verify(data,Array.from({length:15},(_,i)=>Math.floor(i*data.length/14)));
}
console.log(JSON.stringify({node:process.version,checks}));

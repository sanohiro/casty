// Compare both layouts with unfiltered ground truth. Include the minimum
// accepted geometry, non-square cells, None resets and truncated prefixes.
import assert from 'node:assert/strict';
import {upBound as rows} from './up-rows.mjs';
import {upBound as columns} from './up-columns.mjs';
let state=0x319ab;
const next=()=>state=(Math.imul(state,1664525)+1013904223)>>>0;
let trials=0;
for(const [cw,ch] of [[2,2],[3,5],[10,18],[13,7]]){
  const stride=3*cw*128+1,h=40*ch,total=h*stride;
  for(const count of [0,1,1279,1280,1281,5120]){
    const a=Buffer.alloc(total),b=Buffer.alloc(total);
    const chosen=new Set();
    while(chosen.size<count) chosen.add(next()%5120);
    const previous=new Uint8Array(128);
    for(let y=0;y<h;y++){
      const pos=y*stride;
      const filter=a[pos]=b[pos]=next()%5===0?0:2;
      for(let x=0;x<128;x++){
        const delta=chosen.has(Math.floor(y/ch)*128+x)?1+next()%255:0;
        const at=pos+1+x*cw*3;
        a[at]=next();
        b[at]=a[at]+delta-(filter?previous[x]:0);
        previous[x]=delta;
      }
    }
    for(const size of [0,1,stride-1,stride,10*ch*stride,(10*ch+1)*stride-1,next()%total,total]){
      const right=b.subarray(0,size);
      const expected=[...chosen].filter(i=>(Math.floor(i/128)*ch+1)*stride<=size).length;
      for(const bound of [columns,rows]) {
        const n=bound(a,right,cw*128,h);
        assert.equal(Math.min(n,1281),Math.min(expected,1281));
        assert.ok(n<=count);
      }
      trials++;
    }
    // Different filters invalidate the recurrence at that line.
    b[0]=a[0]===2?0:2;
    for(const bound of [columns,rows]) assert.equal(bound(a,b,cw*128,h),0);
  }
}
console.log({trials});

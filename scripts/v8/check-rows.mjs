// Check all row alignments, nonzero byte offsets and spare buffer boundaries.
import { expand } from './view-rows.mjs';
import { expand as split } from './strip-rows.mjs';
import assert from 'node:assert/strict';

let checks=0;
for (const w of [1,2,3,4,5,7,10,31,640,1279,1280,1281,1537,2559]) for (const h of [1,34,35,36,37]) {
  const stride=w*3;
  for (const filter of [0,2,-1]) {
    const rows=Buffer.alloc((stride+1)*h+3).subarray(3);
    const expected=Buffer.alloc(stride*h);
    for (let y=0;y<h;y++) {
      const src=y*(stride+1),dst=y*stride;
      const f=filter<0 ? 2*(y%2) : filter;
      rows[src]=f;
      for (let x=0;x<stride;x++) {
        const byte=rows[src+1+x]=(x*161+y*977+(x>>3))&255;
        expected[dst+x]=byte+(y && f ? expected[dst+x-stride] : 0);
      }
    }
    const before=Buffer.from(rows);
    const spare=Buffer.alloc(rows.length+5,83);
    for (const mode of ['view','split','strip']) for (const old of [null,spare.subarray(5)]) {
      if (filter<0 && mode!=='view') continue;
      const output=(mode==='view'?expand:split)(rows,w,h,mode,old);
      assert.ok(output.equals(expected));
      if (old) assert.equal(output.buffer,spare.buffer);
      assert.ok(before.equals(rows));
      assert.ok(spare.subarray(0,5).every(x=>x===83));
      assert.ok(spare.subarray(5+stride*h).every(x=>x===83));
      checks++;
    }
  }
}
console.log(JSON.stringify({checks}));

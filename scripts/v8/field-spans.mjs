// Validate upward reuse, gaps, partial overlaps, eviction and base changes
// against a full prefix table independent of the sparse implementation.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const lab=process.argv[2];
for(const mode of (process.argv.length>3?process.argv.slice(3):['base','four','packed','near','eight','combo','nearest'])){
  const src=readFileSync(resolve(lab,mode+'.mjs'),'utf8');
  const prefix=Function('const maxPatches=3;return '+src.slice(src.indexOf('function prefix('),src.indexOf('function crop(')))();
  let state=93;
  function random(n){
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    return (state>>>8)%n;
  }
  let checks=0;
  for(const width of [3,51,384,1536]){
    const stride=width+1, pixels=Buffer.alloc(720*stride),base={pixels,stride};
    const table=Buffer.alloc(721*width);
    for(let y=0;y<720;y++){
      for(let j=0;j<width;j++){
        const delta=random(256);
        pixels[y*stride+j+1]=delta;
        table[(y+1)*width+j]=table[y*width+j]+delta;
      }
    }
    for(let i=0;i<2000;i++){
      const y=i%3===0?random(720):600-random(6)*18;
      const a=i%5===0?0:random(width),b=i%5===0?width:a+1+random(width-a);
      const bytes=prefix(base,y,a,b);
      assert.ok(bytes.subarray(a,b).equals(table.subarray(y*width+a,y*width+b)));
      checks++;
    }
  }
  console.log(JSON.stringify({mode,checks}));
}

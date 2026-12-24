// Count reads, not time. A hit on the oldest key does not reorder the Map.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

const width=3840,stride=width+1;
const pixels=Buffer.alloc(720*stride);
for(let i=0;i<pixels.length;i++) pixels[i]=(i*17+(i>>>7))&255;
const plan=[[504,0],[90,96],[180,96],[504,0],[522,0]];
for(const mode of ['base','combo','nearest']){
  const src=readFileSync(resolve(process.argv[2],mode+'.mjs'),'utf8');
  const prefix=Function('const maxPatches=3;return '+src.slice(src.indexOf('function prefix('),src.indexOf('function crop(')))();
  let reads=0;
  const base={stride,pixels:new Proxy(pixels,{
    get(target,key){
      assert.ok(Number.isInteger(Number(key)));
      reads++;
      return target[key];
    }
  })};
  const rows=[];
  for(const [y,start] of plan){
    reads=0;
    const result=prefix(base,y,start,start+96);
    for(let x=start;x<start+96;x++){
      let sum=0;
      for(let j=0;j<y;j++) sum+=pixels[j*stride+1+x];
      assert.equal(result[x],sum&255);
    }
    rows.push(reads/96);
  }
  assert.deepEqual(rows,[504,90,mode==='base'?180:90,0,mode==='combo'?18:522]);
  console.log(JSON.stringify({mode,rows}));
}

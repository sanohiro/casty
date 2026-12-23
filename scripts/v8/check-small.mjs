// Validate every mask and force a stamp wrap with alternating inputs.
import {compactSearch} from './scan-small.mjs';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const root=process.argv[2];
const checks=[16,14,12,10].map(bits=>compactSearch(bits).window);
for(const {scene,samples} of readFileSync(resolve(root,'row-spread.jsonl'),'utf8').trim().split('\n').map(JSON.parse)){
  const group=scene.match(/^(edge|ridge|fresh|harbor)/)[1];
  const png=i=>readFileSync(resolve(root,group,scene,i+'.png'),'base64');
  for(const [i,,...mask] of samples){
    let a=png(i),b=png(i-1);
    if(a.length<b.length)[a,b]=[b,a];
    for(let j=1;j<=15;j++)for(const fn of checks)assert.equal(fn(a,b,j),mask[j-1]);
  }
}
const zero=Buffer.alloc(6144).toString('base64'),one=Buffer.alloc(6144,255).toString('base64');
for(let i=0;i<65537;i++)for(const fn of checks)assert.equal(fn(zero,i&1?one:zero,8),i&1?0:255);

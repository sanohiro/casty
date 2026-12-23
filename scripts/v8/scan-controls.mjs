// Cross the pair load and index conversion independently. All paths share
// the same DataView for the rare candidate check and the same table builder.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';

const root=process.argv[2];
const original=readFileSync(new URL('./row-batch.mjs',import.meta.url),'utf8');
const variants=[];
for(const pair of ['bytes','view'])for(const index of ['number','int']){
  let src=original;
  if(pair==='bytes')src=src.replace('view.getUint16((p+4)|0,true)','area[(p+4)|0]|area[(p+5)|0]<<8');
  if(index==='number')src=src.replaceAll(')|0',')');
  const fn=pair+(index==='int'?'Int':'Number');
  src=src.replaceAll('scanView',fn);
  const mod=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));
  variants.push({fn,probe:mod.viewSpread,window:mod.viewWindow});
}
const cases=[];
for(const row of readFileSync(resolve(root,'row-spread.jsonl'),'utf8').trim().split('\n').map(JSON.parse)){
  if(!row.scene.startsWith('ridge'))continue;
  const png=i=>readFileSync(resolve(root,'ridge',row.scene,i+'.png'),'base64');
  for(const [i,,...mask] of row.samples.slice(0,4)){
    let a=png(i),b=png(i-1);
    if(a.length<b.length)[a,b]=[b,a];
    for(const v of variants)for(let j=1;j<=15;j++)assert.equal(v.window(a,b,j),mask[j-1]);
    cases.push({a,b});
  }
}
assert.equal(cases.length,24);
for(let r=0;r<=16;r++)for(let i=0;i<4;i++){
  const {fn,probe}=variants[(i+r)%4];
  let hits=0;
  const start=performance.now();
  for(let k=0;k<24;k++)for(const {a,b} of cases)hits+=+probe(a,b);
  const us=(performance.now()-start)*1000/(24*cases.length);
  assert.equal(hits,13*24);
  if(r)console.log(JSON.stringify({node:process.version,fn,run:r,us}));
}

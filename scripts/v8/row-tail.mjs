// Anchor at the shorter file's end, allowing shifts in the longer file.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fromEnd} from './probe-rebase.mjs';

import {middle} from './row-middle.mjs';
const [root,...files]=process.argv.slice(2);
for(const path of files)for(const {scene,group,chunks,spans} of readFileSync(path,'utf8').trim().split('\n').map(JSON.parse)){
  if(chunks!==4 || !spans.some(s=>s[8]))continue;
  const png=i=>readFileSync(resolve(root,group,scene,i+'.png'),'base64');
  const distances=[1024,4096,16384,65536,131072,262144,524288,786432];
  const hits=[],masks=[],slots=[],extra=[];
  for(const [i,patch,,,,,,,used] of spans){
    if(!used)continue;
    let a=png(i),b=png(i-1);
    if(a.length<b.length)[a,b]=[b,a];
    extra.push([5.5,6.5,7.5,8.5].map(j=>middle(a,b,4096,j)));
    slots.push([6,7,8].map(j=>middle(a,b,4096,j)));
    masks.push([4096,8192,16384].map(r=>middle(a,b,r)));
    hits.push([i,patch,...distances.map(d=>d+512>b.length?null:fromEnd(a,b,16*(1-d/b.length),1,true)??null)]);
  }
  console.log(JSON.stringify({scene,distances,hits,masks,slots,extra}));
}

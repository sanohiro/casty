// Estimate spatial coverage in compressed coordinates, conditional on a
// positive prefix probe. The grid does not represent equal pixel areas.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {middle} from './row-middle.mjs';

const [root,...files]=process.argv.slice(2);
for(const path of files)for(const {scene,group,chunks,spans} of readFileSync(path,'utf8').trim().split('\n').map(JSON.parse)){
  if(chunks!==4 || !spans.some(s=>s[8]))continue;
  const png=i=>readFileSync(resolve(root,group,scene,i+'.png'),'base64');
  const samples=[];
  for(const [i,patch,,,,,,,used] of spans){
    if(!used)continue;
    let a=png(i),b=png(i-1);
    if(a.length<b.length)[a,b]=[b,a];
    samples.push([i,patch,...Array.from({length:15},(_,k)=>middle(a,b,4096,k+1))]);
  }
  console.log(JSON.stringify({scene,samples}));
}

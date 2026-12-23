import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import {fromEnd} from './probe-rebase.mjs';
import {clustered} from './probe-shifts.mjs';

const [root,...files]=process.argv.slice(2);
for(const file of files)for(const {scene,group,pairs} of readFileSync(file,'utf8').trim().split('\n').map(JSON.parse)){
  const load=i=>readFileSync(resolve(root,group,scene,i+'.png'),'base64');
  const result=[];
  for(const {i,delta,length,patch} of pairs){
    const a=load(i),b=load(i-1);
    const base=delta<=length*0.0006 && clustered(a,b);
    const scores=[];
    for(const scale of [1,0.5]){
      const list=[];
      for(let j=1;j<=15;j++){
        const d=fromEnd(a,b,j,scale,!!process.env.WIDE);
        if(d!==undefined)list.push(d);
      }
      list.sort((x,y)=>x-y);
      scores.push([list.length,...[16,128,512].map(width=>
        Math.max(0,...list.map(d=>list.filter(s=>s>=d && s<=d+width).length)))]);
    }
    result.push([i,+patch,+base,Math.round(1e6*delta/length),...scores]);
  }
  console.log(JSON.stringify({scene,group,result}));
}

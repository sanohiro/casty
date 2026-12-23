// Time two already-sliced prefixes. Worker messaging and the full PNG path
// are measured separately by the paced replay.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {leading,topSpan,lane} from './probe-rows.mjs';

const root=process.argv[2];
for(const [group,scene] of [['harbor','harborLane'],['harbor','harborPan'],['harbor','harborRow'],['frames','film'],['frames','feed']]){
  const data=Array.from({length:24},(_,i)=>readFileSync(resolve(root,group,scene,i+'.png'),'base64'));
  for(const chunks of [1,2]){
    const n=4*Math.ceil((33+4108*chunks)/3);
    const prefixes=data.map(s=>s.slice(0,n));
    let count=0;
    for(const item of prefixes){
      assert.equal(leading(item.slice(0,24),chunks),undefined);
      const corrupt=Buffer.from(item,'base64');
      corrupt[41]=0;
      assert.equal(leading(corrupt.toString('base64'),chunks),undefined);
    }
    const samples=[];
    for(let batch=0;batch<24;batch++){
      const start=performance.now();
      let matches=0;
      for(let i=1;i<prefixes.length;i++){
        const a=leading(prefixes[i-1],chunks),b=leading(prefixes[i],chunks);
        matches+=Number(lane(topSpan(a,b)));
      }
      const us=(performance.now()-start)*1000/23;
      if(!batch)count=matches;
      assert.equal(matches,count);
      if(batch>=4)samples.push(+us.toFixed(2));
    }
    console.log(JSON.stringify({scene,chunks,count,samples}));
  }
}

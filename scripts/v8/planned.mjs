// Offline control only. Precompute independent PNG messages with the exact
// Worker before starting the replay clock. A crop must name the visible base.
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import assert from 'node:assert/strict';

export async function precompute(frames,mode){
  const worker=new Worker(new URL('../../lib/png-patch.js',import.meta.url));
  const plan=[{}];
  let base=0;
  try {
    for(let i=1;i<frames.length;i++){
      const reply=once(worker,'message');
      worker.postMessage({seed:frames[base],data:frames[i],wireSize:frames[i].length,
        cols:128,rows:40,local:true});
      const [patches]=await reply;
      assert.notEqual(patches,null);
      if(patches){
        const text=mode==='givenText';
        const parts=text ? patches.map(p=>({...p,data:Buffer.from(p.data).toString('base64')})) : patches;
        plan.push({base,parts});
      }else{
        plan.push({});
        base=i;
      }
    }
  } finally {await worker.terminate()}
  let visible=-1;
  const stats={wrongBase:0,planned:plan.filter(x=>x.parts).length};
  function lookup(i){
    const {parts,base}=plan[i];
    if(!parts)return;
    if(visible!==base){
      stats.wrongBase++;
      return;
    }
    return mode==='givenText'?parts.map(p=>({...p,data:Buffer.from(p.data,'base64')})):parts;
  }
  return {stats,lookup,full(i){visible=i}};
}

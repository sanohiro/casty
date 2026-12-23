// Count visits separately from timing. Profile the actual arguments to the
// changed-row loop on the same decoded pairs as compare-loop.mjs.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const [frames,baseline]=process.argv.slice(2);
const code=readFileSync(resolve(baseline,'lib/png-patch.js'),'utf8').split("parentPort.on('message'")[0];
const marker='for (let i = a; i < b; i++) delta[i]';
assert.equal(code.split(marker).length,2);
const moduleCode=code.replace(marker,'calls[b-a]++; '+marker)+
  'export {decode,compare};export const calls=new Uint32Array(513);';
const {decode,compare,calls}=await import('data:text/javascript;base64,'+Buffer.from(moduleCode).toString('base64'));
for(const scene of ['embedded','platform','animation','gallery','sprite','ad','hud','feed']){
  const inputs=Array.from({length:8},(_,i)=>decode(readFileSync(resolve(frames,scene,i+'.png'))));
  const histogram=[];
  for(const frame of inputs.slice(1)){
    calls.fill(0);
    compare(inputs[0],frame,128,40,true,Infinity,false);
    histogram.push(Array.from(calls.entries()).filter(([,c])=>c));
  }
  const all=histogram.flat();
  const bytes=all.reduce((s,[n,count])=>s+n*count,0);
  const thresholds=[128,256,384,512].map(min=>{
    const hits=all.filter(([n])=>n>=min);
    return {min,calls:hits.reduce((s,[,c])=>s+c,0),bytes:hits.reduce((s,[n,c])=>s+n*c,0),
      full:hits.filter(([n])=>n===512).reduce((s,[,c])=>s+c,0),
      tail:hits.reduce((s,[n,c])=>s+(n%128)*c,0)};
  });
  console.log(JSON.stringify({scene,bytes,thresholds,histogram}));
}

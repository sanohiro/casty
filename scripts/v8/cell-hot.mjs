// Isolate the proof cost and compile the same inputs in each process.
import {readFileSync} from 'node:fs';
import {resolve,basename} from 'node:path';
import assert from 'node:assert/strict';
const [dir,...paths]=process.argv.slice(2);
const variants=await Promise.all(paths.map(path=>{
  const code=readFileSync(resolve(path,'lib/png-patch.js'),'utf8').split("parentPort.on('message'")[0];
  return import('data:text/javascript;base64,'+Buffer.from(code+'export {decode,tooLarge}').toString('base64'));
}));
for(const scene of ['feed','gallery','embedded','sprite','animation','ad','hud','platform']){
  const frames=Array.from({length:8},(_,i)=>variants[0].decode(readFileSync(resolve(dir,scene,i+'.png'))));
  const base=frames.shift();
  assert.equal(base.width,1280);
  assert.equal(base.height,720);
  const call=(fn,k)=>fn(frames[k],base.pixels,10,18,230400);
  if(scene==='feed'&&process.env.TRAIN){
    // Same number of calls. Only the mixed prelude sees the no-change path.
    for(const {tooLarge} of variants)for(let k=0;k<4;k++){
      tooLarge(process.env.TRAIN==='mixed'&&k%2?base:frames[k],base.pixels,10,18,230400);
    }
  }
  const expected=frames.map((_,i)=>call(variants[0].tooLarge,i));
  const samples=variants.map(()=>[]);
  const repeat=128;
  for(let r=-4;r<12;r++)for(let i=0;i<variants.length;i++){
    const j=(r+i+4)%variants.length;
    const fn=variants[j].tooLarge;
    assert.deepEqual(frames.map((_,k)=>call(fn,k)),expected);
    let hits=0;
    const start=performance.now();
    for(let n=0;n<repeat;n++)for(let k=0;k<7;k++)hits+=call(fn,k);
    const us=(performance.now()-start)*1000/(7*repeat);
    assert.equal(hits,expected.filter(Boolean).length*repeat);
    if(r>=0)samples[j].push(+us.toFixed(4));
  }
  console.log(JSON.stringify({scene,expected,modes:paths.map(p=>basename(p)),samples}));
}

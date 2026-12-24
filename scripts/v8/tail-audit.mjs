// Evaluate predictions against saved baseline patches. Only the original
// queue can measure the real opportunity after cooldown and replacement.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {isBroad} from './tail-probe.mjs';
const [lab,log]=process.argv.slice(2);
for(const s of readFileSync(log,'utf8').trim().split('\n').map(JSON.parse)){
  const dir=resolve(lab,s.group==='normal'?'corpus/normal':s.group,s.scene);
  const read=i=>readFileSync(resolve(dir,i+'.png'));
  const trials=[];
  for(const r of s.pairs){
    if(r.delta<=8192) continue;
    const a=read(r.i-1),b=read(r.i);
    const broad=isBroad(a,b);
    assert.equal(isBroad(a.toString('base64'),b),broad);
    assert.ok(!broad || r.broad);
    trials.push({i:r.i,broad,patch:r.patch,saved:r.saved});
  }
  console.log(JSON.stringify({group:s.group,scene:s.scene,trials}));
}

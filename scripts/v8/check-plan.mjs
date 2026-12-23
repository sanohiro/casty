import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {precompute} from './planned.mjs';
import assert from 'node:assert/strict';

const path=resolve(process.argv[2],'ad');
const frames=[0,1,2,3].map(i=>readFileSync(resolve(path,i+'.png'),'base64'));
const bytes=await precompute(frames,'givenBytes');
const text=await precompute(frames,'givenText');
for(const plan of [bytes,text]){
  assert.equal(plan.stats.planned,3);
  assert.equal(plan.lookup(1),undefined);
  plan.full(0);
  assert.ok(plan.lookup(1).length>0);
  assert.ok(plan.lookup(3).length>0);
  plan.full(2);
  assert.equal(plan.lookup(3),undefined);
  assert.equal(plan.stats.wrongBase,2);
  plan.full(0);
}
for(let i=1;i<=3;i++){
  const a=bytes.lookup(i),b=text.lookup(i);
  assert.deepEqual(a.map(p=>({...p,data:Buffer.from(p.data)})),b);
}
console.log(JSON.stringify({modes:2,refused:4,matched:3}));

// Sweep the confirmation budget only on pairs reaching stage two. Count
// both full inflations again on a miss. These estimates exclude scheduling.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {section,exceedsQuarter} from './front.mjs';

const [file,bench]=process.argv.slice(2);
const audit=readFileSync(file,'utf8').trim().split('\n').map(JSON.parse);
for (const {group,scene,pairs} of audit) {
  const read=i=>readFileSync(resolve(group==='cadence'?'kit':bench,group,scene,i+'.png'));
  const decisions=[];
  let prev=0;
  for(const {i,tests,patch} of pairs) {
    if(tests[0][0]) {
      const a=read(prev),b=read(i),trials=[];
      for(const pct of [20,22,24,25,26,27,28,30,38]) {
        const left=section(a,pct/100),right=section(b,pct/100);
        assert.ok(left && right);
        const skip=exceedsQuarter(left,right);
        if(skip) assert.equal(patch,false);
        trials.push([pct,Number(skip),left.length+right.length]);
      }
      decisions.push({i,trials});
    }
    prev=i;
  }
  if(decisions.length) console.log(JSON.stringify({group,scene,decisions}));
}

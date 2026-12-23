// Use the same pair indices on both Node builds. Check the admission
// decision separately from pacing and the terminal's full-frame decode.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {reject} from './front.mjs';

const [file,bench]=process.argv.slice(2);
for (const {group,scene,pairs} of readFileSync(file,'utf8').trim().split('\n').map(JSON.parse)) {
  const read=i=>readFileSync(resolve(group==='cadence' ? 'kit' : bench,group,scene,i+'.png'));
  const decisions=[];
  let old=read(0);
  for (const {i,size,patch} of pairs) {
    const data=read(i),seed=old.toString('base64');
    assert.ok(!old.equals(data) && Math.min(old.length,data.length)===size);
    const trials=['hint','proof','tight'].map(mode=>{
      const sizes=[];
      const skip=reject(seed,data,mode,n=>sizes.push(n));
      assert.equal(skip,reject(old,data,mode));
      if (mode!=='hint' && skip) assert.equal(patch,false,scene);
      return [Number(skip),sizes.length,sizes.reduce((a,b)=>a+b,0),sizes.filter(n=>!n).length];
    });
    decisions.push([i,...trials]);
    old=data;
  }
  console.log(JSON.stringify({scene,group,decisions}));
}

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {nearest,clustered} from './probe-shifts.mjs';

const [root,info,reference]=process.argv.slice(2);
const load=path=>readFileSync(path,'utf8').trim().split('\n').map(JSON.parse);
const expected=load(reference);
let checked=0;
for(const {group,scene,pairs} of load(info)){
  const frame=i=>readFileSync(resolve(root,group,scene,i+'.png'),'base64');
  const stats={scene,pairs:0,possible:0,pooled:[0,0],split:[0,0]};
  for(const {i,patch,delta,length} of pairs){
    const a=frame(i),b=frame(i-1),r=expected[checked++];
    assert.equal(r.i,i);
    assert.equal(r.scene,scene);
    const list=r.offsets[0];
    for(let j=1;j<=15;j++)assert.equal(nearest(a,b,j)??null,list[j-1]);
    stats.pairs++;
    stats.possible+=+patch;
    for(const split of [false,true]){
      const hits=list.filter(v=>v!==null && (!split || v!==0)).sort((a,b)=>a-b);
      const match=hits.some((h,k)=>hits[k+3]-h<=512) || (split && list.filter(v=>v===0).length>=4);
      assert.equal(clustered(a,b,split),match);
      if(match && delta<=length*0.0006)stats[split?'split':'pooled'][patch?0:1]++;
    }
  }
  console.log(JSON.stringify(stats));
}
assert.equal(checked,expected.length);

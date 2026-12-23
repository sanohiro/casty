import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {clustered} from './probe-shifts.mjs';
import {exactFirst} from './probe-exact.mjs';

const [root,path]=process.argv.slice(2);
for(const {group,scene,pairs} of readFileSync(path,'utf8').trim().split('\n').map(JSON.parse)){
  const frames=Array.from({length:24},(_,i)=>readFileSync(resolve(root,group,scene,i+'.png'),'base64'));
  const quiet=pairs.filter(p=>p.delta<=p.length*.0006);
  for(let i=1;i<24;i++)assert.equal(exactFirst(frames[i],frames[i-1]),clustered(frames[i],frames[i-1]));
  function batch(fn){
    let mask=0;
    for(const {i} of quiet)mask=2*mask+Number(fn(frames[i],frames[i-1]));
    return mask;
  }
  const expected=batch(clustered);
  const times=[[],[]];
  if(quiet.length)for(let r=-8;r<24;r++)for(const method of [r&1,1-(r&1)]){
    const fn=method ? exactFirst : clustered;
    const start=performance.now();
    const result=batch(fn);
    const us=1000*(performance.now()-start)/quiet.length;
    assert.equal(result,expected);
    if(r>=0)times[method].push(+us.toFixed(3));
  }
  console.log(JSON.stringify({scene,pairs:pairs.length,quiet:quiet.length,original:times[0],exact:times[1]}));
}

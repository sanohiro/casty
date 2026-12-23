// Each child observes a fresh V8 isolate. Imports and file reads are outside
// the timer. One pass approximates sporadic probes at the start of playback.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {spread} from './row-middle.mjs';
import {viewSpread,skipSpread} from './row-batch.mjs';
import {compactSearch} from './scan-small.mjs';
const [root,variant,iteration]=process.argv.slice(2);
if(!variant){
  const methods=process.env.ROTATE_SCAN?['native','view','16']:process.env.SMALL_SCAN?['native','view','16','14','12','10']:['native','view'];
  for(let r=0;r<(process.env.ROTATE_SCAN?36:process.env.SMALL_SCAN?12:16);r++)for(let j=0;j<methods.length;j++){
    const id=methods[(r+j+(process.env.ROTATE_SCAN?Math.floor(r/6):0))%methods.length];
    const child=spawnSync(process.execPath,[process.argv[1],root,id,String(r+1)],{encoding:'utf8'});
    assert.equal(child.status,0,child.stderr);
    process.stdout.write(child.stdout);
  }
}else{
  const names=['ridgeBand','ridgeBottom','ridgeCenter','ridgeLong','ridgeShort','ridgeWide'];
  const offset=process.env.ROTATE_SCAN?(Number(iteration)-1)%6:0;
  names.push(...names.splice(0,offset));
  const cases=names.map(name=>[1,0].map(i=>readFileSync(resolve(root,'ridge',name,i+'.png'),'base64')));
  const fn=variant==='view'?viewSpread:variant==='native'?spread:variant==='bytes'?skipSpread:compactSearch(Number(variant)).probe;
  const samples=[];
  for(let pass=1;pass<=128;pass++){
    let mask=0;
    const times=[];
    for(const [a,b] of cases){
      const start=performance.now();
      mask=mask*2+Number(fn(a,b));
      times.push((performance.now()-start)*1000);
    }
    assert.equal(mask,((43<<offset)|(43>>>(6-offset)))&63);
    if(pass<=4 || pass>=125)samples.push({pass,times});
  }
  console.log(JSON.stringify({node:process.version,variant,...(offset?{offset}:{}),run:+iteration,samples}));
}

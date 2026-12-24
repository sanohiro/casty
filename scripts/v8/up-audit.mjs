// Count real opportunities outside the synthetic counterexamples. Only
// compare decisions here. Normal backoff reduces the available pairs.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const [lab,...files]=process.argv.slice(2);
const modules=await Promise.all(['evalDensity',process.env.PROOF_BAND?'upBand':'upHint'].map(m=>import(resolve(lab,m,'lib/continue.mjs'))));
for(const file of files) for(const row of readFileSync(file,'utf8').trim().split('\n').map(JSON.parse)){
  if(row.group==='test') continue;
  const read=i=>readFileSync(resolve(lab,row.group==='normal'?'corpus/normal':row.group,row.scene,i+'.png'));
  const results=[];
  for(const p of row.pairs){
    const data=read(p.i),seed=read(p.i-(p.gap??1)).toString('base64');
    const sizes=[0,0],stops=[];
    for(const [j,m] of modules.entries()){
      const r=await m.pair(seed,data,'density',n=>sizes[j]+=n);
      stops.push(!!r?.skip);
      if(r?.skip) assert.ok(!p.patch);
    }
    assert.ok(!stops[0] || stops[1]);
    results.push({i:p.i,stops,sizes});
  }
  console.log(JSON.stringify({scene:row.scene,results}));
}

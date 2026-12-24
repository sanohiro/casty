// Compare every peer input with the product Worker, including exactly
// 25% changed area. Record proof use independently from elapsed time.
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import assert from 'node:assert/strict';
const [lab]=process.argv.slice(2);
const methods=['evalDensity','columns','rows','upHint'];
const modules=await Promise.all(methods.map(m=>import(resolve(lab,m,'lib/continue.mjs'))));
const worker=new Worker(resolve('kit/base/lib/png-patch.js'));
const manifest=new Map(readFileSync('docs/v8/data/allocation/m1/counter/inputs.sha256','utf8')
  .trim().split('\n').map(line=>line.split('  ').reverse()));
try{
  for(const name of ['ad','window','quarter','edges','footer','wide','wideLight']) for(const filter of [0,2]){
    const scene=name+filter, stops=[0,0,0,0], lengths=[0,0,0,0];
    let prior,patches=0;
    for(let i=0;i<24;i++){
      const data=readFileSync(resolve(lab,'test',scene,i+'.png'));
      assert.equal(createHash('sha256').update(data).digest('hex'),manifest.get(name+'-'+filter+'-'+i+'.png'));
      if(i){
        const seed=prior.toString('base64');
        const response=once(worker,'message');
        worker.postMessage({seed,data,local:true,cols:128,rows:40,wireSize:4*Math.ceil(data.length/3)});
        const [{patch}]=await response;
        if(patch) patches++;
        let reference,referenceColumns;
        for(const [j,m] of modules.entries()){
          const result=await m.pair(seed,data,'density',n=>lengths[j]+=n);
          assert.ok(result);
          if(result.skip){
            assert.ok(!patch);
            stops[j]++;
          }
          if(j===0) reference=result;
          if(j===2) assert.equal(result.skip,referenceColumns.skip);
          if(!result.skip && !reference.skip) {
            assert.deepEqual(result.base,reference.base);
            assert.deepEqual(result.frame,reference.frame);
          }
          if(j===1) referenceColumns=result;
        }
      }
      prior=data;
    }
    console.log(JSON.stringify({scene,patches,stops,lengths}));
  }
} finally {
  const done=once(worker,'exit');
  worker.postMessage({close:true});
  await done;
}

// Compare scheduling hints against the actual result of a forced
// comparison between adjacent frames, ignoring historical cooldowns.
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve,basename} from 'node:path';
import {bands,edgeMatch} from './probe-bands.mjs';
import assert from 'node:assert/strict';

const worker=new Worker(new URL('../../lib/png-patch.js',import.meta.url));
try{
  for(const dir of process.argv.slice(2)){
    for(const scene of readdirSync(dir).filter(n=>n!=='profile').sort()){
      let previous;
      const pairs=[];
      for(let i=0;i<24;i++){
        const data=readFileSync(resolve(dir,scene,i+'.png'),'base64');
        if(previous && previous!==data && Math.min(previous.length,data.length)>=256*1024){
          const next=once(worker,'message');
          worker.postMessage({seed:previous,data,wireSize:data.length,cols:128,rows:40,local:true});
          const [result]=await next;
          assert.notEqual(result,null);
          const hits=bands(data,previous);
          const hints=['many','edge','tail'].map(mode=>+edgeMatch(data,previous,mode));
          pairs.push({i,delta:Math.abs(data.length-previous.length),length:data.length,hits,hints,
            patch:Array.isArray(result),bytes:result?.reduce((n,p)=>n+p.data.length,0)??0});
        }
        previous=data;
      }
      if(pairs.length)console.log(JSON.stringify({group:basename(dir),scene,pairs}));
    }
  }
}finally{
  await worker.terminate();
}

import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {windowMatch} from './probe-window.mjs';
import assert from 'node:assert/strict';

for(const dir of process.argv.slice(2)){
  for(const scene of readdirSync(dir).filter(s=>s!=='profile').sort()){
    const inputs=Array.from({length:24},(_,i)=>readFileSync(resolve(dir,scene,i+'.png'),'base64'));
    if(inputs.some(s=>s.length<256*1024))continue;
    const rows=[];
    for(const radius of [128,512,2048])for(const shifts of [1,8]){
      const sample=[];
      let hits='';
      for(let pass=-3;pass<12;pass++){
        const start=performance.now();
        let trace='';
        for(let i=1;i<inputs.length;i++){
          let mask=0;
          for(const q of [1,2,3])if(windowMatch(inputs[i],inputs[i-1],q,radius,shifts))mask|=1<<(q-1);
          trace+=mask;
        }
        const us=(performance.now()-start)*1000/(inputs.length-1);
        if(pass>=0)sample.push(+us.toFixed(3));
        if(hits)assert.equal(trace,hits);
        hits=trace;
      }
      rows.push({radius,shifts,hits,sample});
    }
    console.log(JSON.stringify({scene,rows}));
  }
}

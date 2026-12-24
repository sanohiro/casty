// Verify identical rectangles, decompressed bytes and ownership on independent
// adjacent pairs. Count every byte including fallback to an original frame.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {once} from 'node:events';
import {Worker} from 'node:worker_threads';
import {inflateSync,deflateSync} from 'node:zlib';
import assert from 'node:assert/strict';
import {choose} from './local-encode.mjs';
const lab=process.argv[2];
const workers=['kit/base',lab+'/hist',lab+'/match'].map(path=>new Worker(resolve(path,'lib/png-patch.js')));
async function send(worker,seed,png){
  const data=Buffer.allocUnsafeSlow(png.length);
  png.copy(data);
  const response=once(worker,'message');
  worker.postMessage({seed,data,wireSize:Math.ceil(data.length/3)*4,cols:128,rows:40,local:true},[data.buffer]);
  const [{patch,buffer}]=await response;
  assert.ok(Buffer.from(buffer).equals(png));
  return patch??null;
}
function unpack(patch){
  return patch?.map(({data,...rect})=>{
    const png=Buffer.from(data.buffer,data.byteOffset,data.byteLength);
    return {...rect,w:png.readUInt32BE(16),h:png.readUInt32BE(20),
      raw:inflateSync(png.subarray(41,41+png.readUInt32BE(33)))};
  });
}
try{
  for(const [set,names] of Object.entries({test:['ad2','window2','quarter2','topOnly','wide2','edges2'],
    'corpus/normal':['film','hud','ad','ads','pause','sprite'],PANELS:['panelSmall','panelExact'],
    CROPS:['mini','ticker','texture','reader']})){
    for(const scene of names){
      const read=i=>readFileSync(resolve(lab,set,scene,i+'.png'));
      let prior=read(0),patches=0;
      const bytes=[0,0,0], changed=[0,0,0];
      for(let i=1;i<24;i++){
        const seed=prior.toString('base64'),png=prior=read(i);
        const all=await Promise.all(workers.map(w=>send(w,seed,png)));
        const expected=unpack(all[0]);
        if(expected) patches++;
        const size=p=>p?p.reduce((n,item)=>n+item.data.length,0):png.length;
        for(const [k,p] of all.entries()){
          assert.deepEqual(unpack(p),expected);
          bytes[k]+=size(p);
          if(size(p)!==size(all[0])) changed[k]++;
        }
      }
      console.log(JSON.stringify({scene,patches,bytes,changed}));
    }
  }
} finally {
  await Promise.all(workers.map(async w=>{
    const done=once(w,'exit');w.postMessage({close:true});await done;
  }));
}
// Construct repeatable high-entropy blocks to challenge the histogram.
let state=1129;
for(const period of [1021,8191,16381,32003]){
  const block=Buffer.alloc(period);
  for(let j=0;j<period;j++){
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    block[j]=state>>>24;
  }
  const raw=Buffer.alloc(388710,block);
  const sizes=[{level:1},choose(raw,1e6,false),choose(raw,1e6,true)].map(opt=>deflateSync(raw,opt).length);
  console.log(JSON.stringify({period,sizes}));
}

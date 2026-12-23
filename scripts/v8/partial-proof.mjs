// Offline opportunity study. The scalar oracle advances the visible base.
// Charge a fresh full decode on every failed probe, including a partial base.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {inflateSync,constants} from 'node:zlib';
import {unpackIDAT} from './restart.mjs';
const [dir,build]=process.argv.slice(2);
const source=readFileSync(resolve(build,'scalar/lib/png-patch.js'),'utf8').split("parentPort.on('message'")[0];
const proof=readFileSync(new URL('./cell-proof.js',import.meta.url),'utf8');
const {decode,compare,tooLarge}=await import('data:text/javascript;base64,'+Buffer.from(source+proof+'\nexport {decode,compare,tooLarge}').toString('base64'));
const stride=3841,height=720,cap=1280*height/4,size=height*stride;
const scenes=process.env.SCENES.split(',');
for(const scene of scenes){
  const frames=Array.from({length:24},(_,i)=>{
    const png=readFileSync(resolve(dir,scene,i+'.png'));
    const out=decode(png);
    assert.ok(out.stride===stride && out.height===height && out.filter===2);
    return {...out,data:unpackIDAT(png),budget:Math.ceil(png.length/3)*3*0.9};
  });
  const oracle=[];
  let base=frames[0];
  for(const f of frames.slice(1)){
    const patch=compare(base,f,128,40,true,f.budget,false);
    const fits=!!patch;
    const broad=tooLarge(f,base.pixels,10,18,cap);
    assert.ok(!broad||!fits);
    oracle.push({fits,broad});
    if(!fits)base=f;
  }
  for(const percent of [30,36,42,48,54,60,70,80]){
    const small=frames.map(f=>{
      const part=f.data.subarray(0,Math.floor(f.data.length*percent/100));
      const pixels=inflateSync(part,{finishFlush:constants.Z_SYNC_FLUSH,maxOutputLength:size,chunkSize:size+1});
      assert.ok(pixels.equals(f.pixels.subarray(0,pixels.length)));
      return {pixels,height:Math.floor(pixels.length/stride),stride,width:1280};
    });
    for(const mode of ['always','afterMiss','afterProof']){
      let full=1,partial=0,bytes=size,attempts=0,hits=0,b=0,pending=false;
      for(let i=1;i<frames.length;i++){
        const {fits}=oracle[i-1];
        const last=oracle[i-2];
        if(mode==='always'||last&&(mode==='afterMiss'?!last.fits:pending||last.broad)){
          const height=Math.min(small[i].height,pending?small[b].height:720);
          attempts++;partial++;bytes+=small[i].pixels.length;
          if(height>0&&tooLarge({...small[i],height},pending?small[b].pixels:frames[b].pixels,10,18,cap)){
            assert.equal(fits,false);
            pending=true;b=i;hits++;
            continue;
          }
        }
        full+=pending?2:1;bytes+=pending?2*size:size;
        pending=false;
        if(!fits)b=i;
      }
      console.log(JSON.stringify({scene,percent,mode,full,partial,attempts,hits,screens:+(bytes/size).toFixed(3),
        patches:oracle.filter(p=>p.fits).length}));
    }
  }
}

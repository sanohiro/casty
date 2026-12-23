// Isolate IDAT inflation and the cost of choosing a prefix. The reference
// determines base transitions outside timing. Only an area proof may skip work.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {inflateSync,constants} from 'node:zlib';
import {unpackIDAT} from './restart.mjs';
const [dir,build]=process.argv.slice(2);
const source=readFileSync(resolve(build,'scalar/lib/png-patch.js'),'utf8').split("parentPort.on('message'")[0];
const proof=readFileSync(new URL('./cell-proof.js',import.meta.url),'utf8')
  .replace('height * (i === 1 ? 2 : i === 2 ? 1 : 3)','720 * i')
  .replace('const start = y','if(y>=height)break; const start = y')
  .replace('if (changed * h > cap) return true;',`if (changed * h > cap) {
      while (bottom-step > y && (Math.ceil((bottom-step)/ch)-Math.floor(top/ch))*ch*changed>cap) bottom-=step;
      return bottom+1;
    }`);
assert.ok(proof.includes('return bottom+1'));
const {decode,compare,tooLarge}=await import('data:text/javascript;base64,'+Buffer.from(source+proof+'\nexport {decode,compare,tooLarge}').toString('base64'));
const stride=3841,cap=1280*720/4,size=720*stride;
const options={chunkSize:size+1,maxOutputLength:size};
const flush={...options,finishFlush:constants.Z_SYNC_FLUSH};
for(const scene of process.env.SCENES.split(',')){
  const input=Array.from({length:24},(_,i)=>{
    const png=readFileSync(resolve(dir,scene,i+'.png'));
    const f=decode(png);
    assert.ok(f.stride===stride && f.height===720 && f.filter===2);
    return {...f,data:unpackIDAT(png),budget:Math.ceil(png.length/3)*3*0.9};
  });
  let base=input[0];
  for(const f of input.slice(1)){
    f.patch=!!compare(base,f,128,40,true,f.budget,false);
    if(!f.patch)base=f;
  }
  function run(mode,verify){
    let full=0,partial=0,hits=0,bytes=0;
    function load(i,ratio=1){
      const f=input[i],part=ratio<1;
      const pixels=part?inflateSync(f.data.subarray(0,Math.ceil(f.data.length*ratio)),flush):inflateSync(f.data,options);
      if(verify)assert.ok(pixels.equals(f.pixels.subarray(0,pixels.length)));
      bytes+=pixels.length;
      if(part)partial++;else full++;
      return {i,pixels,part,height:Math.floor(pixels.length/stride)};
    }
    const needs=(a,b)=>tooLarge({pixels:b.pixels,height:Math.min(a.height,b.height),stride,width:1280},a.pixels,10,18,cap);
    let a=load(0),ratio=1;
    for(let i=1;i<input.length;i++){
      let b=load(i,ratio);
      let rows=mode==='full'?0:needs(a,b);
      if(rows&&verify)assert.ok(!input[i].patch);
      if(!rows&&(a.part||b.part)){
        if(a.part)a=load(a.i);
        if(b.part)b=load(i);
        rows=needs(a,b);
        if(rows&&verify)assert.ok(!input[i].patch);
      }
      if(b.part)hits++;
      if(!rows)ratio=1;
      else if(mode==='fixed')ratio=0.8;
      else ratio=Math.min(1,(rows+Number(mode))*(b.part?ratio:1)/b.height);
      if(!input[i].patch)a=b;
    }
    return {full,partial,hits,screens:+(bytes/size).toFixed(3)};
  }
  const modes=['full','fixed','36','90'];
  const stats=modes.map(m=>({...run(m,true),mode:m,ms:[]}));
  for(let r=-1;r<4;r++)for(let k=0;k<modes.length;k++){
    const j=(r+k+1)%modes.length;
    const t=performance.now(),result=run(modes[j],false);
    const ms=performance.now()-t;
    assert.equal(result.screens,stats[j].screens);
    if(r>=0)stats[j].ms.push(+ms.toFixed(3));
  }
  console.log(JSON.stringify({scene,stats}));
}

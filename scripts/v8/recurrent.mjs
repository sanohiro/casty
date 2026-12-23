// Upper bound for a separate decode reference. Never change the visible base.
// Charge one full decode per new prefix and exclude identical whole streams.
import {readFileSync,readdirSync} from 'node:fs';
import {basename,resolve} from 'node:path';
import {inflateSync} from 'node:zlib';
import assert from 'node:assert/strict';
import {unpackIDAT,resume} from './restart.mjs';
import {fastIndex} from './fast-index.mjs';

for(const dir of process.argv.slice(2)){
  for(const scene of readdirSync(dir).filter(s=>s!=='profile').sort()){
    const frames=Array.from({length:24},(_,i)=>{
      const png=readFileSync(resolve(dir,scene,i+'.png'));
      return {data:unpackIDAT(png),size:(png.readUInt32BE(16)*3+1)*png.readUInt32BE(20)};
    });
    const size=frames[0].size,step=128*1024;
    const sources=[],matches=[];
    for(const [i,f] of frames.entries()){
      if(f.data.length<step)continue;
      const prior=sources.find(p=>!p.data.compare(f.data,0,step,0,step));
      if(!prior){ sources.push({...f,i}); continue; }
      if(prior.data.equals(f.data))continue;
      prior.blocks??=fastIndex(prior.data);
      const point=prior.blocks.findLast(p=>p.out>=size/5 && p.out<size && p.bit<=8*f.data.length &&
         !prior.data.compare(f.data,0,Math.ceil(p.bit/8),0,Math.ceil(p.bit/8)));
      if(!point) continue;
      const pixels=prior.pixels??=inflateSync(prior.data);
      const full=inflateSync(f.data);
      assert.equal(full.length,size);
      assert.equal(full.compare(pixels,0,point.out,0,point.out),0);
      assert.ok(resume(f.data,pixels,point,size).equals(full.subarray(point.out)));
      matches.push({i,source:prior.i,out:point.out,bytes:Math.ceil(point.bit/8)});
    }
    const paths=[];
    for(const slots of [0,1,3,7]){
      const recent=[];
      let skipped=0,hits=0,added=0;
      for(const [i,{data}] of frames.entries()){
        if(data.length<step)continue;
        const same=p=>p.length>=step && !data.compare(p,0,step,0,step);
        const hit=matches.find(m=>m.i===i);
        if(same(frames[0].data)){
          if(hit){skipped+=hit.out;hits++;}
          continue;
        }
        const at=recent.findIndex(same);
        if(at>=0){
          if(hit){skipped+=hit.out;hits++;added++;}
          recent.splice(at,1);
        }
        recent.unshift(data);
        if(recent.length>slots)recent.pop();
      }
      paths.push({slots,hits,added,skipped});
    }
    console.log(JSON.stringify({dir:basename(dir),scene,size,families:sources.length,paths,matches}));
  }
}

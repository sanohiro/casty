// Verify the first endpoint beyond the scan limit against a full decode.
// A point ending beyond the limit must never authorize a shorter comparison.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {inflateSync} from 'node:zlib';
import {deferred,unpackIDAT} from './restart.mjs';
const [root,...dirs]=process.argv.slice(2);
const methods=['overrun','onDemand','fastOverrun'];
const modules=await Promise.all(methods.map(name=>import(resolve(root,name,'lib/restart.mjs'))));
for(const dir of dirs) {
  const tally={matched:0,rejected:0,fallback:0,exact:0,changedBit:0};
  for (const scene of readdirSync(dir).sort()) {
    if (scene==='profile') continue;
    const read=i=>unpackIDAT(readFileSync(resolve(dir,scene,i+'.png')));
    const compressed=read(0);
    if(compressed.length<131072) continue;
    const pixels=inflateSync(compressed);
    const probe={pixels,compressed};
    deferred(read(1),probe,pixels.length);
    if(!probe.limit)continue;
    const points=modules.map(m=>m.indexBlocks(compressed,probe.limit).filter(p=>p.out>=pixels.length/5 && p.out<pixels.length));
    const coords=p=>p.map(({bit,out})=>[bit,out]);
    for(const p of points)assert.deepEqual(coords(p),coords(points[0]));
    const last=points[0].at(-1);
    if(!last || last.bit<=probe.limit*8)continue;
    const count=Math.ceil(last.bit/8);
    const bases=points.map(blocks=>({compressed,pixels,blocks}));
    // Change just the final indexed bit. The changed stream need not
    // be valid, so only check that this endpoint cannot be selected.
    const changed=Buffer.from(compressed);
    changed[(last.bit-1)>>>3]^=1<<((last.bit-1)&7);
    for(const m of modules) {
      const base={compressed,pixels,blocks:[last]};
      assert.equal(m.partial(changed,base,pixels.length),undefined);
    }
    tally.changedBit++;
    for(let i=1;i<24;i++){
      const data=read(i);
      if (data.equals(compressed))continue;
      const expected=inflateSync(data);
      const match=data.length>=count && !data.compare(compressed,0,count,0,count);
      tally[match?'matched':'rejected']++;
      for(const [index,m] of modules.entries()){
        const out=m.partial(data,bases[index],pixels.length);
        if(out){
          assert.ok(out.equals(expected),scene+' '+i+' '+methods[index]);
          assert.equal(bases[index].known===last.out,match);
          tally.exact++;
        }else{
          assert.ok(!match);
          tally.fallback++;
        }
      }
    }
  }
  console.log(JSON.stringify({dir:dir.split('/').at(-1),...tally}));
}

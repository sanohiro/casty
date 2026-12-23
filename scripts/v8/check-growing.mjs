// Follow a fixed seed over moving changes. Verify each restored prefix and
// suffix against full inflate, including a shorter prefix after a longer one.
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {inflateSync} from 'node:zlib';
import assert from 'node:assert/strict';
import {unpackIDAT} from './restart.mjs';
const [root,dir]=process.argv.slice(2);
const audit=process.argv.includes('--audit');
const paced=process.argv.includes('--paced');
const names=paced?['bothLoop','quarterScan','halfScan','clockScan']:audit?['afterSum','afterShort','afterAll','confirmed','stepBack','fanBack']:['fastOverrun','endProbe','growIndex','growProbe','growNow','growSum'];
const methods=await Promise.all(names.map(x=>import(resolve(root,x,'lib/restart.mjs'))));
for (const scene of readdirSync(dir).filter(n=>n.startsWith('sweep')).sort()) {
  const frames=Array.from({length:24},(_,i)=>{
    const png=readFileSync(resolve(dir,scene,i+'.png'));
    const compressed=unpackIDAT(png);
    return {compressed,pixels:inflateSync(compressed),stride:png.readUInt32BE(16)*3+1};
  });
  const {pixels,stride}=frames[0];
  const height=pixels.length/stride;
  const changes=frames.slice(1).map(({pixels:next})=>{
    let row=0;
    while (row<height && !pixels.compare(next,row*stride,(row+1)*stride,row*stride,(row+1)*stride))row++;
    assert.ok(row<height);
    return row;
  });
  const paths={};
  for(const [j,{deferred,prepare}] of methods.entries()){
    const base={pixels,compressed:null,known:0,advance:0,limit:0,blocks:null};
    const steps=paths[names[j]]=[];
    const prepared=new Set(),used=new Set();
    let hits=0,misses=0;
    for (let i=1;i<frames.length;i++){
      const {compressed,pixels:expected}=frames[i];
      const row=Math.floor(changes[i-1]/18);
      const restored=deferred(compressed,base,pixels.length);
      if (restored) assert.ok(expected.equals(restored),scene+' '+i);
      const skipped=restored?base.known:0;
      if (!base.compressed && row>=10)base.compressed=frames[0].compressed;
      if (audit && restored) {
        const point=base.blocks.find(p=>p.out===skipped);
        if(prepared.has(point)) { hits++; used.add(point); }
        else if (!point.seen) misses++;
        point.seen=true;
      }
      prepare(base,[{row}],40);
      const points=base.blocks||[];
      for(let k=1;k<points.length;k++) {
        assert.ok(points[k].out>=points[k-1].out && points[k].bit>points[k-1].bit);
      }
      if (audit) for(const p of points) if (p.sum!=null && !p.seen) prepared.add(p);
      steps.push({skipped,blocks:points.length,last:points.at(-1)?.out||0});
    }
    if (audit) paths[names[j]]={prepared:prepared.size,used:used.size,hits,misses,
      skipped:steps.reduce((n,s)=>n+s.skipped,0)};
  }
  if (audit) {
    assert.equal(new Set(Object.values(paths).map(p=>p.skipped)).size,1);
    console.log(JSON.stringify({scene,paths}));
    continue;
  }
  if (paced) {
    console.log(JSON.stringify({scene,paths:Object.fromEntries(Object.entries(paths)
      .map(([name,steps])=>[name,steps.map(s=>s.skipped)]))}));
    continue;
  }
  assert.deepEqual(paths.fastOverrun,paths.endProbe);
  assert.deepEqual(paths.growIndex,paths.growProbe);
  assert.deepEqual(paths.growNow,paths.growSum);
  console.log(JSON.stringify({scene,stride,height,changes,paths}));
}

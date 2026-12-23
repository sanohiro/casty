// A matching hint must never stand in for exact verification of the saved prefix.
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {inflateSync} from 'node:zlib';
import assert from 'node:assert/strict';
import {unpackIDAT} from './restart.mjs';

const [root,dir]=process.argv.slice(2);
const variants=process.env.RESTORE ? ['hintSeven','fineSeven','restoreSeven','combineSeven'] :
  ['sparseOne','sparseThree','sparseSeven','hintOne','hintSeven'];
for(const name of variants){
  const {chooseReference,learnReference}=await import(resolve(root,name,'lib/reference.mjs'));
  const {deferred,prepare}=await import(resolve(root,name,'lib/restart.mjs'));
  for(const scene of readdirSync(dir).filter(s=>s.startsWith('badge')).sort()) {
    const read=i=>unpackIDAT(readFileSync(resolve(dir,scene,i+'.png')));
    const compressed=read(0),pixels=inflateSync(compressed),size=pixels.length;
    const base={compressed,pixels,known:0};
    let hits=0,checks=0,rejected=0,peak=0;
    const slots=name.endsWith('One')?1:name.endsWith('Three')?3:7;
    for(let i=1;i<24;i++){
      const data=read(i);
      const reference=chooseReference(base,data,size);
      const expected=inflateSync(data);
      if(reference) {
        if(reference.pixels) {
          assert.equal(base.known,0);
          assert.ok(expected.equals(reference.pixels));
          hits++;
          const point=base.family.items[0].point;
          const last=Math.ceil(point.bit/8)-1;
          if(last>=131072){
            const changed=Buffer.from(data);
            changed[last]^=1<<((point.bit-1)&7);
            assert.ok(!chooseReference(base,changed,size)?.pixels);
            if(name==='restoreSeven' || name==='combineSeven'){
              assert.equal(base.known,point.out);
              assert.equal(pixels.compare(base.spare,0,point.out,0,point.out),0);
            }
            rejected++;
          }
        }
        learnReference(base,{reference,pixels:expected});
        const {items,reserved}=base.family;
        assert.ok(items.length<=slots);
        assert.equal(reserved,items.reduce((n,p)=>n+p.prefix.length+(p.delta?.length||0),0));
        assert.ok(reserved<=slots*640*1024);
        peak=Math.max(peak,reserved);
      } else {
        const restored=deferred(data,base,size);
        if(restored) assert.ok(expected.equals(restored));
        prepare(base,[{row:28}],40);
      }
      checks++;
    }
    assert.ok(base.pixels.equals(inflateSync(compressed)));
    if(scene==='badgeTwo') assert.ok(hits>0 && rejected===hits);
    if(scene==='badgeOnce') assert.equal(hits,0);
    console.log(JSON.stringify({name,scene,checks,hits,rejected,peak}));
  }
}

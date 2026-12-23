import {matchBits} from './motion-probe.mjs';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';

for (const dir of process.argv.slice(2)) {
  for (const scene of readdirSync(dir).filter(s=>s!=='profile').sort()) {
    const frames = Array.from({length:24}, (_,i)=>readFileSync(resolve(dir,scene,i+'.png'),'base64'));
    const points = [.01,.08,.2,.35,.5,.65,.8,.92,.99];
    const cases = [];
    for (let i=1;i<frames.length;i++) {
      const old=frames[i-1], current=frames[i];
      if (old===current) continue;
      const matches=points.map(p=>Number(matchBits(old,current,p)));
      cases.push({i,delta:Math.abs(current.length-old.length),length:current.length,matches});
    }
    const us=[];
    for (let j=-2; j<6; j++) {
      const start=performance.now();
      for (const {i} of cases) {
        const old=frames[i-1],current=frames[i];
        if (!matchBits(old,current,.35)) matchBits(old,current,.8);
      }
      if (j>=0) us.push(+((performance.now()-start)*1000/cases.length).toFixed(2));
    }
    console.log(JSON.stringify({scene,points,cases,us}));
  }
}

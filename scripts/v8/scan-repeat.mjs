// Deliberately force long suffix chains. The original and both controls
// must produce the same eight-bit mask, including on a complete miss.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import {middle} from './row-middle.mjs';

const src=readFileSync(new URL('./row-batch.mjs',import.meta.url),'utf8');
const stop=src.replace('if(words[i]===view.getUint32(p,true))mask|=1<<((i-1)>>>3);',
  'if(words[i]===view.getUint32(p,true)){mask|=1<<((i-1)>>>3);if(mask===255)return mask;}');
assert.notEqual(stop,src);
const limited=stop.replace('    for(let i=last[pair];i;i=next[i]){\n      if(words[i]===view',
  '    for(let i=last[pair];i;i=next[i]){\n      if(--budget<0)return -1;\n      if(words[i]===view')
  .replace('export function scanView(){','export function scanView(){\n  let budget=256;');
assert.notEqual(limited,stop);
const variants=[{name:'native',probe:(a,b)=>middle(a,b,4096,8)}];
for(const [name,text] of [['scan',src],['early',stop],['bounded',limited]]){
  const {viewWindow}=await import('data:text/javascript;base64,'+Buffer.from(text).toString('base64'));
  variants.push({name,probe(a,b){
    const mask=viewWindow(a,b,8);
    return mask<0?middle(a,b,4096,8):mask;
  }});
}
if(process.argv[2]){
  const root=process.argv[2];
  const cases=[];
  for(const {scene,samples} of readFileSync(resolve(root,'row-spread.jsonl'),'utf8').trim().split('\n').map(JSON.parse)){
    const group=scene.match(/^(edge|ridge|fresh|harbor)/)[1];
    const png=i=>readFileSync(resolve(root,group,scene,i+'.png'),'base64');
    for(const [i,,...masks] of samples){
      let a=png(i),b=png(i-1);
      if(a.length<b.length)[a,b]=[b,a];
      for(let j=1;j<=15;j++){
        const mid=b.length*j>>>6<<2;
        const cut=s=>Buffer.from(s.slice(mid-4096,mid+4096),'base64').toString('base64');
        cases.push([cut(a),cut(b),masks[j-1]]);
      }
    }
  }
  assert.equal(cases.length,5520);
  for(let r=0;r<=12;r++)for(let i=0;i<4;i++){
    const {name,probe}=variants[(r+i)%4];
    const t=performance.now();
    let mismatch=0;
    for(const [a,b,mask] of cases)mismatch|=probe(a,b)^mask;
    const us=(performance.now()-t)*1000/cases.length;
    assert.equal(mismatch,0);
    if(r)console.log(JSON.stringify({node:process.version,scene:'windows',name,run:r,us}));
  }
  process.exit(0);
}
const zero=Buffer.alloc(6144), collision=Buffer.alloc(6144);
for(let p=384;p<6144;p+=768)collision.writeUInt32LE(0xffffffff,p);
for(const [scene,buf] of [['repeat',zero],['collision',collision]]){
  const a=zero.toString('base64'),b=buf.toString('base64');
  const expected=variants[0].probe(a,b);
  assert.equal(expected,scene==='repeat'?255:0);
  for(let r=0;r<=8;r++)for(let j=0;j<4;j++){
    const {name,probe}=variants[(r+j)%4];
    let sum=0;
    const start=performance.now();
    for(let k=0;k<24;k++)sum+=probe(a,b);
    const us=(performance.now()-start)*1000/24;
    assert.equal(sum,24*expected);
    if(r)console.log(JSON.stringify({node:process.version,scene,name,run:r,us}));
  }
}

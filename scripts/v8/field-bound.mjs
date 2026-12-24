// Optimistic bound. Scan the full trusted stream and ignore the cost of
// indexing, storing a dictionary, prefix copies and Worker communication.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {inflateSync} from 'node:zlib';
import {indexBlocks,unpackIDAT} from './restart.mjs';
import assert from 'node:assert/strict';
const [dir,audit]=process.argv.slice(2);
for(const line of readFileSync(audit,'utf8').trim().split('\n')){
  const {file,pairs}=JSON.parse(line);
  const phases={},seen=new Map(),gaps={};
  let prev,base,index=0,t=0;
  for(const {data,pos,phase} of JSON.parse(readFileSync(join(dir,file)))){
    if(data===prev?.data && pos===prev.pos)continue;
    if(seen.has(data)){
      const gap=t-seen.get(data);
      gaps[gap]=(gaps[gap]||0)+1;
    }
    seen.set(data,t++);
    const skip=!prev || pos!==prev.pos || data.length<32768;
    const bytes=Buffer.from(data,'base64');
    const idat=unpackIDAT(bytes);
    const pixels=inflateSync(idat);
    const current={data,pos,idat,pixels};
    if(!skip){
      const [label,size,patch]=pairs[index++];
      assert.equal(label,phase);assert.equal(size,bytes.length);
      const r=phases[phase]??={n:0,patch:0,right:0,bytes:0,sent:0,base:0,prev:0,total:0};
      r.n++;r.bytes+=size;r.total+=pixels.length;
      r.sent+=patch?patch.reduce((n,p)=>n+p[4],0):size;
      if(patch)r.patch++;
      if(patch?.length===1 && patch[0][0]===158 && patch[0][2]===2)r.right++;
      for(const [k,ref] of [['base',base],['prev',prev]]){
        ref.points??=indexBlocks(ref.idat);
        const hit=ref.points.findLast(p=>{
          const n=Math.ceil(p.bit/8);
          return n<=idat.length && !ref.idat.compare(idat,0,n,0,n);
        });
        if(hit){
          assert.equal(ref.pixels.compare(pixels,0,hit.out,0,hit.out),0);
          r[k]+=hit.out;
        }
      }
      if(!patch)base=current;
    }else base=current;
    prev=current;
  }
  assert.equal(index,pairs.length);
  console.log(JSON.stringify({file,distinct:seen.size,gaps,phases}));
}

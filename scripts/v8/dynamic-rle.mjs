// Replay the video transition, preserving the actual base after a miss.
// Compare decoded patch composition with every original frame separately.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {inflateSync} from 'node:zlib';
import {unpackIDAT} from './restart.mjs';
import assert from 'node:assert/strict';
const [root,mode,round,stream='video']=process.argv.slice(2);
const frames=JSON.parse(readFileSync(resolve(root,'dynamic',stream+'.json')));
const worker=new Worker(resolve(root,mode==='trial'?'trial/lib/png-patch.js':mode+'.mjs'));
function rgb(data){
  const w=data.readUInt32BE(16),h=data.readUInt32BE(20),stride=w*3;
  const raw=inflateSync(unpackIDAT(data));
  assert.equal(raw.length,(stride+1)*h);
  const pixels=Buffer.alloc(h*stride);
  for(let y=0;y<h;y++){
    const start=y*(stride+1),f=raw[start];
    assert.ok(f===0||f===2);
    raw.copy(pixels,y*stride,start+1,start+1+stride);
    if(f && y)for(let j=y*stride;j<(y+1)*stride;j++)pixels[j]+=pixels[j-stride];
  }
  return {pixels,w,h};
}
let slot=new ArrayBuffer(2097152),base;
const check=round==='check';
await once(worker,'online');
for(const warm of check?[false]:[true,false]){
  let sent=0,patches=0,comparisons=0;
  const times=[],start=performance.now(),usage=process.cpuUsage();
  for(let i=1;i<frames.length;i++){
    const t=performance.now();
    const data=frames[i].data,buffer=Buffer.from(slot);
    const n=buffer.write(data,'base64');
    assert.equal(n,Buffer.byteLength(data,'base64'));
    const msg=once(worker,'message');
    worker.postMessage({seed:i===1?frames[0].data:undefined,data:buffer.subarray(0,n),wireSize:data.length,
      local:true,cols:160,rows:40},[slot]);
    const [out]=await msg;
    slot=out.buffer;comparisons++;
    if(out.patch){
      patches++;
      for(const p of out.patch)sent+=p.data.length;
    }else sent+=n;
    times.push(performance.now()-t);
    if(check){
      assert.ok(Buffer.from(slot,0,n).equals(Buffer.from(data,'base64')));
      const full=rgb(Buffer.from(data,'base64'));
      if(i===1)base=rgb(Buffer.from(frames[0].data,'base64'));
      if(!out.patch){base=full;continue;}
      const composed=Buffer.from(base.pixels);
      for(const p of out.patch){
        const {pixels,w,h}=rgb(Buffer.from(p.data));
        assert.equal(p.cols*8,w);assert.equal(p.rows*18,h);
        for(let y=0;y<h;y++)pixels.copy(composed,3*((p.row*18+y)*base.w+p.col*8),y*w*3,(y+1)*w*3);
      }
      assert.ok(full.pixels.equals(composed));
    }
  }
  if(!warm)console.log(JSON.stringify({mode,round,stream,comparisons,patches,sent,cpu:process.cpuUsage(usage),wall:performance.now()-start,times}));
}
worker.postMessage({close:true});await once(worker,'exit');

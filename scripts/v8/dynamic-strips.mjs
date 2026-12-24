// A high-entropy crop can contain long repeated bands. Fixed probes
// systematically miss some periods, so test every period in this range.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {deflateSync,inflateSync} from 'node:zlib';
import assert from 'node:assert/strict';
const pick=await import('data:text/javascript;base64,'+Buffer.from(readFileSync(resolve(process.argv[2],'guard.mjs'),'utf8').split("import { parentPort }")[0]+'\n').toString('base64'));
let state=39;
for(let period=2;period<=22;period++){
  const stride=1441,raw=Buffer.alloc(stride*270);
  for(let y=0;y<270;y++){
    const off=y*stride;
    raw[off]=y?2:0;
    if(y%period===period-1)raw.copy(raw,off+1,off-stride+1,off);
    else for(let x=1;x<stride;x++){
      state=(Math.imul(state,1664525)+1013904223)>>>0;
      raw[off+x]=state>>>24;
    }
  }
  const standard=deflateSync(raw,{level:1});
  const guarded=deflateSync(raw,pick.select(raw,'rle'));
  assert.ok(inflateSync(guarded).equals(raw));
  console.log(JSON.stringify({period,base:standard.length,guard:guarded.length}));
}

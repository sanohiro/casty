import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {leading,topSpan,lane,late} from './probe-rows.mjs';
import {inflateSync} from 'node:zlib';
import {unpackIDAT} from './restart.mjs';
import assert from 'node:assert/strict';

const [root,...files]=process.argv.slice(2);
for(const path of files)for(const {group,scene,pairs} of readFileSync(path,'utf8').trim().split('\n').map(JSON.parse)){
  const data=Array.from({length:24},(_,i)=>readFileSync(resolve(root,group,scene,i+'.png'),'base64'));
  const expected=data.map(d=>inflateSync(unpackIDAT(Buffer.from(d,'base64'))));
  for(const chunks of [1,2,4]){
    const values=data.map(d=>leading(d,chunks));
    for(const [i,v] of values.entries())if(v)assert.ok(expected[i].subarray(0,v.pixels.length).equals(v.pixels));
    const spans=pairs.map(({i,patch})=>{
      const v=topSpan(values[i-1],values[i]);
      if(v){
        let first=v.width,last=0,changed=0,y=-1;
        for(let j=0;j<v.rows;j++){
          const start=j*(v.width*3+1)+1;
          let dirty=false;
          for(let k=0;k<v.width*3;k++)if(expected[i][start+k]!==expected[i-1][start+k]){
            first=Math.min(first,Math.floor(k/3));last=Math.max(last,1+Math.floor(k/3));dirty=true;
          }
          if(dirty){if(!changed)y=j;changed++;}
        }
        assert.deepEqual([v.left,v.right,v.changed,v.first],[first,last,changed,y]);
      }
      return [i,+patch,+lane(v),v?.rows,v?.changed,v?.left,v?.right,...(process.env.LATE_ROWS?[v?.first,+late(v)]:[])];
    });
    console.log(JSON.stringify({scene,group,chunks,spans}));
  }
}

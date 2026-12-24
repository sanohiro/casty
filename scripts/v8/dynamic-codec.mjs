// Reconstruct the exact uncompressed crop input for successful and rejected
// single crops. Evaluate lossless encoders separately from whole-Worker times.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {deflateSync,inflateSync,constants} from 'node:zlib';
import assert from 'node:assert/strict';
import {select} from './crop-choice.mjs';
import {choose} from './local-encode.mjs';
const [lab,corpus]=process.argv.slice(2);
const source=readFileSync(resolve(lab,'trial/lib/png-patch.js'),'utf8');
const core=source.slice(source.indexOf('function pngChecksum'),source.indexOf('let base;')).replace('const patches = [];','mark(rects.length); const patches = [];');
let count=0;
const {decode,compare}=Function('mark','zlib','inflateSync','deflateSync','release',core+';return {decode,compare}')(
  n=>{count=n;},await import('node:zlib'),inflateSync,(raw,opts)=>{
    if(capture)capture.push(Buffer.from(raw));
    return deflateSync(raw,opts);
  },()=>{});
let capture;
const codecs={
  base:()=>({level:1}),
  match:(raw,budget)=>choose(raw,budget,true),
  runs:raw=>select(raw,'rle'),
  literals:raw=>select(raw,'literals'),
  large:raw=>raw.length>=65536?{level:1,memLevel:9}:{level:1},
  // The sample must save at least its own extra pass over the data.
  probe:raw=>{
    if(raw.length<65536)return {level:1};
    const at=raw.length>>>1;
    const sample=raw.subarray(at,at+8192);
    return deflateSync(sample,{level:1}).length>6144?{level:1,strategy:constants.Z_RLE}:{level:1};
  }
};
const groups={};
for(const scene of ['video','game','feed','photos','ads','hud','sprite','gallery','animation']){
  const frames=['video','game','feed','photos'].includes(scene)?JSON.parse(readFileSync(resolve(lab,'dynamic',scene+'.json'))):
    Array.from({length:24},(_,i)=>({pos:'fixed',data:readFileSync(resolve(corpus,scene,i+'.png'),'base64')}));
  const rows=groups[scene]=[];
  let prev,base;
  for(const {data,pos} of frames){
    if(prev && prev.data===data && prev.pos===pos)continue;
    const frame=decode(data);
    if(prev && prev.pos===pos && data.length>=32768 && frame){
      const budget=data.length*0.75*0.9;
      capture=[];
      const result=compare(base,frame,160,40,true,budget,false);
      if(count===1 && capture.length===1){
        rows.push({raw:capture[0],budget,full:Buffer.byteLength(data,'base64')});
      }
      capture=null;
      if(!result)base=frame;
    }else base=frame;
    prev={data,pos};
  }
}
// Keep verification and warm-up outside every timing interval.
for(const [name,rows] of Object.entries(groups)){
  if(!rows.length)continue;
  const labels=Object.keys(codecs);
  for(const label of labels){
    for(const {raw,budget} of rows)assert.ok(inflateSync(deflateSync(raw,codecs[label](raw,budget))).equals(raw));
  }
  for(let r=0;r<labels.length;r++){
    for(let j=0;j<labels.length;j++){
      const label=labels[(j+r)%labels.length],pick=codecs[label];
      let changed=0,sent=0,rejected=0;
      const start=process.cpuUsage();
      for(const {raw,budget,full} of rows){
        const opts=pick(raw,budget);
        if(opts.level!==1 || opts.strategy || opts.memLevel)changed++;
        const size=deflateSync(raw,opts).length+57;
        if(size+96>=budget){sent+=full;rejected++;}
        else sent+=size;
      }
      console.log(JSON.stringify({name,label,r,n:rows.length,changed,sent,rejected,cpu:process.cpuUsage(start)}));
    }
  }
}

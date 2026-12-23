// Offline screen for a better second checkpoint. Keep the same zlib state
// for all cuts. The work estimates exclude scheduling and comparisons.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createInflate} from 'node:zlib';
import {unpackIDAT} from './restart.mjs';

const [file,bench,lab]=process.argv.slice(2);
const {lowerBound}=await import(pathToFileURL(resolve(lab,'refine/lib/continue-step.mjs')));
const cuts=[0.30,0.45,0.60,0.75];

async function prefixes(image) {
  const body=unpackIDAT(image);
  const result=Buffer.allocUnsafe(2765520);
  const stream=createInflate({chunkSize:2765521});
  const chunks=[], ends=[];
  stream.on('data',chunk=>chunks.push(chunk));
  let start=0, length=0;
  try {
    for(const cut of cuts) {
      const end=Math.floor(body.length*cut);
      await new Promise((ok,fail)=>{
        stream.once('error',fail);
        stream.write(body.subarray(start,end),error=>error ? fail(error) : ok());
      });
      for (const chunk of chunks.splice(0)) {
        // Copy out the bytes before the next write. No assumptions about
        // sharing output buffers between zlib callbacks.
        chunk.copy(result,length);
        length+=chunk.length;
      }
      ends.push(length);
      start=end;
    }
    return ends.map(end=>result.subarray(0,end));
  } finally {
    stream.destroy();
  }
}

for(const {group,scene,pairs} of readFileSync(file,'utf8').trim().split('\n').map(JSON.parse)) {
  const read=i=>readFileSync(resolve(group==='cadence'?'kit':bench,group,scene,i+'.png'));
  const trials=[];
  let prev=0, left;
  for (const {i,size,patch} of pairs) {
    if (size>=262144) {
      left??=await prefixes(read(prev));
      const right=await prefixes(read(i));
      const counts=right.map((b,j)=>[lowerBound(left[j],b),left[j].length+b.length]);
      if (counts.some(([cells])=>cells>1280)) assert.equal(patch,false);
      trials.push([i,...counts]);
      left=right;
    } else left=undefined;
    prev=i;
  }
  console.log(JSON.stringify({group,scene,trials}));
}

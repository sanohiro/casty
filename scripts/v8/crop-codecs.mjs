// Measure compression separately using the exact filtered scanlines of Worker crops.
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inflateSync, deflateSync, constants } from 'node:zlib';
import assert from 'node:assert/strict';
import { select } from './crop-choice.mjs';
import { unpackIDAT } from './restart.mjs';

const worker = new Worker(new URL('../../lib/png-patch.js', import.meta.url));
const variants = {
  base: {level:1}, store: {level:0}, small: {level:1, memLevel:5},
  large: {level:1, memLevel:9}, rle: {level:1, strategy:constants.Z_RLE},
  huffman: {level:1, strategy:constants.Z_HUFFMAN_ONLY},
  fixed: {level:1, strategy:constants.Z_FIXED},
  window: {level:1, windowBits:11}, compact: {level:1, windowBits:10, memLevel:4}
};
if(process.env.CHUNK_SCAN){
  for(const key of Object.keys(variants))if(key!=='base')delete variants[key];
  for(const size of [32768,65536,131072,262144])variants['chunk'+size]={level:1,chunkSize:size};
  variants.reserve=raw=>({level:1,chunkSize:Math.max(16384,raw.length+Math.ceil(raw.length/64)+64)});
}
if (process.env.AUTO) {
  for (const key of Object.keys(variants)) if (key !== 'base') delete variants[key];
  variants.rle = 'rle';
  variants.huffman = 'huffman';
}
try {
  const scenes = process.env.SCENES?.split(',') || ['ad','ads','article','hud','animation','sprite','pause'];
  for (const scene of scenes) {
    const load = i => readFileSync(resolve(process.argv[2],scene,i+'.png'));
    worker.postMessage({seed:load(0).toString('base64')});
    const groups = new Map();
    for (let i=1; i<24; i++) {
      const data = load(i);
      worker.postMessage({data, wireSize:4*Math.ceil(data.length/3),cols:128,rows:40,local:true});
      const [reply] = await once(worker,'message');
      for (const patch of reply.patch || []) {
        const raw = inflateSync(unpackIDAT(Buffer.from(patch.data)));
        const kind = raw.length < 8192 ? 'tiny' : raw.length < 65536 ? 'medium' : 'large';
        if (!groups.has(kind)) groups.set(kind,[]);
        groups.get(kind).push(raw);
      }
    }
    for (const [kind,items] of groups) {
      const stats = {};
      const repeat = Math.max(1,Math.ceil(32/items.length));
      const keys = Object.keys(variants);
      for (let pass=-2; pass<9; pass++) {
        for (let i=0; i<keys.length; i++) {
          const key = keys[(i+pass+2)%keys.length];
          const options = variants[key];
          const encode = typeof options==='function' ? raw=>deflateSync(raw,options(raw)) : typeof options === 'string'
            ? raw => deflateSync(raw,select(raw,options)) : raw => deflateSync(raw,options);
          const record = stats[key] ??= {bytes:0, us:[]};
          let total = 0;
          const start = performance.now();
          for (let j=0; j<repeat; j++) {
            for (const raw of items) total += encode(raw).length;
          }
          const us = (performance.now()-start)*1000/(repeat*items.length);
          if (pass>=0) record.us.push(+us.toFixed(2));
          if (pass===-2) {
            record.bytes = total/repeat;
            if (typeof options === 'string') record.chosen = items.filter(raw => select(raw,options).strategy).length;
            for (const raw of items) {
              const result=encode(raw);
              assert.ok(inflateSync(result).equals(raw));
              if(process.env.CHUNK_SCAN){
                if(!result.equals(deflateSync(raw,variants.base)))record.different=(record.different||0)+1;
                const chunk=typeof options==='function'?options(raw).chunkSize:options.chunkSize||16384;
                record.fullBuffers=(record.fullBuffers||0)+Math.floor(result.length/chunk);
              }
            }
          }
        }
      }
      console.log(JSON.stringify({scene, kind, count:items.length, raw:items.reduce((n,b)=>n+b.length,0), stats}));
    }
  }
} finally { await worker.terminate(); }

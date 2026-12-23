// Alternate shorter and longer shared prefixes against the same retained base.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { unpackIDAT } from './restart.mjs';

const [dir,build]=process.argv.slice(2);
const { partial,indexBlocks }=await import(pathToFileURL(resolve(build,'lib/restart.mjs')));
const load=(height,i)=>unpackIDAT(readFileSync(resolve(dir,'tile'+height,i+'.png')));
const compressed=load(580,0), pixels=inflateSync(compressed);
const base={compressed,pixels,blocks:indexBlocks(compressed)};
const positions=[];
let up=0,down=0,misses=0,spare;
for (let i=1;i<24;i++) {
  const data=load([580,340,460,160,580,40,250][(i-1)%7],i);
  const result=partial(data,base,pixels.length);
  if (!result) {
    misses++;
    continue;
  }
  assert.ok(result.equals(inflateSync(data)));
  assert.equal(spare??result,result);
  spare=result;
  if (base.known>positions.at(-1)) up++;
  if (base.known<positions.at(-1)) down++;
  positions.push(base.known);
}
assert.ok(up && down && misses && pixels.equals(inflateSync(compressed)));
console.log(JSON.stringify({up,down,misses,positions}));

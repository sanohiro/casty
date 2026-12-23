// Keep disassembly separate from all wall time measurements.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {unpackIDAT,indexBlocks} from './restart.mjs';
import assert from 'node:assert/strict';

const [root,build]=process.argv.slice(2);
const {fastIndex}=await import(resolve(build,'lib/fast-index.mjs'));
const inputs=['sweepDown','sweepUp','sweepHop'].map(name=>{
  const data=unpackIDAT(readFileSync(resolve(root,name,'0.png')));
  return {data,expected:indexBlocks(data).map(({bit,out})=>[bit,out])};
});
for(let i=0;i<18;i++){
  const {data,expected}=inputs[i%inputs.length];
  assert.deepEqual(fastIndex(data).map(({bit,out})=>[bit,out]),expected);
}

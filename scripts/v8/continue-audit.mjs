// Check the actual streaming output against the original full inflate.
// The independent oracle supplies patch eligibility, including narrow motion.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {inflateSync} from 'node:zlib';
import {unpackIDAT} from './restart.mjs';
import {pathToFileURL} from 'node:url';
const [file,bench,variant]=process.argv.slice(2);
const {pair}=await import(variant ? pathToFileURL(resolve(variant,'lib/continue.mjs')) : './continue.mjs');
for(const {group,scene,pairs} of readFileSync(file,'utf8').trim().split('\n').map(JSON.parse)) {
  const read=i=>readFileSync(resolve(group==='cadence'?'kit':bench,group,scene,i+'.png'));
  const trials=[];
  let old=read(0),raw=inflateSync(unpackIDAT(old));
  for(const {i,size,patch} of pairs) {
    const data=read(i),expected=inflateSync(unpackIDAT(data));
    assert.ok(!old.equals(data) && size===Math.min(data.length,old.length));
    const prefix=[];
    const r=await pair(old.toString('base64'),data,variant?(process.argv[5]||'step'):'stream',n=>prefix.push(n));
    if (r?.skip) {
      assert.equal(patch,false);
      assert.equal(prefix.length,2);
    } else if (r) {
      assert.ok(r.base.equals(raw) && r.frame.equals(expected));
    }
    trials.push([i,r?.skip?'skip':r?'resume':'fallback',...prefix]);
    old=data;
    raw=expected;
  }
  console.log(JSON.stringify({group,scene,trials}));
}

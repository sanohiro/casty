// Simulate a short write and EAGAIN during frame A, a pending B, then a
// fallback stdout.write that keeps its buffer live after the call returns.
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';

process.env.CASTY_TRANSPORT='inline';
process.env.CASTY_PARTIAL='0';
delete process.env.TMUX;
const stdout=process.stdout;
Object.defineProperty(stdout,'isTTY',{value:true});
const events=[],held=[];
let stage=0;
fs.writeSync=(fd,b,off,n)=>{
  assert.equal(fd,stdout.fd);
  if(stage++===0)n=1111;
  else if(stage===2)throw Object.assign(new Error('retry'),{code:'EAGAIN'});
  const last=events.at(-1);
  if(last?.backing!==b.buffer || off===0)events.push({backing:b.buffer,chunks:[]});
  events.at(-1).chunks.push(Buffer.from(b.subarray(off,off+n)));
  return n;
};
syncBuiltinESMExports();
stdout.write=v=>{held.push(v);return true;};
const k=await import(pathToFileURL(resolve(process.argv[2],'lib/kitty.js')));
k.finishTransportProbe();
k.setDisplaySize(160,45);
const messages='ABCDE'.split('').map((letter,i)=>letter.repeat(96000+4*i));
k.sendFrame(messages[0]);
assert.ok(stdout.writableCorked);
k.sendFrame(messages[1]);
for(let i=0;i<300 && (events.length<2 || stdout.writableCorked);i++)await wait(5);
assert.equal(events.length,2);
assert.equal(events[0].backing,events[1].backing);
k.frameAcknowledged(); k.frameAcknowledged();
stdout.cork();
k.sendFrame(messages[2]);
stdout.uncork();
assert.equal(held.length,1);
const snapshot=Buffer.from(held[0]);
k.frameAcknowledged();
for (const payload of messages.slice(3)) {
  k.sendFrame(payload);
  for(let i=0;stdout.writableCorked && i<100;i++) await wait(5);
  k.frameAcknowledged();
}
assert.equal(events.length,4);
assert.deepEqual(held[0],snapshot);
assert.notEqual(held[0].buffer,events[2].backing);
assert.equal(events[2].backing,events[3].backing);
const output=events.map(e=>Buffer.concat(e.chunks));
output.splice(2,0,snapshot);
for (let i=0;i<5;i++) {
  const body=Array.from(output[i].toString('latin1').matchAll(/\x1b_G[^;]*;([A-E]+)\x1b\\/g),m=>m[1]).join('');
  assert.equal(body,messages[i]);
}
k.cleanup();
console.error('PASS: partial write, EAGAIN, pending frame, fallback, backing ownership, payloads');

// Queue new work before the first zlib callbacks can run. Compare every
// patch and the ownership of each returned input with the synchronous Worker.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {Worker} from 'node:worker_threads';
import {pair} from './continue.mjs';
import {unpackIDAT} from './restart.mjs';
import {inflateSync} from 'node:zlib';

const [fixtures,lab]=process.argv.slice(2);
const read=(scene,i)=>readFileSync(resolve(fixtures,scene,i+'.png'));
const first=read('allRows',0), broad=read('allRows',1), top=read('topOnly',1);
for (const mode of ['serial','gated','stream','bulk']) {
  const result=await pair(first,top,mode);
  assert.ok(result.base.equals(inflateSync(unpackIDAT(first))));
  assert.ok(result.frame.equals(inflateSync(unpackIDAT(top))));
  // Break the zlib trailer on an image that must resume. It cannot
  // produce a verified patch based on just the prefix.
  const bad=Buffer.from(top);
  bad[bad.length-17]^=1;
  await assert.rejects(pair(first,bad,mode));
}
async function drive(root) {
  const worker=new Worker(resolve(root,'lib/png-patch.js'));
  const replies=[], expected=[];
  worker.on('message',({patch,buffer,length})=>{
    const data=Buffer.from(buffer,0,length);
    assert.ok(data.equals(expected[replies.length]));
    data.fill(0);
    replies.push(patch ?? null);
  });
  const seed=data=>worker.postMessage({seed:data.toString('base64')});
  function send(image,cols=128,local=true) {
    const data=Buffer.allocUnsafeSlow(image.length);
    image.copy(data);
    expected.push(image);
    worker.postMessage({data,wireSize:4*Math.ceil(data.length/3),cols,rows:40,local},[data.buffer]);
    assert.equal(data.byteLength,0);
  }
  const done=once(worker,'exit');
  seed(first);
  send(broad);
  send(broad);
  worker.postMessage({discard:true});
  seed(first);
  send(top);
  send(first);
  send(read('topOnly',2));
  seed(first);
  send(top,127);
  seed(first);
  send(top,128,false);
  seed(first);
  const damaged=Buffer.from(top);
  damaged[damaged.length-17]^=1;
  send(damaged);
  seed(first);
  send(top);
  worker.postMessage({close:true});
  assert.deepEqual(await done,[0]);
  assert.equal(replies.length,expected.length);
  assert.equal(replies[0],null);
  assert.deepEqual(replies[1],[]);
  assert.ok(replies[2].length);
  assert.equal(replies.at(-2),null);
  assert.ok(replies.at(-1).length);
  return replies;
}
const base=await drive('kit/base');
for(const mode of ['serial','gated','stream','bulk','word','wide','step','refine','density',...process.argv.slice(4)]) {
  assert.deepEqual(await drive(resolve(lab,mode)),base);
  console.log(JSON.stringify({mode,queued:base.length}));
}

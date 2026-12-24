// Verify the candidate's storage lifetime outside timed measurements.
import {WebSocketServer} from 'ws';
import {once} from 'node:events';
import {resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
const {CDPClient}=await import(resolve(process.argv[2],'streak/lib/cdp.js'));
const server=new WebSocketServer({host:'127.0.0.1',port:0,perMessageDeflate:false});
await once(server,'listening');
const client=new CDPClient(),connected=once(server,'connection');
const method='Page.screencastFrame';
await client.connect('ws://127.0.0.1:'+server.address().port);
const [peer]=await connected;
const body='a'.repeat(300000);
let seq=0;
async function send(data){
  const expected={data,sessionId:++seq,metadata:{offsetTop:seq}};
  const reply=once(client,method);
  peer.send(JSON.stringify({method,params:expected}));
  const [result]=await reply;
  assert.deepEqual(result,expected);
  return result;
}
try{
  const first=await send(body);
  for(let i=1;i<5;i++) await send(body);
  assert.ok(!client._streak.bytes);
  await send(body);
  const saved=client._streak.bytes;
  assert.equal(saved.length,body.length);
  await send(body);
  assert.equal(client._streak.bytes,saved);
  await send(body.slice(0,-1)+'b');
  assert.ok(!client._streak.bytes);
  assert.equal(first.data,body);
  for(let i=0;i<6;i++) await send(body);
  assert.ok(client._streak.bytes);
  await sleep(350);
  assert.ok(!client._streak.bytes && !client._streak.text);
  for(let i=0;i<6;i++) await send(body);
  assert.ok(client._streak.bytes);
  await send(body.slice(0,8192));
  assert.ok(!client._streak.bytes);
  for(let i=0;i<6;i++) await send(body);
  assert.ok(client._streak.bytes);
}finally{
  const done=once(client,'close');
  client.close();
  await done;
  server.close();
}
assert.equal(client._streak,null);
console.log(JSON.stringify({events:seq,idle:true,close:true}));

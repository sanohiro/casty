// Measure only the receiving process. A separate server replays local
// messages one at a time so a slow consumer cannot accumulate a backlog.
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {WebSocketServer} from 'ws';
import assert from 'node:assert/strict';
import {Session} from 'node:inspector/promises';
const [root,mode,scenario,round]=process.argv.slice(2);
const field=scenario.startsWith('field-');
const frames=field?JSON.parse(readFileSync(resolve(root,scenario.slice(6)+'.json'))).map(f=>f.data):Array.from({length:8},(_,i)=>readFileSync(resolve(root,'film',i+'.png'),'base64'));
// Simulate equal lengths and late changes without decoding an image.
// The CDP client must preserve all data and fresh metadata.
if(scenario==='tail') for(let i=1;i<8;i++) frames[i]=frames[0].slice(0,-8)+String(i).repeat(8);
if(scenario==='blind') for(let i=1;i<8;i++) frames[i]=frames[0].slice(0,2048)+String(i)+frames[0].slice(2049);
const method='Page.screencastFrame';
const select=i=>field?i:scenario==='same'?0:scenario==='burst'?Math.floor(i/5)%8:scenario==='switch'&&i%32<16?0:i%8;
const cycle=field?frames.length:32;
// Replay complete visits so an arbitrary cut cannot exaggerate repeats.
const warm=field?cycle:24,n=field?cycle*Math.ceil(400/cycle):128;
let previous,duplicates=0;
if(mode==='server'){
  const server=new WebSocketServer({host:'127.0.0.1',port:0,perMessageDeflate:false});
  await once(server,'listening');
  const messages=Array.from({length:cycle},(_,i)=>Buffer.from(JSON.stringify({method,params:{data:frames[select(i)],metadata:{offsetTop:i},sessionId:i}})));
  server.on('connection',ws=>{
    let i=0;
    ws.on('message',()=>ws.send(messages[i++%cycle],{binary:false}));
    ws.on('close',()=>server.close());
  });
  process.send(server.address().port);
  process.disconnect();
}else{
  const {CDPClient}=await import(mode==='base'?'../../lib/cdp.js':resolve(root,'..',mode,'lib/cdp.js'));
  const child=fork(new URL(import.meta.url),[root,'server',scenario]);
  const done=once(child,'exit');
  const [port]=await once(child,'message');
  const client=new CDPClient();
  await client.connect('ws://127.0.0.1:'+port);
  const session=new Session();
  if(round==='profile'){
    session.connect();
    await session.post('Profiler.enable');
    await session.post('Profiler.setSamplingInterval',{interval:100});
  }
  const sent=[],latency=[],retained=[];
  let i=0,usage,start,wall,cpu,profile;
  await new Promise(resolve=>{
    client.on(method,params=>{
      const now=performance.now();
      if(i>=warm) latency.push(now-sent[i]);
      const index=select(i%cycle);
      assert.equal(params.sessionId,i%cycle);
      assert.equal(params.metadata.offsetTop,i%cycle);
      assert.equal(params.data.length,frames[index].length);
      if(round==='verify') assert.equal(params.data,frames[index]);
      if(field){
        if(params.data===previous && i>=warm)duplicates++;
        previous=params.data;
      }
      if(!field || round==='verify')retained[index]=params.data;
      if(++i===warm+n){
        wall=now-start;
        cpu=process.cpuUsage(usage);
        resolve();
      }else if(i===warm) begin();
      else request();
    });
    async function begin(){
      if(round==='profile') await session.post('Profiler.start');
      usage=process.cpuUsage();
      start=performance.now();
      request();
    }
    function request(){sent[i]=performance.now();client._ws.send('ack');}
    request();
  });
  if(round==='profile'){
    ({profile}=await session.post('Profiler.stop'));
    session.disconnect();
  }
  client.close();
  await done;
  retained.forEach((data,i)=>assert.equal(data,frames[i]));
  if(round==='verify') console.log(JSON.stringify({mode,scenario,verified:i}));
  else if(profile){
    const tally=Object.create(null);
    for(const node of profile.nodes){
      const name=node.callFrame.functionName||'(anonymous)';
      if(node.hitCount) tally[name]=(tally[name]||0)+node.hitCount;
    }
    console.log(JSON.stringify({mode,scenario,tally}));
  }else console.log(JSON.stringify({mode,scenario,round:+round,n,...(field?{duplicates}:{}),wall,cpu,latency,peak:process.resourceUsage().maxRSS}));
}

// Run inside a private Kitty instance. Only count DA1 and device-status
// responses. The latter travel through the terminal input channel.
import {readFileSync,appendFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import assert from 'node:assert/strict';
const [root,job,...args]=process.argv.slice(2);
const log=(file,obj)=>appendFileSync(resolve(root,file),JSON.stringify(obj)+'\n');
if(job==='batch'){
  const jobs=JSON.parse(readFileSync(resolve(root,'jobs.json')));
  for(const [node,...task] of jobs){
    const p=spawnSync(node,[fileURLToPath(import.meta.url),root,...task],{
      stdio:['inherit','inherit','pipe'],timeout:30000,env:{...process.env,CASTY_TRANSPORT:'file',CASTY_PARTIAL:'1'}});
    if(p.status!==0){log('errors.jsonl',{task,error:p.stderr?.toString().slice(-800)});process.exit(1);}
  }
  log('done.jsonl',{jobs:jobs.length});
}else{
  const [round,...scenes]=args;
  assert.ok(process.stdin.isTTY && process.stdout.isTTY && process.env.KITTY_WINDOW_ID);
  const audit=round==='0';
  if(audit){
    process.env.CASTY_TRACE_MOUSE='1';
    process.env.CASTY_TRACE_DIR=root;
  }
  const kitty=await import(resolve(root,job,'lib/kitty.js'));
  kitty.finishTransportProbe();
  assert.equal(kitty.transport,'file');
  kitty.setDisplaySize(160,40);
  kitty.setFrameAcks(true);
  process.stdin.setRawMode(true);
  let tail='',ack,probe;
  process.stdin.on('data',chunk=>{
    tail+=chunk.toString('latin1');
    for(const m of tail.matchAll(/\x1b\[(?:\?[\d;]+c|0n)/g)){
      if(m[0].endsWith('c')){kitty.frameAcknowledged();ack?.();ack=null;}
      else {probe?.();probe=null;}
    }
    tail=tail.slice(Math.max(tail.lastIndexOf('c'),tail.lastIndexOf('n'))+1).slice(-80);
  });
  const trace=audit?(await import(resolve(root,job,'lib/trace.js'))).mouseTraceFile:null;
  let offset=0;
  for(const scene of scenes){
    const frames=JSON.parse(readFileSync(resolve(root,scene,'band.json')));
    const times=[],input=[],gaps=[];
    kitty.resetFrameCache();
    let epoch,usage,last;
    for(let i=0;i<frames.length;i++){
      if(i===9){usage=process.cpuUsage();epoch=performance.now();}
      const start=performance.now();
      const a=new Promise(r=>ack=()=>r(performance.now()-start));
      kitty.sendFrame(frames[i].data);
      const t=performance.now();
      const b=new Promise(r=>probe=()=>r(performance.now()-t));
      process.stdout.write('\x1b[5n');
      const timer=setTimeout(()=>{throw Error('Missing DA1 or DSR for '+scene+' '+i);},2000);
      const [da,ds]=await Promise.all([a,b]);
      clearTimeout(timer);
      if(i>=9){times.push(da);input.push(ds);gaps.push(start-last);}
      last=start;
      if(i<frames.length-1)await wait(Math.max(0,1000/(scene==='video'?24:60)-(performance.now()-start)));
    }
    if(trace){
      const lines=readFileSync(trace,'utf8').trim().split('\n');
      const events=lines.slice(offset).map(JSON.parse);
      offset=lines.length;
      const sent=events.filter(r=>r.event==='frame-sent');
      assert.equal(sent.length,frames.length);
      log('audit.jsonl',{job,scene,node:process.version,patches:sent.map(r=>Number(r.patch)).join(''),
        bytes:sent.slice(9).reduce((a,r)=>a+r.bytes,0),backoff:events.filter(r=>r.event==='patch-backoff').map(r=>r.reason)});
    }else log('terminal.jsonl',{job,round:+round,scene,node:process.version,cpu:process.cpuUsage(usage),wall:performance.now()-epoch,
      times,input,gaps,cols:process.stdout.columns,rows:process.stdout.rows});
  }
  kitty.cleanup();
  process.stdin.setRawMode(false);process.stdin.pause();
}

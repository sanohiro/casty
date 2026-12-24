// Isolate the local no-patch cooldown. Keep a single Worker and preserve
// its base across successful patches. No renderer, congestion or cost gate.
import {readFileSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import assert from 'node:assert/strict';
const [lab,corpus,mix,mode,hz,round]=process.argv.slice(2);
const worker=new Worker(resolve(lab,'trial/lib/png-patch.js'));
let slot=new ArrayBuffer(2097152);
async function compare(seed,data){
  const bytes=Buffer.from(slot);
  const n=bytes.write(data,'base64');
  assert.equal(n,Buffer.byteLength(data,'base64'));
  worker.postMessage({seed,data:bytes.subarray(0,n),local:true,cols:160,rows:40,wireSize:data.length},[slot]);
  const [{patch,buffer}]=await once(worker,'message');
  slot=buffer;
  if(round==='check')assert.ok(Buffer.from(buffer,0,n).equals(Buffer.from(data,'base64')));
  return patch;
}
const sample=(folder,scene,n)=>Array.from({length:n},(_,i)=>({
  data:readFileSync(resolve(folder,scene,i+'.png'),'base64'),pos:'fixed'
}));
async function run(scene,frames,warm=false){
  let last,seed,delay=0,retry=0,armed=false,streak=0;
  let comparisons=0,patches=0,seeds=0,bytes=0,duplicates=0,moved=0,early=0,wins=0;
  const actions=[];
  const start=performance.now(),usage=process.cpuUsage();
  for(let i=0;i<frames.length;i++){
    const {pos,data}=frames[i],t=1000*i/Number(hz);
    if(last?.data===data && last.pos===pos){duplicates++;actions.push('=');continue;}
    const motion=last && last.pos!==pos;
    const eligible=last && !motion && data.length>=32768;
    let probe=false;
    if(motion)moved++;
    // Never use a sampled prefix to infer equality or crop bounds.
    // A failed probe spends this opportunity but retains the old deadline.
    if(mode!=='base' && armed && eligible && t<retry){
      const length=mode==='short'?1024:4096;
      streak=data.startsWith(last.data.slice(0,length))?streak+1:0;
      probe=streak>=(mode==='twice'?2:1);
    }
    last={pos,data};
    if(!eligible || (t<retry && !probe)){
      seed=data;
      bytes+=Buffer.byteLength(data,'base64');
      actions.push(motion?'m':'-');
      if(!eligible)streak=0;
      continue;
    }
    if(seed)seeds++;
    const result=await compare(seed,data);
    seed=undefined;comparisons++;
    if(probe)early++;
    armed=false;streak=0;
    if(result){
      if(probe)wins++;
      delay=retry=0;patches++;
      for(const p of result)bytes+=p.data.length;
      actions.push(probe?'P':'p');
    }else{
      bytes+=Buffer.byteLength(data,'base64');
      if(!probe){
        delay=Math.min(2000,delay*2||500);
        retry=t+delay;armed=true;
      }
      actions.push(probe?'F':'f');
    }
  }
  const cpu=process.cpuUsage(usage);
  if(!warm)console.log(JSON.stringify({scene,mode,hz:+hz,round,node:process.version,n:frames.length,
    comparisons,seeds,patches,bytes,duplicates,moved,early,wins,actions:actions.join(''),cpu,wall:performance.now()-start}));
}
await run('warm',sample(corpus,'ad',16),true);
for(const scene of ['video','feed','photos','game']){
  const path=resolve(lab,'dynamic',scene+'.json');
  if(existsSync(path))await run(scene,JSON.parse(readFileSync(path)));
}
for(const scene of ['mixFeed','mixMap','mixWalk','mixFlash','mixRead'])await run(scene,sample(mix,scene,24));
for(const scene of ['film','ads','platform','sprite','animation','hud','gallery'])await run(scene,sample(corpus,scene,24));
worker.postMessage({close:true});
await once(worker,'exit');

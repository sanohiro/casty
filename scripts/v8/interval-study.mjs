// Isolate requested profiler interval, wall-clock timers and timestamp weights.
import {Worker,isMainThread,parentPort,workerData,MessageChannel} from 'node:worker_threads';
import {once} from 'node:events';
import {Session} from 'node:inspector/promises';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';

if(!isMainThread){
  const {port,file,interval}=workerData;
  const session=new Session();
  if(interval){
    session.connect();
    await session.post('Profiler.enable');
    await session.post('Profiler.setSamplingInterval',{interval});
  }
  globalThis.cost={};
  await import(file);
  port.on('message',async cmd=>{
    if(cmd==='start'){
      globalThis.cost={};
      if(interval)await session.post('Profiler.start');
      port.postMessage('ok');
    }else{
      const profile=interval?(await session.post('Profiler.stop')).profile:null;
      port.postMessage({profile,cost:globalThis.cost});
    }
  });
  port.postMessage('ready');
}else{
  const [dir,scene,file]=process.argv.slice(2);
  const length=Number(process.env.SCOPE_FRAMES||24);
  const frames=Array.from({length},(_,i)=>readFileSync(resolve(dir,scene,i+'.png')));
  const seed=frames[0].toString('base64');
  const intervals=process.env.CROP_SCOPES?[0]:[0,100,250,500,1000];
  for(let r=0;r<5;r++)for(let j=0;j<intervals.length;j++){
    const interval=intervals[(r+j)%intervals.length];
    const {port1,port2}=new MessageChannel();
    const w=new Worker(new URL(import.meta.url),{workerData:{port:port2,file,interval},transferList:[port2]});
    const ask=async(cmd)=>{
      const reply=once(port1,'message');
      if(cmd)port1.postMessage(cmd);
      return (await reply)[0];
    };
    try{
      assert.equal(await ask(),'ready');
      let start,us,patches=0;
      for(let round=-1;round<Math.ceil(69/(length-1));round++){
        if(!round){await ask('start');start=performance.now();}
        w.postMessage({seed});
        for(const data of frames.slice(1)){
          const reply=once(w,'message');
          w.postMessage({data,wireSize:Math.ceil(data.length/3)*4,local:true,cols:128,rows:40});
          const [out]=await reply;
          assert.notEqual(out.patch,null);
          if(round>=0 && out.patch)patches++;
        }
      }
      us=(performance.now()-start)*1000;
      const {cost,profile}=await ask('stop');
      const stats={};
      let reversed=0,minDelta=null;
      if(profile){
        const names=new Map(),parent=new Map();
        for(const n of profile.nodes){
          names.set(n.id,n.callFrame.functionName);
          for(const id of n.children||[])parent.set(id,n.id);
        }
        const span=profile.endTime-profile.startTime;
        // Preserve the association between each stack and its timestamp.
        // Some captures contain out-of-order events, including negative deltas.
        const dt=profile.timeDeltas;
        assert.equal(profile.samples.length,dt.length);
        minDelta=Math.min(...dt);
        reversed=dt.filter(x=>x<0).length;
        let t=0;
        const points=profile.samples.map((id,i)=>({id,t:t+=dt[i]}));
        if(reversed)points.sort((a,b)=>a.t-b.t);
        assert.ok(points[0].t>=0 && points.at(-1).t<=span);
        const gaps=points.map((p,i)=>p.t-(i?points[i-1].t:0));
        gaps.push(span-points.at(-1).t);
        for(const [i,{id}] of points.entries()){
          const stack=[];
          for(let k=id;k;k=parent.get(k))stack.push(names.get(k));
          const labels=['all'];
          for(const fn of ['compare','grouped','inflateSync'])if(stack.includes(fn))labels.push(fn);
          for(const label of labels){
            const entry=stats[label]??={count:0,short:0,center:0,capped:0};
            entry.count++;
            if(gaps[i]<25)entry.short++;
            entry.center+=(gaps[i]+gaps[i+1])/2;
            entry.capped+=(Math.min(gaps[i],1000)+Math.min(gaps[i+1],1000))/2;
          }
        }
      }
      console.log(JSON.stringify({node:process.version,scene,...(process.env.CROP_SCOPES?{length,mode:process.env.STUDY_WORKER}:{}),run:r+1,interval,patches,us,cost,stats,reversed,minDelta}));
    }finally{port1.close();await w.terminate();}
  }
}

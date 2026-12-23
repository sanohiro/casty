// Alternate active and retired Workers. An outstanding comparison must
// complete before close. The new Worker starts with unrelated image state.
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {readFileSync} from 'node:fs';
import {resolve,basename} from 'node:path';
import assert from 'node:assert/strict';

const [dir,root]=process.argv.slice(2);
const read=(name,index)=>readFileSync(resolve(dir,name,index+'.png'));
const seed=read('allRows',0).toString('base64');
const wide=read('allRows',1),small=read('topOnly',1);
const rss=()=>Math.round(process.memoryUsage.rss()/1024);
const start=rss(),cycles=[];
let retired=Promise.resolve();
for(let i=0;i<10;i++){
  const worker=new Worker(resolve(root,'lib/png-patch.js'));
  function compare(data,cols){
    const result=once(worker,'message');
    worker.postMessage({seed,data,cols,rows:40,local:true,wireSize:4*Math.ceil(data.length/3)});
    return result;
  }
  for(const cols of [128,127,128]){
    const [result]=await compare(wide,cols);
    assert.equal(result.patch ?? null,null);
    worker.postMessage({discard:true});
  }
  await retired;
  assert.ok((await compare(small,128))[0].patch?.length);
  await sleep(260);
  cycles.push(rss());
  const exit=once(worker,'exit');
  retired=Promise.all([compare(wide,128),exit]).then(([[result],[status]])=>{
    assert.equal(status,0);
    assert.equal(result.patch ?? null,null);
  });
  worker.postMessage({close:true});
}
await retired;
await sleep(300);
console.log(JSON.stringify({method:basename(root),start,cycles,after:rss(),peakKiB:process.resourceUsage().maxRSS}));

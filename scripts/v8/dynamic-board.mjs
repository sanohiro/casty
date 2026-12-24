// Watch an anonymous public chess broadcast. Never play, type or send moves.
// Only persist counts and rectangles. Broadcast frames stay in memory here.
import {once} from 'node:events';
import {resolve} from 'node:path';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import {Worker} from 'node:worker_threads';
import {launchChrome} from '../../lib/chrome.js';
import {setupPage} from '../../lib/browser.js';
const root=process.argv[2];
const dir=mkdtempSync(resolve(root,'board-'));
const browser=await launchChrome({userDataDir:dir,args:['--mute-audio'],headlessShellPath:process.env.CASTY_TEST_HEADLESS_SHELL});
let client;
try{
  ({client}=await setupPage(browser,{width:1280,height:720,zoom:1,nativeScale:1}));
  const send=(method,params)=>client.send(method,params);
  const nav=await send('Page.navigate',{url:'https://lichess.org/tv'});
  if(nav.errorText)throw Error(nav.errorText);
  await wait(4000);
  const board=async()=> (await send('Runtime.evaluate',{expression:`Array.from(document.querySelectorAll('cg-board piece'),p=>p.className+p.style.transform).sort().join('|')`,returnByValue:true})).result.value;
  let prior=await board(),changes=0,frames=0,same=0,last,seed;
  if(!prior)throw Error('No board');
  const pairs=[],window=[];
  client.on('Page.screencastFrame',({sessionId,data})=>{
    send('Page.screencastFrameAck',{sessionId}).catch(()=>{});
    if(process.env.BOARD_REPLAY && frames<240)window.push({phase:'game',pos:'fixed',data});
    frames++;
    if(last===data){same++;return;}
    last=data;
    if(pairs.length<150)pairs.push(data);
  });
  await send('Page.startScreencast',{format:'png',maxWidth:4096,maxHeight:4096});
  for(let i=0;i<40;i++){
    await wait(500);
    const current=await board();
    if(current && current!==prior){changes++;prior=current;}
  }
  await send('Page.stopScreencast');
  if(window.length)writeFileSync(resolve(root,'visit/board.json'),JSON.stringify(window),{mode:0o600});
  const worker=new Worker(resolve(root,'trial/lib/png-patch.js'));
  let patches=0,bytes=0,full=0;
  try{
    for(const data of pairs){
      if(!seed){seed=data;continue;}
      const response=once(worker,'message');
      worker.postMessage({seed:seed===true?undefined:seed,data,cols:160,rows:40,local:true});
      const [patch]=await response;
      seed=true;
      const n=Buffer.byteLength(data,'base64');
      full+=n;
      if(patch){patches++;for(const p of patch)bytes+=p.data.length;}
      else bytes+=n;
    }
  }finally{worker.postMessage({close:true});await once(worker,'exit');}
  console.log(JSON.stringify({changes,frames,same,compared:pairs.length-1,patches,bytes,full}));
}finally{
  const exit=browser.proc.exitCode===null?once(browser.proc,'exit'):null;
  await client?.send('Browser.close').catch(()=>{});client?.close();browser.proc.kill();await exit;
  rmSync(dir,{recursive:true,force:true});
}

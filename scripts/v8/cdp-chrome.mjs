// Count opportunities before casty's own frame deduplication. Each
// scenario uses a fresh page, the same local image and 60 animation ticks.
import {once} from 'node:events';
import {readFileSync,mkdtempSync} from 'node:fs';
import {resolve} from 'node:path';
import {launchChrome} from '../../lib/chrome.js';

import {setTimeout as delay} from 'node:timers/promises';
const [lab,mode='base',round='0']=process.argv.slice(2);
const {setupPage}=await import(mode==='base'?'../../lib/browser.js':resolve(lab,mode,'lib/browser.js'));
const src=readFileSync(resolve(lab,'normal/film/0.png'),'base64');
for(const scene of (round==='0'?['idle','same','burst','switch','moving']:['same','burst','moving'])){
  const browser=await launchChrome({userDataDir:mkdtempSync(resolve(lab,'profile-')),
    headlessShellPath:process.env.CASTY_TEST_HEADLESS_SHELL});
  let client;
  try{
    ({client}=await setupPage(browser,{width:1280,height:720,zoom:1,nativeScale:1}));
    const run=async expression=>{
      const result=await client.send('Runtime.evaluate',{expression,awaitPromise:true});
      if(result.exceptionDetails) throw Error(result.exceptionDetails.text);
    };
    await run(`document.body.style.margin='0';
      const canvas=document.createElement('canvas'); canvas.width=1280; canvas.height=720;
      document.body.append(canvas); const ctx=canvas.getContext('2d');
      const image=new Image(); image.src='data:image/png;base64,${src}';
      image.decode().then(()=>ctx.drawImage(image,0,0))`);
    let copies=0,reuses=0,lastBuffer;
    let capture=false,prior,runLength=0,frames=0,eligible=0,same=0,hits=0;
    client.on('Page.screencastFrame',({sessionId,data})=>{
      client.send('Page.screencastFrameAck',{sessionId}).catch(()=>{});
      if(!capture) return;
      frames++;
      if(process.env.CDP_COUNT){
        const bytes=client._streak?.bytes;
        if(bytes && bytes!==lastBuffer) copies++;
        if(bytes && bytes===lastBuffer) reuses++;
        lastBuffer=bytes;
      }
      if(data.length<262144 || data.length>2097152){prior=null;runLength=0;return;}
      eligible++;
      if(prior===data){same++;if(runLength>=2)hits++;runLength++;}
      else runLength=1;
      prior=data;
    });
    await client.send('Page.startScreencast',{format:'png',maxWidth:4096,maxHeight:4096});
    await delay(250);
    const start=performance.now(),usage=process.cpuUsage();
    capture=true;
    await run(`new Promise(resolve=>{
      let i=0;const mode='${scene}';
      function tick(){
        if(mode!=='idle'){
          ctx.drawImage(image,0,0);
          const x=mode==='same'?0:mode==='burst'?Math.floor(i/5):mode==='switch'&&i<30?0:i;
          ctx.fillStyle='#ea4';ctx.fillRect(x*10,100,24,24);
        }
        if(++i<60)requestAnimationFrame(tick);else resolve(true);
      }
      requestAnimationFrame(tick);
    })`);
    await delay(150);
    capture=false;
    const cpu=process.cpuUsage(usage),elapsed=performance.now()-start;
    await client.send('Page.stopScreencast');
    console.log(JSON.stringify({mode,round:+round,scene,frames,eligible,same,hits,cpu,elapsed,...(process.env.CDP_COUNT?{copies,reuses}:{})}));
  }finally{
    const exit=browser.proc.exitCode===null?once(browser.proc,'exit'):null;
    await client?.send('Browser.close').catch(()=>{});
    client?.close();browser.proc.kill();await exit;
  }
}

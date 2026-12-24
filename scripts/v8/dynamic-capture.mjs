// Public pages only, no accounts. Keep frames and profile in a private lab.
import {once} from 'node:events';
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {launchChrome} from '../../lib/chrome.js';
import {setupPage} from '../../lib/browser.js';
const [lab,video]=process.argv.slice(2);
const dir=resolve(lab,'dynamic');
mkdirSync(dir,{mode:0o700});
for(const [scene,url] of Object.entries({video:null,game:'https://play2048.co/',feed:'https://bsky.app/',photos:'https://commons.wikimedia.org/wiki/Main_Page'})){
  if(process.env.VIDEO_ONLY && scene!=='video')continue;
  const profile=mkdtempSync(resolve(lab,'profile-'));
  const browser=await launchChrome({userDataDir:profile,args:['--mute-audio'],headlessShellPath:process.env.CASTY_TEST_HEADLESS_SHELL});
  let client;
  try{
    ({client}=await setupPage(browser,{width:1280,height:720,zoom:1,nativeScale:1}));
    const send=(method,params)=>client.send(method,params);
    const evaluate=async expression=>{
      const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
      if(r.exceptionDetails)throw Error('evaluation failed');
      return r.result.value;
    };
    if(url){
      const nav=await send('Page.navigate',{url});
      if(nav.errorText)throw Error(nav.errorText);
      await wait(4000);
    }else{
      const src=readFileSync(video,'base64');
      await evaluate(`document.body.style.margin=0;const v=document.createElement('video');
        v.src="data:video/webm;base64,${src}";v.muted=true;v.loop=true;v.width=1280;v.height=720;
        document.body.append(v);v.play()`);
    }
    const stats=await evaluate(`({chars:document.body.innerText.length,tiles:document.querySelectorAll('[class*=tile]').length,
      posts:document.querySelectorAll('a[href*="/post/"]').length,images:[...document.images].filter(i=>i.naturalWidth>32).length,
      blocked:/error|denied|just a moment|not found/i.test(document.title),height:document.documentElement.scrollHeight})`);
    if(stats.blocked)throw Error('unexpected page');
    const frames=[];
    let phase='start';
    client.on('Page.screencastFrame',({sessionId,data,metadata:m})=>{
      send('Page.screencastFrameAck',{sessionId}).catch(()=>{});
      const pos=[m.scrollOffsetX,m.scrollOffsetY,m.offsetTop,m.pageScaleFactor,m.deviceWidth,m.deviceHeight].join();
      if(frames.length<120)frames.push({phase,pos,data});
    });
    await send('Page.startScreencast',{format:'png',maxWidth:4096,maxHeight:4096});
    await wait(300);
    for(let i=0;i<16;i++){
      phase=i<8?'active':'resume';
      if(scene==='game'){
        const key=['ArrowLeft','ArrowUp','ArrowRight','ArrowDown'][i%4];
        for(const type of ['rawKeyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode:37+i%4});
      }else if(url)await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:555,y:451,deltaX:0,deltaY:i<12?130:-130});
      if(!url && i===8)await evaluate("v.style='width:480px;height:270px;margin:330px 0 0 500px'");
      await wait(150);
    }
    phase='rest';await wait(500);
    await send('Page.stopScreencast');
    const end=await evaluate(`({tiles:document.querySelectorAll('[class*=tile]').length,
      posts:document.querySelectorAll('a[href*="/post/"]').length,played:document.querySelector('video')?.currentTime})`);
    console.log(JSON.stringify({scene,stats,end,frames:frames.length,version:(await send('Browser.getVersion')).product}));
    if(frames.length)writeFileSync(resolve(dir,scene+'.json'),JSON.stringify(frames),{mode:0o600});
  }catch(e){console.error(scene,e.message);}
  finally{
    const exit=browser.proc.exitCode===null?once(browser.proc,'exit'):null;
    await client?.send('Browser.close').catch(()=>{});client?.close();browser.proc.kill();await exit;
    rmSync(profile,{recursive:true,force:true});
  }
}

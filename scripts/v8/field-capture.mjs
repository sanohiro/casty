// Fresh, unsigned profiles only. Keep raw page data in a private temporary
// directory for paired replay. Never include frames or profiles in reports.
import {once} from 'node:events';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {launchChrome} from '../../lib/chrome.js';
import {setupPage} from '../../lib/browser.js';

const dir=process.argv[2];
mkdirSync(dir,{mode:0o700});
const pages={
  wiki:'https://en.wikipedia.org/wiki/JavaScript',
  docs:'https://nodejs.org/api/buffer.html',
  repo:'https://github.com/nodejs/node',
  news:'https://news.ycombinator.com/',
  motion:'https://threejs.org/examples/webgl_animation_keyframes.html',
  anime:'https://animejs.com/',
  css:'https://animate.style/',
};
for(const [site,url] of Object.entries(pages)){
  if(process.env.FIELD_SITES && !process.env.FIELD_SITES.split(',').includes(site))continue;
  const profile=mkdtempSync(join(dir,'profile-'));
  const browser=await launchChrome({userDataDir:profile,headlessShellPath:process.env.CASTY_TEST_HEADLESS_SHELL});
  let client;
  try{
    ({client}=await setupPage(browser,{width:1280,height:720,zoom:1,nativeScale:1}));
    const send=(method,params)=>client.send(method,params);
    const nav=await send('Page.navigate',{url});
    if(nav.errorText)throw Error(nav.errorText);
    await wait(3000);
    const {result}=await send('Runtime.evaluate',{returnByValue:true,expression:`({
      ok:location.hostname===new URL("${url}").hostname && !/denied|error|blocked|just a moment|not found/i.test(document.title),
      height:document.documentElement.scrollHeight,chars:document.body.innerText.length,
      links:[...document.links].map(a=>a.getBoundingClientRect()).filter(r=>r.width&&r.height&&r.left>=0&&r.right<=1280&&r.top>0&&r.bottom<720)
      .slice(0,16).map(r=>[r.left+r.width/2,r.top+r.height/2])})`});
    const {ok,height,chars,links}=result.value;
    if(!ok || (chars<150 && site!=='motion'))throw Error('unexpected page');
    // Diagnostic intervention only. Hiding scrollbars can affect layout.
    const geometry=async()=> (await send('Runtime.evaluate',{returnByValue:true,
      expression:'[innerWidth,document.documentElement.clientWidth,document.documentElement.scrollHeight]'})).result.value;
    const probe=process.env.FIELD_PROBE!=='0';
    const before=probe?await geometry():undefined;
    const hidden=process.env.FIELD_HIDE==='1';
    if(hidden)await send('Emulation.setScrollbarsHidden',{hidden:true});
    if(probe)await wait(100);
    const after=probe?await geometry():undefined;
    let phase='idle';
    const frames=[];
    client.on('Page.screencastFrame',({sessionId,data,metadata:m})=>{
      send('Page.screencastFrameAck',{sessionId}).catch(()=>{});
      const pos=[m.scrollOffsetX,m.scrollOffsetY,m.offsetTop,m.pageScaleFactor,m.deviceWidth,m.deviceHeight].join();
      if(frames.length<180)frames.push({phase,pos,data,time:performance.now()});
    });
    await send('Page.startScreencast',{format:'png',maxWidth:4096,maxHeight:4096});
    await wait(1100);
    phase='hover';
    for(const [x,y] of links){
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});await wait(95);
    }
    phase='wheel';
    for(let i=0;i<16;i++){
      await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:960,y:460,deltaX:0,deltaY:i<12?100:-100});
      await wait(65);
    }
    phase='rest';await wait(650);
    await send('Page.stopScreencast');
    writeFileSync(join(dir,site+'.json'),JSON.stringify(frames),{mode:0o600});
    console.log(JSON.stringify({site,hidden,before,after,height,chars,links:links.length,count:frames.length,version:(await send('Browser.getVersion')).product}));
  }catch(e){console.error(site,e.message);}
  finally{
    const exit=browser.proc.exitCode===null?once(browser.proc,'exit'):null;
    await client?.send('Browser.close').catch(()=>{});client?.close();browser.proc.kill();await exit;
    rmSync(profile,{recursive:true,force:true});
  }
}

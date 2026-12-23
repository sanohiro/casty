// Exercise the standalone lab page using the same temporary Chrome setup as the fixtures.
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { launchChrome } from '../../lib/chrome.js';
import { setupPage } from '../../lib/browser.js';

const userDataDir = mkdtempSync(join(tmpdir(),'casty-explorer-'));
const browser = await launchChrome({userDataDir, headlessShellPath:process.env.CASTY_TEST_HEADLESS_SHELL});
let client;
try {
  ({client} = await setupPage(browser,{width:1024,height:800}));
  const loaded=once(client,'Page.loadEventFired');
  await client.send('Page.navigate',{url:new URL('../../docs/v8/arm64.html#ja/0/dense/aligned/24/26/rev',import.meta.url).href});
  await loaded;
  for(const width of [1024,360]){
    await client.setViewport({width,height:800,zoom:1});
    if(process.argv[2]){
      const frame=await client.send('Page.captureScreenshot',{format:'png'});
      writeFileSync(process.argv[2]+width+'.png',frame.data,'base64');
    }
    const {result,exceptionDetails}=await client.send('Runtime.evaluate',{returnByValue:true,expression:`(()=>{
      if([...document.querySelectorAll('.hit')].map(el=>el.textContent).join()!=='4,0')throw Error('rev');
      let count=0;
      for(let lang=0;lang<2;lang++){
        for(let k=0;k<groups.length;k++){
          document.querySelectorAll('nav button')[k].click();
          if(k>=3){
            const hits=[...document.querySelectorAll('.hit')].map(el=>el.textContent).join();
            if(k===9?hits!==(nodes[0]==='24'?'4,4':'10,4'):k===8?hits!=='1,5':k===7?!(+hits.split(',')[1]>0):hits!==(k===3?'4,0':k===5?'1,0':'0,1'))throw Error('Unexpected branch or load count '+hits);
            const unit=k===3?' ms':' µs';
            if(k!==6&&k!==8&&!document.querySelector('.metrics').textContent.includes(unit))throw Error('unit');
          }
          for(const method of groups[k][0].split(' ')){
            const sel=$('article select:last-child');
            sel.value=method;
            sel.dispatchEvent(new Event('change'));
            $('#versions').click();
            if(!location.hash.includes('/24/26/'))throw Error('Node versions');
            if(document.documentElement.scrollWidth>innerWidth)throw Error('overflow');
            for(const key of ops){
              $('#focus').value=key;
              $('#focus').dispatchEvent(new Event('change'));
              $('#only').click();
              for(const panel of document.querySelectorAll('article')){
                const n=Number(panel.querySelector('.hit').textContent);
                if(n!==panel.querySelectorAll('code').length || n!==panel.querySelectorAll('.match').length)throw Error('count');
                if(panel.textContent.includes('undefined'))throw Error('data');
                count++;
              }
              $('#only').click();
            }
          }
        }
        $('#lang').click();
      }
      $('nav button').click();
      return count;
    })()`},60000);
    if(exceptionDetails)throw Error(exceptionDetails.exception?.description||exceptionDetails.text);
    assert.equal(result.value,2752);
    console.log(width,result.value);
  }
  const next=once(client,'Page.loadEventFired');
  await client.send('Page.navigate',{url:new URL('../../docs/v8/sampling.html#ja/26/bottomvideo/500',import.meta.url).href});
  await next;
  for(const width of [1024,360]){
    await client.setViewport({width,height:800,zoom:1});
    if(process.argv[2]){
      const frame=await client.send('Page.captureScreenshot',{format:'png'});
      writeFileSync(process.argv[2]+'sampling'+width+'.png',frame.data,'base64');
    }
    const {result,exceptionDetails}=await client.send('Runtime.evaluate',{returnByValue:true,expression:`(()=>{
      const select=(key,val)=>{const field=$(key);field.value=val;field.dispatchEvent(new Event('change'));};
      let count=0;
      $('details').open=true;
      for(let i=0;i<2;i++){
        for(const v of [24,26])for(const name of ['bottomvideo','feed'])for(const n of intervals){
          select('#node',v);select('#scene',name);select('#rate',n);
          const text=document.body.textContent;
          if(text.includes('NaN')||text.includes('undefined')||document.documentElement.scrollWidth>innerWidth)throw Error('layout');
          if(document.querySelectorAll('.bar').length!==(name==='feed'?2:3)*(n?4:1))throw Error('bars');
          if(document.querySelectorAll('tr').length!==6)throw Error('runs');
          if(v===26&&n===500&&name==='bottomvideo'&&!text.includes('25.00%'))throw Error('wrong percentage');
          count++;
        }
        $('#lang').click();
      }
      select('#scene','bottomvideo');select('#rate',500);
      return count;
    })()`});
    if(exceptionDetails)throw Error(exceptionDetails.exception?.description||exceptionDetails.text);
    assert.equal(result.value,40);
    console.log('sampling',width,result.value);
  }
  const areaLoaded=once(client,'Page.loadEventFired');
  await client.send('Page.navigate',{url:new URL('../../docs/v8/area.html#ja/24/feed/area/1',import.meta.url).href});
  await areaLoaded;
  for(const width of [1024,360]){
    await client.setViewport({width,height:800,zoom:1});
    if(process.argv[2]){
      const frame=await client.send('Page.captureScreenshot',{format:'png'});
      writeFileSync(process.argv[2]+'area'+width+'.png',frame.data,'base64');
    }
    const {result,exceptionDetails}=await client.send('Runtime.evaluate',{returnByValue:true,awaitPromise:true,expression:`(async()=>{
      let count=0;
      const select=(id,x)=>{const el=$(id);el.value=x;el.dispatchEvent(new Event('change'))};
      for(let i=0;i<2;i++){
        for(const node of [24,26])for(const group of ['area','carry']){
          select('#node',node);
          select('#study',group);
          for(const name of Object.keys(scenes)){
            select('#scene',name);
            for(let n=1;n<=4;n++){
              select('#run',n);
              const row=data[group+node][name];
              const bytes=Object.values(row.methods).map(r=>(r[n][2]/2765520).toFixed(2));
              const shown=[...document.querySelectorAll('strong')].map(el=>el.textContent);
              if(bytes.join()!==shown.join()||shown.length!==4)throw Error('wrong screen count');
              if(document.querySelectorAll('li').length!==4||document.querySelectorAll('.track').length!==8)throw Error('bars');
              if(/NaN|undefined/.test(document.body.innerText)||document.documentElement.scrollWidth>innerWidth)throw Error('area layout');
              if($('#permalink').hash!=='#'+[i?'en':'ja',node,name,group,n].join('/'))throw Error('area link '+[count,node,name,group,n,location.hash].join('|'));
              count++;
            }
          }
        }
        $('#lang').click();
      }
      await new Promise(resolve=>setTimeout(resolve,160));
      if(location.hash!==$('#permalink').hash)throw Error('area address');
      select('#node',24);select('#scene','feed');select('#study','area');select('#run',1);
      await new Promise(resolve=>setTimeout(resolve,160));
      if(location.hash!=='#ja/24/feed/area/1')throw Error('restore area address');
      return count;
    })()`},30000);
    if(exceptionDetails)throw Error(exceptionDetails.exception?.description||exceptionDetails.text);
    assert.equal(result.value,256);
    console.log('area',width,result.value);
  }
} finally {
  const exit = browser.proc.exitCode === null ? once(browser.proc,'exit') : null;
  await client?.send('Browser.close').catch(()=>{});
  client?.close();
  browser.proc.kill();
  await exit;
  rmSync(userDataDir,{recursive:true,force:true});
}

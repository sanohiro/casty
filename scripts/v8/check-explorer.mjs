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
  const loaded = new Promise(resolve=>client.on('Page.loadEventFired',resolve));
  await client.send('Page.navigate',{url:new URL('../../docs/v8/explorer.html#ja/timeline-frames/ads/base/indexed/3/30',import.meta.url).href});
  await loaded;
  const deepLink=await client.send('Runtime.evaluate',{expression:"el('trace').textContent"});
  assert.ok(deepLink.result.value.includes('115.32 ms'));
  for (const width of [1024,360]) {
    await client.setViewport({width,height:800,zoom:1});
    if (process.argv[2] && width===1024) {
      const {data} = await client.send('Page.captureScreenshot',{format:'png'});
      writeFileSync(process.argv[2],data,'base64');
      if(process.argv[3]){
        await client.send('Runtime.evaluate',{expression:"el('seek').open=true;el('seek').scrollIntoView()"});
        const frame=await client.send('Page.captureScreenshot',{format:'png'});
        writeFileSync(process.argv[3],frame.data,'base64');
        if(process.argv[8]){
          await client.send('Runtime.evaluate',{expression:"el('judge').open=true;el('judge').scrollIntoView()"});
          const frame=await client.send('Page.captureScreenshot',{format:'png'});
          writeFileSync(process.argv[8],frame.data,'base64');
        }
        if(process.argv[7]){
          await client.send('Runtime.evaluate',{expression:"el('signal').open=true;el('signal').scrollIntoView()"});
          const frame=await client.send('Page.captureScreenshot',{format:'png'});
          writeFileSync(process.argv[7],frame.data,'base64');
        }
        if(process.argv[6]){
          await client.send('Runtime.evaluate',{expression:"selectRun(['only-frames','pause','base','bothLoop','1','17']);el('trace').scrollIntoView()"});
          const graph=await client.send('Page.captureScreenshot',{format:'png'});
          writeFileSync(process.argv[6],graph.data,'base64');
        }
        if(process.argv[4]){
          await client.send('Runtime.evaluate',{expression:"el('motion').open=true;el('motion').scrollIntoView()"});
          const plot=await client.send('Page.captureScreenshot',{format:'png'});
          writeFileSync(process.argv[4],plot.data,'base64');
          if(process.argv[5]){
            await client.send('Runtime.evaluate',{expression:"el('reads').open=true;el('reads').scrollIntoView()"});
            const chart=await client.send('Page.captureScreenshot',{format:'png'});
            writeFileSync(process.argv[5],chart.data,'base64');
          }
        }
        await client.send('Runtime.evaluate',{expression:"el('seek').open=false;scrollTo(0,0)"});
      }
    }
    const {result,exceptionDetails} = await client.send('Runtime.evaluate',{returnByValue:true,expression:`(()=>{
      let count=0;
      for (let lang=0;lang<2;lang++) {
        el('locale').click();
        el('sums').open=true;
        for(const v of ['24','26'])for(const mode of ['scalar','grouped']){
          el('node').value=v;el('sumLoop').value=mode;plot();
          if(el('plot').querySelectorAll('td').length!==24 ||
            /NaN|undefined|Infinity/.test(el('plot').textContent) ||
            document.documentElement.scrollWidth>innerWidth)throw Error('sum plot');
        }
        el('sums').open=false;
        for (const [i,button] of [...el('picks').children].entries()){
          button.click();
          if(i<3 && el('dataset').value!==['count-holdout','seed-retina','slots-paced'][i])throw Error('shortcut');
        }
        el('sums').open=el('overview').open=false;
        if(!el('judge').open)throw Error('judge shortcut');
        for(const group of ['all','original','added',...Object.keys(pairs)]){
          el('pairSet').value=group;
          for(const rule of Array.from(el('rule').options,o=>o.value)){
            el('rule').value=rule;
            const result=judge();
            if(group==='all' && rule==='number' && result.join()!=='357,13,435,810')throw Error('pair counts');
            if(group==='all' && rule==='offset1' && result.join()!=='371,2,435,810')throw Error('offset rule');
            if(group==='added' && rule==='history' && result.join()!=='80,1,94,184')throw Error('pair history');
            if(!result[3] || document.documentElement.scrollWidth>innerWidth)throw Error('pairs layout');
          }
        }
        el('judge').open=false;
        if(!el('signal').open)throw Error('signal shortcut');
        for(const scene of Object.keys(signals)){
          el('signalScene').value=scene;
          for(const key of Object.keys(signals[scene])){
            const [radius,bits]=key.split('-');
            el('signalRadius').value=radius;el('signalBits').value=bits;
            showSignals();
            const bars=el('signals').querySelectorAll('button');
            if(bars.length!==23 || document.documentElement.scrollWidth>innerWidth)throw Error('signals layout');
            bars[20].click();
            const mask=+signals[scene][key].hits[20];
            if(+el('signalRange').value!==22 || bars[20].querySelectorAll('.hit').length!==mask.toString(2).split('1').length-1)
              throw Error('match count');
          }
        }
        el('signal').open=false;
        if(!el('reads').open)throw Error('index shortcut');
        for(const [group,cases] of Object.entries(indexTimes)){
          el('readGroup').value=group;readLanguage();
          for(const [key,series] of Object.entries(cases)){
            el('readCase').value=key;showReads();
            if(el('readBars').querySelectorAll('span').length!==2*Object.keys(series['24']).length ||
              /NaN|undefined|Infinity/.test(el('reads').textContent) ||
              document.documentElement.scrollWidth>innerWidth)throw Error('index chart '+key);
          }
        }
        el('reads').open=false;
        if(!el('motion').open)throw Error('motion shortcut');
        for(const scene of Object.keys(motionPaths)){
          el('motionScene').value=scene;
          for(const mode of ['fastOverrun','growIndex','growNow']){
            el('motionMode').value=mode;showMotion();
            const buttons=el('motionBands').children;
            if(buttons.length!==23 || document.documentElement.scrollWidth>innerWidth)throw Error('motion layout');
            buttons[22].click();
            if(el('motionStep').value!=='24'|| /NaN|undefined/.test(el('motion').textContent))
              throw Error('motion controls');
            if(scene==='sweepDown' && mode==='growNow' && !el('motionTotal').textContent.includes('10.80'))
              throw Error('motion total');
          }
        }
        el('motion').open=false;
        if(!el('seek').open || Object.keys(windows).length<8)throw Error('seek data');
        for(const key of Object.keys(windows)){
          el('case').value=key;
          for(const stride of ['32768','256','1']){
            el('stride').value=stride;showWindow();
            if(document.documentElement.scrollWidth>innerWidth || /NaN|undefined/.test(el('seek').textContent))
              throw Error('seek layout '+key);
            if(key==='retina/ad' && !el('saved').textContent.includes(stride==='1'?'8.75 / 8.75':'6.74 / 8.75'))
              throw Error('index window '+el('saved').textContent);
          }
        }
        el('seek').open=false;
        for (const key of Object.keys(samples)) {
          el('dataset').value=key;
          el('dataset').onchange();
          el('overview').open=true;
          render();
          const total=/^(blend|count|visible|precise|precision26|general|startwin)-(frames|holdout)$/.test(key)?21:Object.keys(samples[key]).length;
          if(el('matrix').querySelectorAll('tbody tr').length!==total ||
             /NaN|undefined|Infinity/.test(el('matrix').textContent) ||
             document.documentElement.scrollWidth>innerWidth) throw Error('overview '+key);
          el('matrix').querySelector('button').click();
          el('overview').open=false;
          el('dataset').value=key;
          el('dataset').onchange();
          for (const scene of Object.keys(samples[key])) {
            el('scene').value=scene;
            el('scene').onchange();
            if(Object.values(samples[key][scene])[0][0].slices){
              if(el('trace').hidden)throw Error('trace absent');
              el('worst').click();
              if(!el('strips').textContent.includes('ms'))throw Error('peak absent');
              const n=Object.values(samples[key][scene])[0][0].slices.length;
              if([18,24,96].includes(n)){
                const bars=el('historyBars').children;
                if(bars.length!==n || el('phaseStats').children.length!==(scene==='longCycle'?6:scene==='longPause'?2:n===96?4:scene==='phaseResume'?3:2)) throw Error('half plot');
                bars[3].click();
                if(+el('step').value!==4 || bars[3].getAttribute('aria-pressed')!=='true')throw Error('frame pick');
              }
              if (+el('step').max!==n) throw Error('frame count '+key);
              for(const i of [1,2,n-1,n]){
                el('step').value=i;
                el('step').oninput();
                if(/NaN|undefined|Infinity/.test(el('trace').textContent))throw Error('trace '+scene);
              }
            }
            if (document.documentElement.scrollWidth>innerWidth) throw Error('overflow '+key+' '+scene);
            for (const mode of Object.keys(samples[key][scene])) {
              el('b').value=mode;
              for (const opt of el('run').options) {
                el('run').value=opt.value;
                render();
                if (/NaN|undefined|Infinity/.test(el('chart').textContent) ||
                    el('chart').children.length<8) throw Error(key+' '+scene);
                count++;
              }
            }
          }
        }
      }
      return count;
    })()`},60000);
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
    assert.ok(result.value>0);
    console.log(width,result.value);
  }
} finally {
  const exit = browser.proc.exitCode === null ? once(browser.proc,'exit') : null;
  await client?.send('Browser.close').catch(()=>{});
  client?.close();
  browser.proc.kill();
  await exit;
  rmSync(userDataDir,{recursive:true,force:true});
}

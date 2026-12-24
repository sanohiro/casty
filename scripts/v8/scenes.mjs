// Capture deterministic inputs for the frame sender. No live accounts or network.
import {freshNames,freshScene,harborNames,edgeNames,ridgeNames} from './fresh-scene.mjs';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { launchChrome } from '../../lib/chrome.js';
import { setupPage } from '../../lib/browser.js';

const zoom = process.env.FHD ? 1.5 : process.env.RETINA ? 2 : 1;
const dir = resolve(process.argv[2]);
const movie = readFileSync(process.argv[3]).toString('base64');
const browser = await launchChrome({ userDataDir: resolve(dir, 'profile'),
  headlessShellPath: process.env.CASTY_TEST_HEADLESS_SHELL });
let client;
async function init(src) {
  document.body.style = 'margin:0;background:#fff';
  document.body.innerHTML = '<canvas width="1280" height="720" style="display:block"></canvas>';
  const canvas = document.querySelector('canvas');
  if (devicePixelRatio!==1) {
    canvas.width=1280*devicePixelRatio;
    canvas.height=720*devicePixelRatio;
    canvas.style.width='1280px';
    canvas.style.height='720px';
  }
  const ctx = canvas.getContext('2d');
  if (devicePixelRatio!==1) ctx.scale(devicePixelRatio,devicePixelRatio);
  const v = document.createElement('video');
  await new Promise((done, fail) => {
    v.onloadeddata = done;
    v.onerror = () => fail(Error('video load failed'));
    v.src = src;
  });
  function box(color, ...rect) {
    ctx.fillStyle = color;
    ctx.fillRect(...rect);
  }
  function article(top) {
    box('#fff', 0, 0, 1280, 720);
    ctx.font = '18px serif';
    ctx.fillStyle = '#202122';
    for (let i=0; i<80; i++) {
      ctx.fillText(i + '.  The first observatory was built in 1893. A telescope tracked the northern sky and nearby stars.', 65, 30+i*27-top);
    }
    ctx.drawImage(photo, 920, 40-top, 320, 180);
  }
  await new Promise(done => {
    v.onseeked = done;
    v.currentTime = 1;
  });
  const photo = document.createElement('canvas');
  photo.width = 960;
  photo.height = 540;
  photo.getContext('2d').drawImage(v, 0, 0);
  window.paint = async (scene, i) => {
    box('#fff', 0, 0, 1280, 720);
    const phaseEnd = {phaseTop:7, phaseMiddle:10, phaseLate:15, phaseInset:8, phaseResume:8};
    if (scene.startsWith('long')) {
      const pause = scene === 'longPause' && i>=48 || scene === 'longCycle' && i%32>=24;
      const position = pause ? (scene === 'longPause' ? 47 : i-i%32+23) : i;
      await new Promise(done => {
        v.onseeked = done;
        v.currentTime = 0.2 + position / 24;
      });
    } else if (scene.startsWith('phase') || scene.startsWith('mix')) {
      const end = scene === 'phaseResume' && i >= 16 ? i : phaseEnd[scene] ?? i;
      await new Promise(done => {
        v.onseeked = done;
        v.currentTime = 2.65 + Math.min(i, end) / 24;
      });
    } else if (scene.startsWith('badge') || scene.startsWith('panel') || ['film', 'embedded', 'feed', 'pause', 'mini', 'topvideo', 'bottomvideo', 'ticker'].includes(scene)) {
      await new Promise(done => {
        v.onseeked = done;
        v.currentTime = (scene.startsWith('panelTest') ? 2.65 : 0.2) + Math.min(i, scene === 'pause' ? 11 : scene.startsWith('badge') ? 95 : 30) / 24;
      });
    }
    if (scene.startsWith('long')) {
      if (scene === 'longWidget') {
        article(0);
        ctx.drawImage(v,820,30,350,180);
      } else {
        ctx.drawImage(v,0,0,1280,720);
        if (scene !== 'longMovie') box('#086',20+10*i,18,48,16);
      }
    } else if (scene.startsWith('mix')) {
      // Fixed rendering parameters. Scheduling receives the PNG alone.
      const stop=Math.min(i,8);
      if (scene==='mixRead' || scene==='mixFeed') {
        const top=stop*24;
        article(top);
        for(let k=0;k<3;k++) {
          const y=k*320-top;
          box('#f5f5f5',210,y,670,304);
          ctx.drawImage(photo,12+25*k,50,720,412,226,y+12,472,270);
          if (scene==='mixFeed') ctx.drawImage(v,710,y+20,160,90);
          ctx.font='16px sans-serif';
          ctx.fillStyle='#211';
          ctx.fillText('Gallery '+(k+1),710,y+135);
        }
        box('#cb4',60+i*3,18,72,6);
      } else if (scene==='mixMap' || scene==='mixWalk') {
        // Sprites over a map that stops or scrolls continuously.
        const t=scene==='mixWalk'?i:stop;
        for(let y=0;y<16;y++) for(let x=0;x<34;x++){
          const id=(x*31+y*29+x*y)%83;
          ctx.drawImage(photo,id*9,id*5,48,48,x*48-t*12,y*48,48,48);
        }
        for(let k=0;k<4;k++) {
          box('#d52',390+40*k+i*9,362+k*6,21,28);
          box('#fdd',394+40*k+i*9,365+k*6,14,9);
        }
        box('#4d9',15,15,260-i*3,12);
      } else if (scene==='mixCut' || scene==='mixFlash') {
        // A hard cut or a short flash interrupts an otherwise local change.
        ctx.drawImage(i<8 ? v : photo,0,0,1280,720);
        if(scene==='mixFlash' && (i===12 || i===18)) box('#fff9',0,0,1280,720);
        box('#e43',86+i*7,38,32,19);
      } else {
        // Keep the same high-entropy border around very different moving areas.
        ctx.drawImage(photo,0,0,1280,720);
        const size=scene==='mixWide'?736:368;
        ctx.drawImage(v,240,60,size,size*9/16);
        box('#fde',840,635,310,64);
        box('#965',850+i*9,655,48,22);
      }
    } else if (scene.startsWith('phase')) {
      const inset = scene === 'phaseInset' || scene === 'phaseFeed';
      if (inset) article(0);
      if (inset) ctx.drawImage(v, 120, 140, 640, 360);
      else ctx.drawImage(v, 0, 0, 1280, 720);
      if (i > phaseEnd[scene] && !(scene === 'phaseResume' && i >= 16)) {
        const y = scene === 'phaseLate' ? 650 : scene === 'phaseMiddle' ? 368 : 18;
        box('#086', 20+i*10, y, 48, 16);
      }
      if (scene === 'phaseLogo') box('#248', 40, 10, 96+i*3, 36);
    } else if (scene.startsWith('density')) {
      const kind = scene.slice(7);
      if (kind.startsWith('Mixed')) {
        const below = kind==='MixedBelow';
        ctx.font='17px sans-serif';
        ctx.fillStyle='#121212';
        for (let line=0;line<8;line++)
          ctx.fillText('A short observation about the position of the moon at '+(line+i)+' degrees.',24,(below ? 410:23)+line*23);
        ctx.drawImage(photo,60,below ? 20:230,452,254);
      } else if (kind.startsWith('Glyph')) {
        const offset = kind==='GlyphBottom'?408:12;
        ctx.font='19px serif';
        ctx.fillStyle=kind==='GlyphColor'?'#aa3262':'#101010';
        for (let line=0;line<12;line++)
          ctx.fillText('From the archives     '+(line+i)+'     Fiction and natural history     (19'+(line+60)+')     The night train, its stops and hours',38,offset+line*23+20);
      } else if (kind==='Mono') {
        ctx.filter='grayscale(1)';
        ctx.drawImage(photo,30,18,490,276);
        ctx.filter='none';
      } else if (kind==='BlankTop') {
        ctx.drawImage(photo,310,420,410,230);
      } else if (kind==='Blocks') {
        for(let j=0;j<60;j++) box('hsl('+(j*29+i)+' 62% 56%)',j%10*128,Math.floor(j/10)*120,115,108);
      } else if (kind.startsWith('Photo')) {
        const w = Number(kind.slice(5));
        ctx.drawImage(photo, 20+i, 20, w, Math.floor(w*9/16));
      } else if (kind.startsWith('Text')) {
        const count = Number(kind.slice(4));
        ctx.font = '16px sans-serif';
        ctx.fillStyle = '#353b48';
        for (let line=0;line<count;line++)
          ctx.fillText(line+'  The night sky, '+(line*131+i)+' observations. A star chart with a printed scale and an index of 64 constellations.',20,20+line*20);
      } else if (kind==='Gradient') {
        const grad = ctx.createLinearGradient(i,0,930+i,720);
        grad.addColorStop(0,'#513381');
        grad.addColorStop(1,'#ff9926');
        box(grad,0,0,1280,720);
      } else if (kind==='Horizontal') {
        for (let y=0;y<720;y++) box('hsl('+(y+i)+' 85% 50%)',0,y,1280,1);
      } else if (kind==='Vertical') {
        for (let x=0;x<1280;x++) box('hsl('+(x+i)+' 85% 50%)',x,0,1,720);
      } else if (kind==='Tiles') {
        for (let j=0;j<1800;j++) box('hsl('+((j*137+i)%360)+' 70% 50%)',j%60*21,Math.floor(j/60)*24,19,21);
      }
      box('#302050',i*6,690,45,14);
    } else if (scene.startsWith('fade')) {
      // Keep a detailed lower panel while a flat header changes color.
      // Move its top down by one bar to challenge first-line hints.
      ctx.drawImage(photo,0,0,1280,720);
      const y=scene==='fadeInset'||scene==='fadeBlue'?36:0;
      const h=scene==='fadeLimit'?180:scene==='fadeOver'?198:360;
      const level=40+i*7;
      const rgb=scene==='fadeBlue'?[90,140,level]:scene==='fadeGreen'?[90,level,140]:[level,90,140];
      box('rgb('+rgb.join(',')+')',0,y,1280,h);
      ctx.fillStyle='#fff';
      ctx.font='32px sans-serif';
      ctx.fillText('Loading '+(4*i)+'%',50,y+105);
    } else if (scene.startsWith('panel')) {
      const [w,h,x,y] = {
        panelTestLeft:[448,252,0,0], panelTestRight:[512,288,768,0],
        panelTestAd:[544,306,0,0], panelTestPhoto:[576,324,32,0],
        panelTestBanner:[960,144,0,0], panelTestScore:[384,216,0,0],
        panelSmall:[480,270,0,0], panelExact:[640,360,320,180],
        panelOffset:[640,360,321,181], panelWide:[800,450,240,126],
        panelLarge:[960,540,160,90], panelBadge:[640,360,320,180]
      }[scene];
      if(scene==='panelTestPhoto') ctx.drawImage(photo,0,0,1280,720);
      else article(0);
      // Changing detail inside a fixed ad slot can alter compression
      // without expanding the affected rectangle.
      if(scene==='panelTestAd' && i%3===0) box('#235',x,y,w,h);
      else ctx.drawImage(v,x,y,w,h);
      if (scene==='panelBadge') box(i%2?'red':'#333',60,20,1,1);
    } else if (scene === 'settle' || scene === 'score') {
      ctx.drawImage(photo, 6*Math.min(i,11), 0, 768, 432, 0, 0, 1280, 720);
      if (i>=12) {
        const y = scene === 'settle' ? 500 : 18;
        box('red',40,y,240-i*4,12);
        box('#fea',350+i*6,y+25,32,44);
      }
    } else if (['mini','topvideo','bottomvideo','ticker','spectrum','reader','texture'].includes(scene)) {
      article(0);
      const y = scene === 'topvideo' ? 30 : scene === 'bottomvideo' ? 505 : 310;
      if (scene === 'spectrum') {
        const grad = ctx.createLinearGradient(820,y,1170,y+180);
        grad.addColorStop(0,'hsl('+i*8+' 80% 50%)');
        grad.addColorStop(1,'#36d');
        box(grad,820,y,350,180);
      } else if (scene === 'reader') {
        box('#eee',820,y,350,180);
        ctx.fillStyle = '#202122';
        for (let line=0; line<6; line++) ctx.fillText('Reading the sky at night. '+(i+line),830,y+25+line*26);
      } else if (scene === 'texture') {
        for (let k=0; k<180; k++) box('rgb('+((k*3+i)%256)+' '+k+' 100)',820,y+k,350,1);
      } else {
        ctx.drawImage(v,820,y,350,180);
        if (scene === 'ticker') box('#43a',80+4*i,10,32,20);
      }
    } else if (scene.startsWith('badge')) {
      article(0);
      const states={badgeOnce:24,badgeTwo:2,badgeFour:4,badgeEight:8,badgeBlink:2,badgeStatic:1};
      const phase=scene==='badgeSwitch' ? (i<24 || i>=72 ? i+6 : i% (i<48?2:4))
        : scene==='badgeRare' ? Math.floor(i/12)%2
        : (scene==='badgeBlink'?Math.floor(i/4):i)%states[scene];
      box('#43a',80+4*phase,10,32,20);
      ctx.drawImage(v,820,505,350,180);
    } else if (scene.startsWith('sweep')) {
      article(0);
      const levels=[198,288,378,468,558,648];
      const k=Math.floor(Math.max(0,i-1)/4);
      const y=scene==='sweepDown' ? levels[k] : scene==='sweepUp' ? levels[5-k]
        : scene==='sweepHop' ? levels[(i*5)%6]
        : scene==='sweepFlash' && i%5===0 ? 40 : 648;
      if(i) box('#3679ca',80+i*23,y,62,18);
    } else if (scene.startsWith('tile')) {
      article(0);
      const y = Number(scene.slice(4));
      box('#194988', 920, y-30, 300, 160);
      box('#f6bb26', 928+i*8, y, 48, 80);
    } else if (scene.startsWith('guard')) {
      article(0);
      box('#194988',920,310,300,160);
      box('#f6bb26',928+i*8,340,48,80);
      const x=scene==='guardMove' ? 620+((i>>2)%3)*30 : 620;
      const show=scene!=='guardRemove' || (i%6!==4 && i%6!==5);
      ctx.drawImage(photo,show && i ? 5 : 0,30,400,250,x,550,240,150);
      if (scene==='guardPixel' && i) {
        const j=(i>>1)%4;
        box(i%2 ? '#000' : '#fff',x+(j&1)*239,550+(j>>1)*149,1,1);
      }
      if (scene==='guardThird' && i%5>1)
        ctx.drawImage(photo,40,100,200,150,32,44,200,126);
    } else if (scene.startsWith('cadence')) {
      article(0);
      const step = scene === 'cadenceStill' ? Math.min(i,1)
        : scene === 'cadenceSlow' ? Math.ceil(i/6) : scene === 'cadenceHalf' ? Math.ceil(i/2) : i;
      box('#194988', 920, 310, 300, 160);
      box('#f6bb26', 928+i*8, 340, 48, 80);
      ctx.drawImage(photo,step*5,30,400,250,620,550,240,150);
    } else if (scene === 'article' || scene === 'scroll' || scene === 'ad' || scene === 'ads') {
      article(scene === 'scroll' ? 42 * i : 0);
      if (scene === 'article') box('#3374cd', 66, 33 + (i >> 2) * 27, 120, 2);
      if (scene === 'ad' || scene === 'ads') {
        box('#194988', 920, 310, 300, 160);
        box('#f6bb26', 928 + i*8, 340, 48, 80);
        if (scene === 'ads') ctx.drawImage(photo, i*5, 30, 400, 250, 620, 550, 240, 150);
      }
    } else if (scene === 'film') {
      ctx.drawImage(v, 0, 0, 1280, 720);
    } else if (scene === 'embedded' || scene === 'pause') {
      article(0);
      ctx.drawImage(v, 160, 90, 960, 540);
      if (scene === 'pause' && i >= 12) box('#fff', i*16, 500, 12, 24);
    } else if (scene === 'feed') {
      const top = Math.min(12, i)*20;
      article(top);
      ctx.drawImage(v, 260, 290-top, 480, 270);
      ctx.drawImage(photo, 260, 620-top, 480, 270);
    } else if (scene === 'pan' || scene === 'hud' || scene === 'gallery') {
      ctx.drawImage(photo, scene === 'pan' ? 6*i : 0, 0, 768, 432, 0, 0, 1280, 720);
      if (scene === 'hud') {
        box('#fea', 350+i*6, 490, 32, 44);
        box('red', 40, 18, 240-i*4, 12);
      }
      if (scene === 'gallery') ctx.drawImage(photo, i*6, 0, 740, 416, 290, 150, 700, 394);
    } else {
      const shift = scene === 'platform' ? i*9 : 0;
      box('#84cef5', 0, 0, 1280, 720);
      for (let k=0; k<360; k++) {
        const x = (k*337 + 1600 - shift)%1600;
        box('hsl(' + k*79 + ' 70% 50%)', x, (k*53)%720, 36, 30);
      }
      if (scene === 'animation') {
        ctx.fillStyle = '#fa6';
        ctx.beginPath();
        ctx.arc(260 + (i>>1)*58, 350, 170, 0, 2*Math.PI);
        ctx.fill();
      } else box('#d35', 130+i*20, 460, 36, 48);
    }
  };
}
try {
  ({client} = await setupPage(browser, {width:1280*zoom, height:720*zoom, zoom, nativeScale:1}));
  async function run(expression) {
    const r = await client.send('Runtime.evaluate', { expression, awaitPromise:true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description);
  }
  await run('(' + init + ')("data:video/webm;base64,' + movie + '")');
  if (process.env.FRESH_MAP || process.env.HARBOR_MAP || process.env.EDGE_MAP || process.env.RIDGE_MAP) {
    if (zoom!==1) throw Error('The map test uses 1280 by 720.');
    await run('('+freshScene+')('+!!process.env.HARBOR_MAP+','+!!process.env.EDGE_MAP+','+!!process.env.RIDGE_MAP+')');
  }
  const scenes = process.env.CHANNEL_TEST ? ['fadeGreen','fadeBlue']
    : process.env.FADE_TEST ? ['fadeLimit','fadeOver','fadeHalf','fadeInset']
    : process.env.PANEL_TEST
    ? ['Left','Right','Ad','Photo','Banner','Score'].map(k=>'panelTest'+k)
    : process.env.RIDGE_MAP ? ridgeNames : process.env.EDGE_MAP ? edgeNames : process.env.HARBOR_MAP ? harborNames : process.env.FRESH_MAP ? freshNames
    : process.env.LONG_MOTION ? ['longMovie','longPause','longCycle','longWidget']
    : process.env.MIX_SCENES ? ['mixRead','mixFeed','mixMap','mixWalk','mixFlash','mixCut','mixWide','mixNarrow']
    : process.env.HOLD_PHASES ? ['phaseTop','phaseMiddle','phaseLate','phaseInset','phaseResume','phaseFeed','phaseFilm','phaseLogo']
    : process.env.LONG_BADGES ? ['badgeEight','badgeRare','badgeSwitch']
    : process.env.BADGES ? ['badgeStatic','badgeTwo','badgeFour','badgeEight','badgeBlink','badgeOnce']
    : process.env.SWEEP ? ['sweepDown','sweepUp','sweepHop','sweepFlash','sweepFixed']
    : process.env.GUARDS ? ['guardMove','guardPixel','guardRemove','guardThird']
    : process.env.CADENCE ? ['cadenceStill','cadenceSlow','cadenceHalf','cadenceFull']
    : process.env.UNSEEN ? ['MixedBelow','MixedAbove','GlyphTop','GlyphBottom',
    'GlyphColor','Mono','BlankTop','Blocks'].map(k=>'density'+k) : process.env.DENSITY ? ['Photo128','Photo256','Photo384','Photo512','Photo640',
    'Text3','Text10','Text24','Text35','Gradient','Horizontal','Vertical','Tiles'].map(k=>'density'+k)
    : zoom > 1 ? ['film','mini','ad','animation'] : process.env.PANELS
    ? ['panelSmall','panelExact','panelOffset','panelWide','panelLarge','panelBadge']
    : process.env.TRANSITIONS ? ['settle','score'] : process.env.CROPS ? ['mini','topvideo','bottomvideo','ticker','spectrum','reader','texture']
    : process.env.TILES ? [40,160,250,340,460,580].map(y => 'tile'+y) : ['article','scroll','ad','ads','film','embedded','pause','feed',
    'pan','hud','gallery','animation','platform','sprite'];
  if (process.env.CLIPS) {
    const { compareClips } = await import('./clip.mjs');
    await compareClips(client,run);
  }
  for (const scene of process.env.CLIPS ? [] : scenes) {
    const out = resolve(dir, scene);
    mkdirSync(out);
    const count = process.env.LONG_BADGES || process.env.LONG_MOTION ? 96 : process.env.DENSITY || process.env.UNSEEN ? 8 : 24;
    for (let i=0; i<count; i++) {
      await run('paint("' + scene + '",' + i + ')');
      const {data} = await client.send('Page.captureScreenshot', {format:'png', optimizeForSpeed:true});
      const header = Buffer.from(data.slice(0,40),'base64');
      if (header.readUInt32BE(16)!==1280*zoom || header.readUInt32BE(20)!==720*zoom) throw Error('size');
      writeFileSync(resolve(out, i + '.png'), data, 'base64');
    }
    if (readFileSync(resolve(out, '0.png')).equals(readFileSync(resolve(out, (count-1)+'.png')))) throw Error(scene);
    console.log(scene);
  }
} finally {
  const exit = browser.proc.exitCode === null ? once(browser.proc, 'exit') : null;
  await client?.send('Browser.close').catch(() => {});
  client?.close();
  browser.proc.kill();
  await exit;
}

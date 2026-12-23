// Invoked by live.py in an instrumented temporary checkout.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { inflateSync } from 'node:zlib';

const lib = name => import(resolve('lib', name + '.js'));
const { launchChrome } = await lib('chrome');
const { setupPage, startScreencast, stopScreencast } = await lib('browser');
const kitty = await import(resolve('lib/kitty.js'));
const write = process.stdout.write.bind(process.stdout);
process.stdout.write = () => true;
if (process.env.CASTY_TRANSPORT === 'shm') {
  const probe = kitty.fileProbeQuery();
  assert.match(probe,/a=q,t=s,/);
  const id = probe.match(/i=(\d+);/)[1];
  kitty.checkFileProbeReply('\x1b_Gi='+id+';OK\x1b\\');
}
kitty.finishTransportProbe();
assert.equal(kitty.transport, process.env.CASTY_TRANSPORT || 'file');
kitty.setDisplaySize(128, 40);
const receiver = process.env.KITTY_BIN
  ? await (await import('./receiver.mjs')).startReceiver(process.env.KITTY_BIN) : null;
const counts = globalThis.counts = new Int32Array(new SharedArrayBuffer(24));
const result = {};
const viewport = { width: 1280, height: 720 };

const browser = await launchChrome({ userDataDir: resolve('profile'), windowSize: viewport,
  headlessShellPath: process.env.CASTY_TEST_HEADLESS_SHELL });
let client, capture, sample;
try {
  ({ client } = await setupPage(browser, viewport));
  const evaluate = async expression => {
    const { result, exceptionDetails } = await client.send('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true,
    });
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  const sweep=process.env.SCENES.startsWith('sweep');
  const video = sweep ? '' : readFileSync(process.argv[2]).toString('base64');
  if (sweep) {
    const bg=readFileSync(resolve(process.argv[2],'sweepDown/0.png'),'base64');
    await evaluate(`document.body.style.margin='0';
      document.body.innerHTML='<canvas width="1280" height="720" style="display:block"></canvas>';
      const ctx=document.querySelector('canvas').getContext('2d');
      const bg=new Image();
      bg.src='data:image/png;base64,${bg}';
      bg.decode().then(()=>ctx.drawImage(bg,0,0))`);
  } else await evaluate(`document.body.style.margin='0';
    document.body.innerHTML='<video muted loop></video><div id="dot" style="position:absolute;top:0;left:0;background:black;width:12px;height:12px"></div>';
    const v=document.querySelector('video');
    v.style.objectFit='fill';
    v.src='data:video/webm;base64,${video}';
    onmousemove=e=>dot.style.background='rgb('+e.clientX+',0,0)';
    v.play()`);
  let pending = 0;
  const lean = process.env.LEAN;
  const ring = [];
  const times = new Map();
  globalThis.sent = (details,data) => {
    const time = lean ? ring.findLast(entry=>entry.data===data)?.time : times.get(data);
    const s = sample;
    if (s && time !== undefined) {
      s.bytes += details.bytes;
      s.outputs++;
      if (details.patch) s.patches++;
    }
    pending++;
    receiver.send(details.images ?? 0, ms => {
      if (s && time !== undefined) {
        const now = performance.now();
        s.decodeMs += ms;
        s.ready.push(+(now-time).toFixed(2));
        const prefix = sweep ? data : data.slice(0,512);
        s.markers.push([time,now,!sweep && lean ? Buffer.from(prefix,'latin1') : prefix]);
      }
      pending--;
      kitty.frameAcknowledged();
    },data);
  };
  capture = await startScreencast(client, {...viewport,motion:true,onFrame(data,moved) {
    if (sample) {
      sample.frames++;
      if (moved) sample.moved++;
      if (lean) {
        ring.push({data,time:performance.now()});
        if (ring.length>8) ring.shift();
      } else {
        times.set(data,performance.now());
        if (times.size>8) times.delete(times.keys().next().value);
      }
    }
    return kitty.sendFrame(data,moved);
  }});
  for (const scene of process.env.SCENES.split(',')) {
    if (sweep) {
      const levels=[198,288,378,468,558,648];
      const ys=Array.from({length:24},(_,i)=>{
        const k=Math.floor(Math.max(0,i-1)/4);
        return scene==='sweepDown'?levels[k]:scene==='sweepUp'?levels[5-k]:
          scene==='sweepHop'?levels[(i*5)%6]:scene==='sweepFlash'&&i%5===0?40:648;
      });
      await evaluate(`ctx.drawImage(bg,0,0);
        onmousemove=e=>{
          const i=e.clientX/16;
          ctx.drawImage(bg,0,0);
          ctx.fillStyle='#3679ca';
          ctx.fillRect(80+i*23,${JSON.stringify(ys)}[i],62,18);
        };void 0`);
    } else await evaluate("dot.style.background='black'");
    const wheel = scene.startsWith('scroll');
    const count = sweep ? 23 : wheel ? 24 : 12;
    const period = 1000/Number(process.env.WHEEL_HZ||24);
    if (wheel) {
      await evaluate(`(async()=>{
        v.pause();
        if (v.currentTime!==1) await new Promise(resolve=>{v.onseeked=resolve;v.currentTime=1;});
        v.style.display='none';
        onmousemove=null;
        dot.style.position='fixed';
        document.querySelector('canvas')?.remove();
        const c=document.createElement('canvas');
        c.width=1280;
        c.height=3600;
        c.style.display='block';
        const ctx=c.getContext('2d');
        ctx.fillStyle='#fff';
        ctx.fillRect(0,0,c.width,c.height);
        ctx.font='18px serif';
        ctx.fillStyle='#20353a';
        for (let j=0;j<150;j++)
          ctx.fillText(j+'    Notes from the observatory. The eastern sky was clear at the start of the evening. Page '+(j*173),45,24*j+19);
        for (let j=0;j<12;j++) {
          if (${scene==='scrollPhoto'}) ctx.drawImage(v,0,j*340,1280,340);
          else ctx.drawImage(v,900,j*340,330,186);
        }
        document.body.append(c);
        scrollTo(0,0);
        if (${Boolean(process.env.WHEEL_STRIPE)}) {
          dot.style.display='none';
          onscroll=null;
          for (let y=0;y<3200;y+=100) {
            ctx.fillStyle='rgb('+8*(y/100)+',0,0)';
            ctx.fillRect(0,y,4,100);
          }
        } else onscroll=()=>dot.style.background='rgb('+8*Math.round(scrollY/100)+',0,0)';
      })()`);
    } else if (!sweep) await evaluate(scene==='film' ? 'v.width=1280;v.height=720' :
      scene==='medium' ? 'v.width=640;v.height=342' : 'v.width=480;v.height=270');
    await capture.noteMotion();
    await wait(600);
    counts.fill(0);
    times.clear();
    ring.length=0;
    const moves = [];
    const heap = process.memoryUsage().heapUsed;
    const cpu = process.cpuUsage();
    const start = performance.now();
    sample = {frames:0,moved:0,outputs:0,bytes:0,patches:0,ready:[],decodeMs:0,markers:[]};
    for (let i=1;i<=count;i++) {
      await wait(Math.max(0,start+(sweep || wheel ? 80+i*period : process.env.STAGGER ? i*197 + i*23%37 : i*200)-performance.now()));
      await capture.noteMotion();
      moves.push(performance.now());
      await client.send('Input.dispatchMouseEvent',wheel ? {type:'mouseWheel',deltaY:100,deltaX:0,x:300,y:300} : {type:'mouseMoved',x:i*16,y:50});
    }
    await wait(Math.max(0,start+(sweep || wheel ? 680+count*period : 2700)-performance.now()));
    const usage = process.cpuUsage(cpu);
    const s = sample;
    sample = null;
    s.heapChange = process.memoryUsage().heapUsed-heap;
    s.duration = performance.now()-start;
    s.cpuMs = (usage.user+usage.system)/1000;
    s.inflates = counts[4];
    s.inflateUs = counts[5];
    await wait(160);
    assert.equal(s.ready.length,s.outputs);
    if (wheel) {
      assert.equal(await evaluate('scrollY'),count*100);
      assert.ok(s.moved>0);
    }
    // Verify the exact Chrome PNG after timing. Keep the first row untouched.
    const originals=sweep ? Array.from({length:24},(_,i)=>
      readFileSync(resolve(process.argv[2],scene,i+'.png'),'base64')) : null;
    if (sweep) s.restarts=counts[3];
    s.input = [];
    s.capture = [];
    for (const [time,at,prefix] of s.markers) {
      const raw = sweep ? null : inflateSync(Buffer.from(lean ? prefix.toString('latin1') : prefix,'base64').subarray(41),{finishFlush:2});
      const index = sweep ? originals.indexOf(prefix) : raw[1]/(wheel ? 8:16);
      assert.ok(Number.isInteger(index) && index>=0 && index<=count);
      if (at<moves[0]) continue;
      while (s.input.length<index) {
        const sent = moves[s.input.length];
        s.input.push(+(at-sent).toFixed(2));
        s.capture.push(+(time-sent).toFixed(2));
      }
    }
    assert.equal(s.input.length,count);
    assert.ok(s.capture.every(t=>t>=0));
    assert.ok(s.input.every(t=>t>=0));
    delete s.markers;
    result[scene]=s;
  }
  if (!sweep) await evaluate("v.pause()");
  await stopScreencast(client,capture.cleanup);
  capture = null;
  const deadline = performance.now()+1500;
  do {
    await wait(100);
  } while (pending && performance.now()<deadline);
  assert.equal(pending,0);
  write(JSON.stringify(result));
} finally {
  if (capture) await stopScreencast(client,capture.cleanup).catch(()=>{});
  receiver.stop();
  kitty.cleanup();
  const exit = browser.proc.exitCode === null ? once(browser.proc,'exit') : null;
  await client?.send('Browser.close').catch(()=>{});
  client?.close();
  browser.proc.kill();
  await exit;
}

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
const { startInputHandling } = await lib('input');
const kitty = await lib('kitty');
const write = process.stdout.write.bind(process.stdout);
process.stdout.write = () => true;
kitty.finishTransportProbe();
assert.equal(kitty.transport, 'file');
kitty.setDisplaySize(160, 45);
const counts = globalThis.counts = new Int32Array(new SharedArrayBuffer(16));
const viewport = { width: 1920, height: 1080 };
const result = {};
const browser = await launchChrome({ userDataDir: resolve('profile'), windowSize: viewport,
  headlessShellPath: process.env.CASTY_TEST_HEADLESS_SHELL });
let client, capture, bar, sample, monitor;
// Snapshot cumulative CPU only for processes present at both endpoints.
// Never attribute this entire delta to PNG encoding or add it to wall time.
async function cpuSnapshot() {
  const {processInfo}=await monitor.send('SystemInfo.getProcessInfo');
  return new Map(processInfo.map(item=>[item.id,item]));
}
async function browserUsage(before) {
  const after=await cpuSnapshot();
  let matched=0;
  const cpu={};
  for(const [id,{type,cpuTime}] of after) {
    const prior=before.get(id);
    if (prior?.type!==type || cpuTime<prior.cpuTime) continue;
    matched++;
    cpu[type]=(cpu[type]||0)+1000*(cpuTime-prior.cpuTime);
  }
  return {cpu,matched,started:after.size-matched,ended:before.size-matched};
}
globalThis.sent = (details, data) => {
  setTimeout(kitty.frameAcknowledged, 12);
  if (!sample) return;
  sample.outputs++;
  if (details.patch) sample.patches++;
  if (sample.markers) sample.markers.push([performance.now(), data.slice(0, 512)]);
};
try {
  ({ client } = await setupPage(browser, viewport));
  if (process.env.EVAL_CPU) {
    const {CDPClient}=await lib('cdp');
    monitor=new CDPClient();
    await monitor.connect(browser.wsUrl);
  }
  const evaluate = async expression => {
    const { result, exceptionDetails } = await client.send('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true,
    });
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  const video = readFileSync(process.argv[2]).toString('base64');
  await evaluate(`document.body.style.margin = '0';
    document.body.innerHTML = '<video muted loop style="position:absolute;left:320px;top:180px"></video>';
    const v = document.querySelector('video');
    v.src = 'data:video/webm;base64,${video}';
    v.play()`);
  capture = await startScreencast(client, { ...viewport, motion: true, onFrame(data, moved) {
    if (sample) sample.frames++;
    return kitty.sendFrame(data, moved);
  }});
  bar = startInputHandling(client, 12, 24, 1, {}, () => {}, capture.forceCapture, capture.noteMotion,
    { initiallyActive: false, streamingMotion: () => capture.motion });
  const modes = process.env.VIDEO_ONLY ? ['video'] : ['video', 'typing', 'scroll'];
  for (const mode of modes) {
    if (mode === 'typing') await evaluate(`v.pause();
      document.body.innerHTML = '<div id="marker" style="height:8px;background:black"></div><textarea style="font:24px monospace;width:900px;height:200px"></textarea>' +
        '<p>Chrome and casty 1234567890</p>'.repeat(500);
      const t = document.querySelector('textarea');
      t.oninput = () => marker.style.background = 'rgb(' + t.value.length * 5 + ',0,0)';
      t.focus(); true`);
    if (mode === 'scroll') await evaluate('t.blur(); true');
    await capture.noteMotion();
    await wait(350);
    const before=monitor && await cpuSnapshot();
    counts.fill(0);
    const times = [];
    const cpu = process.cpuUsage();
    sample = { frames: 0, outputs: 0, patches: 0 };
    if (mode === 'typing') sample.markers = [];
    if (mode === 'video') await wait(3000);
    else for (let i = 0; i < 40; i++) {
      times.push(performance.now());
      bar.receive(mode === 'typing' ? 'a' : '\x1b[<65;80;20M');
      await wait(mode === 'typing' ? 70 : 45);
    }
    await wait(180);
    const usage = process.cpuUsage(cpu);
    const { markers, ...stats } = sample;
    sample = null;
    const [comparisons, accumulated, probes, hits] = counts;
    result[mode] = { ...stats, ...(monitor && {chrome:await browserUsage(before)}), comparisons, accumulated, probes, hits,
      cpuMs: (usage.user + usage.system) / 1000 };
    if (mode === 'typing') {
      assert.equal(await evaluate('t.value.length'), times.length);
      const lag = [];
      // First pixel of the first scanline needs no filter reconstruction.
      for (const [at, prefix] of markers) {
        const png = Buffer.from(prefix, 'base64');
        assert.equal(png.toString('ascii', 37, 41), 'IDAT');
        const raw = inflateSync(png.subarray(41), { finishFlush: 2 });
        const index = raw[1] / 5;
        while (lag.length < index && lag.length < times.length) lag.push(at - times[lag.length]);
      }
      assert.equal(lag.length, 40);
      result.typing.lagMs = lag.map(x => +x.toFixed(2));
    } else if (mode === 'scroll') {
      result.scroll.distance = await evaluate('scrollY');
      assert.ok(result.scroll.distance > 0);
    } else assert.ok(await evaluate('v.currentTime > 0 && !v.paused'));
  }
  write(JSON.stringify(result));
} finally {
  monitor?.close();
  bar?.setActive(false);
  if (capture) await stopScreencast(client, capture.cleanup).catch(() => {});
  kitty.cleanup();
  const exit = browser.proc.exitCode === null ? once(browser.proc, 'exit') : null;
  await client?.send('Browser.close').catch(() => {});
  client?.close();
  browser.proc.kill();
  await exit;
}

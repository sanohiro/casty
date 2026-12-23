// Measure exact recurrence on a live page, including independent updates.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const lib = name => import(resolve('lib', name + '.js'));
const { launchChrome } = await lib('chrome');
const { setupPage, startScreencast, stopScreencast } = await lib('browser');
const kitty = await lib('kitty');
const write = process.stdout.write.bind(process.stdout);
process.stdout.write = () => true;
kitty.finishTransportProbe();
assert.equal(kitty.transport, 'file');
kitty.setDisplaySize(128, 40);
const counts = globalThis.counts = new Int32Array(new SharedArrayBuffer(24));
const viewport = { width: 1280, height: 720 };
const browser = await launchChrome({userDataDir: resolve('profile'), windowSize:viewport,
  headlessShellPath:process.env.CASTY_TEST_HEADLESS_SHELL});
let client, capture, sample;
const result = {};
globalThis.sent = details => {
  setTimeout(kitty.frameAcknowledged, 12);
  if (!sample) return;
  sample.outputs++;
  sample.bytes += details.bytes;
  if (details.patch) sample.patches++;
};
try {
  ({ client } = await setupPage(browser, viewport));
  async function run(expression) {
    const r = await client.send('Runtime.evaluate', {expression, returnByValue:true});
    if (r.exceptionDetails) throw Error(r.exceptionDetails.text);
    return r.result.value;
  }
  await run(`document.body.style = 'margin:0;font:18px/28px serif';
    document.body.innerHTML = Array.from({length:26}, (_,i) =>
      '<div>' + (i+1) + '. Observing the night sky through the seasons. Motion and contrast in a field of stars.</div>').join('') +
      '<div style="position:fixed;top:450px;left:860px;width:300px;height:180px;background:#125"><div id="tile" style="width:48px;height:80px;background:#fa3"></div></div>' +
      '<div id="ticker" style="position:fixed;right:30px;top:8px"></div>';
    const tileNode = document.getElementById('tile'), label = document.getElementById('ticker');
    let timer, step;
    window.begin = (period, tick) => {
      step = 0;
      clearInterval(timer);
      label.textContent = '';
      timer = setInterval(() => {
        tileNode.style.transform = 'translateX(' + ((++step % period)*10) + 'px)';
        if (tick) label.textContent = String(Math.floor((step-1)/tick)+1);
      }, 80);
    }; true`);
  capture = await startScreencast(client, { ...viewport, motion:true, onFrame(data,moved) {
    if (sample) sample.frames++;
    return kitty.sendFrame(data,moved);
  }});
  await wait(350);
  const cases = process.env.MIXED
    ? [['every4',4,4],['every8',4,8],['every16',4,16]]
    : [['four',4,0],['eight',8,0],['counter',4,1]];
  for (const [name, period, tick] of cases) {
    await capture.noteMotion();
    await wait(100);
    kitty.resetFrameCache();
    counts.fill(0);
    globalThis.peak = globalThis.reused = 0;
    sample = { frames:0, outputs:0, patches:0, bytes:0 };
    const cpu = process.cpuUsage();
    await run('begin(' + period + ',' + tick + ')');
    await wait(2600);
    const steps = await run('clearInterval(timer); step');
    await wait(120);
    const usage = process.cpuUsage(cpu);
    assert.ok(steps >= 28 && sample.outputs >= 24);
    result[name] = { ...sample, steps, comparisons:counts[0], inflates:counts[4], inflateUs:counts[5],
      reused:globalThis.reused, peak:globalThis.peak, cpuMs:(usage.user+usage.system)/1000 };
    sample = null;
  }
  write(JSON.stringify(result));
} finally {
  if (capture) await stopScreencast(client,capture.cleanup).catch(() => {});
  kitty.cleanup();
  const exit = browser.proc.exitCode === null ? once(browser.proc,'exit') : null;
  await client?.send('Browser.close').catch(() => {});
  client?.close();
  browser.proc.kill();
  await exit;
}

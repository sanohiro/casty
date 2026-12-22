// Replay overlapping keys through casty's input queue and a real Chrome
// screencast. The terminal and network are deliberately outside this timer.
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { launchChrome, findChrome } from '../../lib/chrome.js';
import { setupPage, startScreencast, stopScreencast } from '../../lib/browser.js';
import { startInputHandling } from '../../lib/input.js';
import { stats } from './metrics.mjs';

const profile = await mkdtemp(join(tmpdir(), 'casty-input-'));
let browser, client, capture, bar;
try {
  const shell = findChrome(process.env.CASTY_TEST_HEADLESS_SHELL).bin;
  browser = await launchChrome({ userDataDir: profile, headlessShellPath: shell });
  const viewport = { width: 1280, height: 720 };
  ({ client } = await setupPage(browser, viewport));
  const evaluate = async expression => {
    const { result, exceptionDetails } = await client.send('Runtime.evaluate', { expression, returnByValue: true });
    if (exceptionDetails) throw Error(exceptionDetails.text);
    return result.value;
  };
  await evaluate(`window.events = [];
    window.distance = 0;
    onwheel = e => distance += e.deltaY;
    onkeydown = onkeyup = e => events.push([e.code, e.type, Date.now()]);
    true`);
  let frames = 0;
  capture = await startScreencast(client, { ...viewport, motion: true, onFrame: () => { frames++; } });
  // Suppress the initial address bar. The inactive handler consumes only
  // injected reports and never changes the caller's terminal mode.
  const write = process.stdout.write;
  process.stdout.write = () => true;
  try {
    bar = startInputHandling(client, 1, 1, 1, {}, () => {}, capture.forceCapture, capture.noteMotion, {
      keyboardFlags: 31, initiallyActive: false, streamingMotion: () => capture.motion,
    });
  } finally { process.stdout.write = write; }
  for (const mode of ['idle', 'animated', 'hover', 'wheel']) {
    if (mode === 'animated') {
      await evaluate(`document.body.innerHTML = '<canvas width="1280" height="720"></canvas>';
        const ctx = document.querySelector('canvas').getContext('2d');
        requestAnimationFrame(function paint(t) {
          ctx.fillStyle = 'hsl(' + (t / 8 % 360) + ' 50% 50%)';
          ctx.fillRect(0, 0, 1280, 720);
          requestAnimationFrame(paint);
        })`);
    }
    await wait(250);
    await evaluate('distance = events.length = 0');
    const sent = [];
    frames = 0;
    let x = 0;
    for (let i = 0; i < 120; i++) {
      const letter = i % 2 ? 'D' : 'W', up = i % 4 >= 2;
      sent.push(['Key' + letter, up ? 'keyup' : 'keydown', Date.now()]);
      bar.receive('\x1b[' + letter.toLowerCase().charCodeAt(0) + (up ? ';1:3u' : 'u'));
      for (let j = 0; j < 4; j++) {
        if (mode === 'hover') bar.receive('\x1b[<35;' + (++x) + ';50M');
        if (mode === 'wheel' && !j) bar.receive('\x1b[<65;80;50M');
        await wait(4);
      }
    }
    await wait(600);
    const [received, distance] = await evaluate('[events, distance]');
    if (received.length !== sent.length) throw Error(mode + ' received ' + received.length + ' of ' + sent.length);
    const lag = received.map(([code, type, at], i) => {
      if (sent[i][0] !== code || sent[i][1] !== type) throw Error(mode + ' key order mismatch at ' + i);
      return at - sent[i][2];
    });
    console.log(JSON.stringify({ mode, frames, distance, keyMs: stats(lag) }));
  }
} finally {
  bar?.setActive(false);
  if (capture) await stopScreencast(client, capture.cleanup).catch(() => {});
  if (browser) {
    const exit = browser.proc.exitCode === null ? once(browser.proc, 'exit') : null;
    await client?.send('Browser.close').catch(() => {});
    client?.close();
    browser.proc.kill();
    await exit;
  }
  await rm(profile, { recursive: true, force: true });
}

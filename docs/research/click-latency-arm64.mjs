// Run only on the isolated local fixture. Some controls intentionally skip
// picker protection or send a release before knowing if the press succeeded.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { launchChrome } from '../../lib/chrome.js';
import { setupPage, startScreencast, stopScreencast } from '../../lib/browser.js';
import { startInputHandling } from '../../lib/input.js';
import { pickerCheck } from '../../lib/pickers.js';
import { decodePng } from '../../scripts/e2e/harness.mjs';

const [suite = 'wire', rounds = '20', gap = '245', spans = '0', fields = '0', hold = '0', colors = 'vary'] = process.argv.slice(2);
const arms = {
  wire: ['base', 'skip', 'queue', 'pair', 'both'],
  query: ['base', 'is', 'inverse', 'pair', 'both'],
  strategy: ['base', 'capture', 'afterUp', 'lead8', 'lead24'],
  delay: ['base', '4', '6', '8', '10'],
  restart: ['base', 'press', 'release', 'tick', 'twoTicks'],
  input: ['base', 'inverse', 'skip', 'early', 'noCopy'],
}[suite];
assert(arms && [rounds, gap, spans, fields, hold].every(x => /^\d+$/.test(x)));
const strategy = suite === 'strategy';
const restart = suite === 'restart' || suite === 'delay';
const now = () => performance.now();
const mouse = 'Input.dispatchMouseEvent';
const edge = (type, buttons) => ({ type, buttons, button: 'left', x: 160, y: 110, clickCount: 1 });
const press = edge('mousePressed', 1), release = edge('mouseReleased', 0);
const original = 'select:open,input:open';
const inverse = pickerCheck.replace(original, ':open:is(input,select)');
const is = pickerCheck.replace(original, ':is(select,input):open');
assert.notEqual(pickerCheck, inverse);

const onPress = colors === 'down';
function fixture(size, inputs, repeat, onPress) {
  document.body.innerHTML = '<div id="patch" style="position:fixed;top:8vh;left:10vw;width:32vw;height:48vh;background:#08f"></div>';
  const box = document.createElement('section');
  box.style = 'position:absolute;top:2000px;contain:strict;width:500px;height:400px;overflow:hidden';
  document.body.append(box);
  box.innerHTML = '<span>x</span>'.repeat(size) + '<input>'.repeat(inputs);
  let n = 0;
  window.events = [];
  for (const type of ['mousedown', 'mouseup', 'click']) {
    document.addEventListener(type, e => {
      window.events.push([type, e.buttons, e.isTrusted]);
      if (type !== (onPress ? 'mousedown' : 'click')) return;
      n++;
      const g = repeat ? (n % 2 ? 34 : 136) : n * 73 % 256;
      document.getElementById('patch').style.background = n % 2 ? 'rgb(255,' + g + ',0)' : 'rgb(0,' + g + ',255)';
    });
  }
}

// A page may open a picker from a different focused control. Check both
// queries before deliberately bypassing the guard on this disposable page.
async function checkGuard(client) {
  const evaluate = async expression => {
    const reply = await client.send('Runtime.evaluate', { expression, returnByValue: true, userGesture: true });
    assert(!reply.exceptionDetails, JSON.stringify(reply.exceptionDetails));
    return reply.result.value;
  };
  for (const target of ['day', 'choice']) {
    await evaluate(`
      document.body.innerHTML = '<button id="go">Open</button><button id="under">Other</button>' +
        '<input type="date" id="day"><select id="choice"><option>A</option><option>B</option></select>';
      window.hits = 0;
      under.onclick = () => hits++;
      go.onclick = () => ${target}.showPicker();
      go.focus();
      go.click();
    `);
    await sleep(100);
    assert.deepEqual(await evaluate('[document.activeElement.id, document.querySelector(":open")?.id, hits]'),
      ['go', target, 0]);
    assert.equal(await evaluate(pickerCheck), true);
    assert.equal(await evaluate(inverse), true);
    const x = await evaluate('under.getBoundingClientRect().x + 10');
    for (const params of [press, release]) await client.send(mouse, { ...params, x, y: 16 });
    assert.equal(await evaluate('hits'), 1);
    console.error(target, 'both checks caught picker, bypass activated other button');
  }
}

const userDataDir = mkdtempSync(join(tmpdir(), 'casty-latency-'));
let client, browser, stream, check;
try {
  browser = await launchChrome({ userDataDir, headlessShellPath: process.env.CASTY_TEST_HEADLESS_SHELL });
  ({ client } = await setupPage(browser, { width: 800, height: 600, zoom: 1 }));
  const evaluate = async expression => {
    const reply = await client.send('Runtime.evaluate', { expression, returnByValue: true });
    assert(!reply.exceptionDetails, JSON.stringify(reply.exceptionDetails));
    return reply.result.value;
  };
  if (process.env.CASTY_CHECK_GUARD === '1') await checkGuard(client);
  await evaluate(`(${fixture})(${+spans},${+fields},${colors === 'repeat'},${onPress})`);
  let arm, pick, down, up, early, input;
  let gate, unblock;
  const send = client._send.bind(client);
  client._send = (method, params, ...rest) => {
    if (method !== mouse) return send(method, params, ...rest);
    if (params.type === 'mouseReleased') early = !down;
    return send(method, params, ...rest).then(value => {
      if (params.type === 'mousePressed') down = now();
      else up = now();
      if ((arm === 'press' && down) || (arm === 'release' && up)) unblock();
      return value;
    });
  };
  stream = await startScreencast(client, {
    width: 800, height: 600, motion: true,
    onFrame: data => { check?.(data, now()); },
  });
  await sleep(300);
  const probe = client.nativePickerOpen.bind(client);
  client.nativePickerOpen = async () => {
    const start = now();
    if (arm === 'early') stream.noteMotion();
    let open = false;
    if (arm === 'inverse') open = await evaluate(inverse);
    else if (suite === 'query' && (arm === 'is' || arm === 'both')) open = await evaluate(is);
    else if (arm !== 'skip' && arm !== 'both') open = await probe();
    pick = now() - start;
    return open;
  };
  if (restart) {
    // Keep the stop and capture barrier intact. Only delay starting the
    // new stream, with a deadline in case the requested edge never arrives.
    const submit = client.send.bind(client);
    client.send = async (method, ...args) => {
      if (method === 'Page.startScreencast' && stream.motion && arm !== 'base') {
        if (suite === 'delay') await sleep(+arm);
        else if (arm === 'tick' || arm === 'twoTicks') await sleep(arm === 'tick' ? 1 : 2);
        else await Promise.race([gate, sleep(4)]);
      }
      return submit(method, ...args);
    };
  }
  if (suite === 'input' || restart || strategy) {
    const copy = client.takePageCopy.bind(client);
    client.takePageCopy = async () => arm === 'noCopy' ? null : copy();
    process.stdin.setRawMode = () => {};
    input = startInputHandling(client, 8, 16, 1, {}, () => {}, () => {
      if (arm !== 'afterUp' || up) return stream.forceCapture();
    }, () => {
      if (arm !== 'capture' && arm !== 'afterUp') return stream.noteMotion();
    }, { initiallyActive: true, streamingMotion: () => stream.motion });
  }
  for (let i = +rounds ? -5 : 0; i < 5 * rounds; i++) {
    const j = Math.max(i, 0), block = Math.floor(j / 5);
    arm = arms[(block + (block % 2 ? 4 - j % 5 : j % 5)) % 5];
    // Exercise the idle-to-motion switch without changing production timers.
    if (strategy || restart || process.env.CASTY_REDRAW_FIRST === '1') await stream.redraw();
    // Lead controls model a previous motion notification. Never delay
    // the user's click to get this head start.
    const lead = arm === 'lead8' ? 8 : arm === 'lead24' ? 24 : 0;
    await sleep(+gap + (block * 7 % 19) - 9 - lead);
    if (lead) {
      stream.noteMotion();
      await sleep(lead);
    }
    const n = i + 6, g = colors === 'repeat' ? (n % 2 ? 34 : 136) : n * 73 % 256;
    const expected = n % 2 ? [255, g, 0] : [0, g, 255];
    let accept, miss = 0;
    const image = new Promise(resolve => { accept = resolve; });
    check = (data, time) => {
      const rgb = decodePng(Buffer.from(data, 'base64')).px(160, 110);
      if (rgb.some((value, index) => value !== expected[index])) { miss++; return; }
      check = null;
      accept(time);
    };
    if (restart || strategy) {
      gate = new Promise(resolve => { unblock = resolve; });
      // Defer decoding so a stale first PNG cannot delay the next callback.
      const inspect = check;
      const deferred = check = (data, time) => setTimeout(() => {
        if (check === deferred) inspect(data, time);
      }, 75);
    }
    down = up = early = undefined;
    const moving = stream.motion, start = now();
    let origin = start, injected = start;
    if (input) {
      input.receive('\x1b[<0;20;9M');
      if (+hold) await sleep(+hold);
      injected = now();
      if (!onPress) origin = injected;
      input.receive('\x1b[<0;20;9m');
    } else {
      assert.equal(await client.nativePickerOpen(), false);
      stream.noteMotion();
      if (arm === 'pair' || arm === 'both') {
        // Same committed viewport for both edges. Never use for arbitrary pages.
        const task = client._viewportQueue.then(async () => {
          await client._viewportReset;
          return Promise.all([client._send(mouse, press, 10000), client._send(mouse, release, 10000)]);
        });
        client._viewportQueue = task.then(() => {}, () => {});
        await task;
      } else if (arm === 'queue') {
        await Promise.all([client.send(mouse, press), client.send(mouse, release)]);
      } else {
        await client.send(mouse, press);
        await client.send(mouse, release);
      }
    }
    const timer = setTimeout(() => accept(null), 1200);
    const frame = await image;
    clearTimeout(timer);
    assert(frame, 'missing marker for ' + arm);
    // The press can paint before release. Wait for the input queue to drain
    // without including this wait in the frame timestamp.
    for (let j = 0; !up && j < 100; j++) await sleep(2);
    assert.deepEqual(await evaluate('events.splice(0)'), [['mousedown', 1, true], ['mouseup', 0, true], ['click', 0, true]]);
    assert(up && down);
    if (i >= 0) console.error(JSON.stringify({ block, arm, moving, hold: injected - start,
      pick, down: down - start, ack: up - origin, frame: frame - origin, early: +early, miss }));
  }
} finally {
  if (stream) await stopScreencast(client, stream.cleanup);
  client?.close();
  if (browser && browser.proc.exitCode === null && !browser.proc.signalCode) {
    const done = once(browser.proc, 'exit');
    browser.proc.kill();
    await done;
  }
  rmSync(userDataDir, { recursive: true, maxRetries: 5 });
}

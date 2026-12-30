// Compare native caret coordinates and pending scroll watches on a disposable page.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchChrome } from '../../lib/chrome.js';
import { setupPage } from '../../lib/browser.js';
import { stats } from '../e2e/metrics.mjs';

const [base, trial = '.', count = '4'] = process.argv.slice(2);
const rounds = Number(count);
const headlessShellPath = process.env.CASTY_TEST_HEADLESS_SHELL;
assert(base && Number.isSafeInteger(rounds) && rounds > 0, 'Usage: node scripts/v8/caret.mjs BASE [TRIAL [PAIRS]]');
assert(headlessShellPath, 'Set CASTY_TEST_HEADLESS_SHELL to the Chrome Headless Shell executable');
const sources = await Promise.all([base, trial].map(async root =>
  (await import(pathToFileURL(resolve(root, 'lib/ime.js')))).nextCaret));

// Sent to Chrome. All controls and values here are synthetic.
async function boundaries(caret) {
  const result = [];
  for (const tag of ['input', 'textarea']) {
    const field = document.createElement(tag);
    document.body.replaceChildren(field);
    field.value = 'あb';
    field.focus({ preventScroll: true });
    for (const [x, y, w, h] of [
      [0, 0, 0, 0], [-8, 0, 8, 12], [0, -12, 8, 12], [-0.25, -0.25, 1, 1],
      [-8.5, 0, 8, 12], [0, -12.5, 8, 12], [innerWidth - 0.25, innerHeight - 0.25, 12, 12],
      [innerWidth, 0, 12, 12], [0, innerHeight, 12, 12], [-2, -2, 50, 50],
    ]) {
      field.style.cssText = 'position:fixed;resize:none;padding:0;border:0;' +
        `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
      result.push(caret(null));
    }
    field.style.cssText = 'position:fixed;left:-4px;top:-4px;width:50px;height:24px;padding:3px;border:2px solid';
    result.push(caret(null));
  }
  // A visible selection may escape an off-screen editable container.
  document.body.innerHTML = '<div contenteditable style="position:absolute;top:-500px">' +
    '<span style="position:fixed;left:30px;top:20px">abc</span></div>';
  document.querySelector('div').focus();
  getSelection().collapse(document.querySelector('span').firstChild, 1);
  result.push(caret(null));
  document.body.style.height = '3000px';
  document.body.innerHTML = '<input value="ABC" style="position:absolute;top:2000px;left:20px">';
  document.querySelector('input').focus({ preventScroll: true });
  const hidden = caret(null);
  const pending = caret(hidden);
  scrollTo(0, 1900);
  result.push(await pending, hidden);
  scrollTo(0, 0);
  return result;
}

async function scrollBatch(caret, n) {
  const field = document.activeElement;
  const start = caret(null);
  const pending = caret(start);
  for (let i = 0; i < n; i++) {
    window.dispatchEvent(new Event('scroll'));
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  field.style.top = '50px';
  window.dispatchEvent(new Event('scroll'));
  return [start, await pending];
}

const userDataDir = await mkdtemp(join(tmpdir(), 'casty-caret-'));
let browser, client;
try {
  browser = await launchChrome({ userDataDir, headlessShellPath });
  ({ client } = await setupPage(browser, { width: 1200, height: 800, zoom: 1 }));
  async function evaluate(expression) {
    const { result, exceptionDetails } = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    assert(!exceptionDetails, JSON.stringify(exceptionDetails));
    return result.value;
  }
  const points = [];
  for (const fn of sources) points.push(await evaluate(`(${boundaries})(${fn})`));
  assert.deepEqual(points[1], points[0]);
  assert.deepEqual(points[0].at(-1), [-1, -1]);
  for (const point of points[0].slice(-3, -1)) assert(point[0] >= 0 && point[1] >= 0);
  await client.send('Performance.enable');
  async function scriptTime() {
    const { metrics } = await client.send('Performance.getMetrics');
    return metrics.find(m => m.name === 'ScriptDuration').value;
  }
  const n = 60;
  for (const [tag, top, value, atEnd = false] of [
    ['input', 100, "'Hello world'"], ['input', -500, "'Hello world'"],
    ['textarea', 100, "'ab日\\n'.repeat(16384) + 'last'"],
    ['textarea', 100, "'ab日\\n'.repeat(16384) + 'last'", true],
    ['textarea', -500, "'abc\\n'.repeat(16384) + 'last'"], ['input', 2000, "'日'.repeat(16384)"],
  ]) {
    const samples = [[], []];
    let expected;
    for (let i = 0; i < rounds; i++) {
      for (const side of i % 2 ? [1, 0] : [0, 1]) {
        await evaluate(`(() => {
          const field = document.createElement('${tag}');
          document.body.replaceChildren(field);
          field.style.cssText = 'position:absolute;left:60px;width:500px;top:${top}px';
          field.focus({ preventScroll: true });
          field.value = ${value};
          if (field.tagName === 'TEXTAREA' && ${top} === 100) {
            field.wrap = 'off';
            field.setSelectionRange(field.value.length, field.value.length);
            field.scrollTop = ${atEnd} ? field.scrollHeight : 0;
          }
        })()`);
        const before = await scriptTime();
        const pair = await evaluate(`(${scrollBatch})(${sources[side]}, ${n})`);
        samples[side].push((await scriptTime() - before) * 1e6 / n);
        expected ??= pair;
        assert.deepEqual(pair, expected);
        assert.equal(pair[0][0] < 0, top !== 100);
        assert(pair[1][0] >= 0);
      }
    }
    console.log(JSON.stringify({ tag, top, atEnd, n, scriptUs: samples.map(list => stats(list).median), samples }));
  }
} finally {
  if (browser) {
    const exited = browser.proc.exitCode === null ? once(browser.proc, 'exit') : Promise.resolve();
    if (client) await client.send('Browser.close').catch(() => {});
    client?.close();
    browser.proc.kill();
    await exited;
  }
  await rm(userDataDir, { recursive: true, force: true });
}

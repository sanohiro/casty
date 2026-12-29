// Compare Alt+F through the CDP reply. Check the rendered overlays outside the timer.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchChrome } from '../../lib/chrome.js';
import { setupPage } from '../../lib/browser.js';
import { stats } from '../e2e/metrics.mjs';

const [base, trial = '.', count = '60'] = process.argv.slice(2);
const pairs = Number(count);
assert(base && Number.isSafeInteger(pairs) && pairs > 0, 'Usage: node scripts/v8/hints.mjs BASE [TRIAL [PAIRS]]');
const modes = await Promise.all([base, trial].map(async root => {
  const { HintMode } = await import(pathToFileURL(resolve(root, 'lib/hints.js')));
  return new HintMode();
}));
const userDataDir = await mkdtemp(join(tmpdir(), 'casty-hints-'));
let browser, client;
try {
  browser = await launchChrome({ userDataDir, headlessShellPath: process.env.CASTY_TEST_HEADLESS_SHELL });
  ({ client } = await setupPage(browser, { width: 1200, height: 800, zoom: 1 }));
  const screenshot = async () => (await client.send('Page.captureScreenshot', { format: 'png' })).data;
  for (const [visible, below] of [[1, 0], [60, 0], [300, 0], [60, 3000]]) {
    const { exceptionDetails } = await client.send('Runtime.evaluate', { expression: `
      document.body.innerHTML = '<style>body{margin:0}a{display:inline-block;width:50px;height:36px}div{position:absolute;top:2000px}</style>' +
        '<a href="#">a</a>'.repeat(${visible}) + '<div>' + '<a href="#">link</a>'.repeat(${below}) + '</div>';
      document.body.offsetHeight` });
    assert.equal(exceptionDetails, undefined);
    const times = [[], []];
    let expected;
    for (let i = -6; i < pairs; i++) {
      for (const side of i % 2 ? [1, 0] : [0, 1]) {
        const mode = modes[side];
        const start = performance.now();
        await mode.start(client);
        if (i >= 0) times[side].push(performance.now() - start);
        assert.equal(mode._hints.length, visible);
        if (i === -6) {
          const frames = [await screenshot()];
          if (visible > 1) {
            await mode.handleInput(mode._hints.at(-1).label[0]);
            frames.push(await screenshot());
          }
          expected ??= frames;
          assert(frames.every((frame, j) => frame === expected[j]), 'Hint screenshot mismatch');
        }
        await mode.cancel();
      }
    }
    const ms = times.map(values => stats(values).median);
    const wins = times[1].filter((v, i) => v < times[0][i]).length;
    const pngBytes = expected.map(frame => Buffer.byteLength(frame, 'base64'));
    console.log(JSON.stringify({ visible, below, pairs, ms, wins, pngBytes }));
  }
} finally {
  if (browser) {
    const exited = browser.proc.exitCode === null ? once(browser.proc, 'exit') : Promise.resolve();
    if (client) {
      await client.send('Browser.close').catch(() => {});
      client.close();
    }
    browser.proc.kill();
    await exited;
  }
  await rm(userDataDir, { recursive: true, force: true });
}

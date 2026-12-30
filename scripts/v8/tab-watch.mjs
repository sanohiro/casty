// Compare pending title changes, excluding page setup and the UI throttle.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchChrome } from '../../lib/chrome.js';
import { setupPage } from '../../lib/browser.js';
import { nextTabMetadata, watchTabMetadata } from '../../lib/tabbar.js';
import { stats } from '../e2e/metrics.mjs';

async function* direct(client) {
  let previous;
  for (;;) {
    const { result } = await client.send('Runtime.evaluate', {
      expression: `(${nextTabMetadata})(${JSON.stringify(previous)})`,
      awaitPromise: true, returnByValue: true,
    }, 0);
    previous = { ...previous, ...result.value };
    yield previous;
  }
}

const profile = await mkdtemp(join(tmpdir(), 'casty-title-'));
let browser, client;
try {
  browser = await launchChrome({ userDataDir: profile, headlessShellPath: process.env.CASTY_TEST_HEADLESS_SHELL });
  ({ client } = await setupPage(browser, { width: 800, height: 600, zoom: 1 }));
  const evaluate = expression => client.send('Runtime.evaluate', { expression, returnByValue: true });
  for (const size of [0, 38, 65536]) {
    const icon = size ? 'data:image/png;base64,'.padEnd(size, 'A') : '';
    await evaluate(`{ document.head.innerHTML = '<title>Initial</title>';
      const link = document.createElement('link');
      link.rel = 'icon'; link.href = ${JSON.stringify(icon)};
      if (link.getAttribute('href')) document.head.append(link); }`);
    for (const watch of [direct, watchTabMetadata, watchTabMetadata, direct]) {
      let bytes = 0;
      const reader = watch({
        send(method, params, timeout) {
          bytes += Buffer.byteLength(JSON.stringify({ method, params }));
          return client.send(method, params, timeout);
        },
      }, () => true);
      const first = await reader.next();
      assert.equal(first.value.icon, icon);
      const setup = bytes;
      const samples = [];
      const cpu = process.cpuUsage();
      for (let i = 0; i < 100; i++) {
        const start = performance.now();
        const next = reader.next();
        const edit = evaluate(`document.title = 'Title ${i}'`);
        const { value } = await next;
        await edit;
        samples.push((performance.now() - start) * 1000);
        assert.deepEqual(value, { title: 'Title ' + i, icon });
      }
      const { user, system } = process.cpuUsage(cpu);
      console.log(JSON.stringify({ size, mode: watch.name, setup, bytes: bytes - setup,
        cpuMs: (user + system) / 1000, us: stats(samples) }));
      await reader.return();
    }
  }
} finally {
  client?.close();
  if (browser?.proc.exitCode === null && !browser.proc.signalCode) {
    const exit = once(browser.proc, 'exit');
    browser.proc.kill();
    await exit;
  }
  await rm(profile, { recursive: true, force: true });
}

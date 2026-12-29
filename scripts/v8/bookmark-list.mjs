// Drive casty://bookmarks in Chrome using a separate profile and bookmark file.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const [root = '.', count = '1000', arg = '4', mode = 'filter'] = process.argv.slice(2);
const size = Number(count), verify = arg === '--verify', rounds = verify ? 1 : Number(arg);
assert(Number.isSafeInteger(size) && size >= 3 && Number.isSafeInteger(rounds) && rounds > 0);
assert(['filter', 'save'].includes(mode));
const cases = mode === 'save' ? ['edit', 'restore', 'add', 'remove'] :
  ['p', 'pa', 'page', 'page 1', 'page 10', 'missing', '日本語', '', 'Delete', 'Cancel'];

// Runs in Chrome. Exclude opening the form and changing its fields.
async function save(action) {
  const form = document.querySelector('#bookmark-form');
  const index = list.children.length >> 1;
  if (action === 'add') document.querySelector('#add').click();
  else if (action === 'remove') list.lastChild.querySelector('button:last-child').click();
  else list.children[index].querySelector('button').click();
  if (action !== 'remove') {
    if (action === 'add') form.elements.namedItem('name').value = 'Extra';
    form.elements.url.value = 'https://example.org/' + (action === 'restore' ? index : 'extra');
    form.elements.url.dispatchEvent(new Event('input', { bubbles: true }));
  }
  void document.body.offsetHeight;
  const status = document.querySelector('#status');
  const done = new Promise(resolve => {
    const observer = new MutationObserver(() => { observer.disconnect(); resolve(); });
    observer.observe(status, { childList: true });
  });
  const start = performance.now();
  if (action === 'remove') list.lastChild.querySelector('button').click();
  else form.querySelector('button.primary').click();
  await done;
  if (!/Bookmark (saved|deleted)/.test(status.textContent)) throw new Error(status.textContent);
  const height = document.body.offsetHeight;
  return { ms: performance.now() - start, rows: list.childElementCount, height };
}

const home = await mkdtemp(join(tmpdir(), 'casty-bookmark-list-'));
process.env.HOME = home;
const load = name => import(pathToFileURL(resolve(root, 'lib/' + name + '.js')));
let browser, client, pages;
try {
  const { launchChrome } = await load('chrome');
  const { setupPage } = await load('browser');
  const { createInternalPages } = await load('internal-pages');
  pages = createInternalPages({});
  const rows = Array.from({ length: size }, (_, i) => ({
    name: 'Page ' + i + (i % 13 ? '' : ' 日本語'), url: 'https://example.org/' + i,
  }));
  await mkdir(join(home, '.casty'));
  await writeFile(join(home, '.casty/bookmarks.json'), JSON.stringify(rows));
  browser = await launchChrome({ userDataDir: join(home, 'chrome'), headlessShellPath: process.env.CASTY_TEST_HEADLESS_SHELL });
  ({ client } = await setupPage(browser, { width: 1200, height: 800, zoom: 1 }));
  const evaluate = async expression => {
    const reply = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    assert.equal(reply.exceptionDetails, undefined);
    return reply.result.value;
  };
  await client.send('Performance.enable');
  await client.send('Page.navigate', { url: await pages.resolve('casty://bookmarks') });
  for (let i = 0; !await evaluate(`document.querySelector('#bookmarks')?.childElementCount === ${size}`); i++) {
    assert(i < 500, 'Timed out loading bookmark rows');
    await pause(20);
  }
  await evaluate(`window.field = document.querySelector('#filter');
    window.list = document.querySelector('#bookmarks');
    field.style.caretColor = 'transparent';
    document.body.offsetHeight`);
  const metrics = async () => Object.fromEntries((await client.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  const shot = async () => (await client.send('Page.captureScreenshot', { format: 'png' })).data;
  async function check() {
    const dom = await evaluate(`JSON.stringify([list.innerHTML, document.activeElement.outerHTML.slice(0, 250),
      document.querySelector('#empty').hidden, scrollY])`);
    // Equalize repaint regions before comparing antialiased button edges.
    await evaluate("document.body.style.visibility = 'hidden'");
    await shot();
    await evaluate("document.body.style.visibility = ''");
    return createHash('sha256').update(dom).update(await shot()).digest('hex');
  }
  for (let round = 0; round < rounds; round++) {
    for (const query of cases) {
      const before = await metrics();
      const result = await evaluate(mode === 'save' ? `(${save})(${JSON.stringify(query)})` : `(() => {
        const start = performance.now(), query = ${JSON.stringify(query)};
        if (query === 'Delete' || query === 'Cancel') list.children[2].querySelector('button:last-child').click();
        else {
          field.value = query;
          field.dispatchEvent(new Event('input'));
        }
        const height = document.body.offsetHeight;
        return { ms: performance.now() - start, rows: list.childElementCount, height };
      })()`);
      const after = await metrics();
      if (verify) console.log(JSON.stringify({ query, rows: result.rows, height: result.height, digest: await check() }));
      else console.log(JSON.stringify({ round, query, ...result, taskMs: 1000 * (after.TaskDuration - before.TaskDuration),
        layoutMs: 1000 * (after.LayoutDuration - before.LayoutDuration) }));
    }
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
  pages?.close();
  await rm(home, { recursive: true, force: true });
}

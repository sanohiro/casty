import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { CDPClient } from '../lib/cdp.js';
import { createInternalPages } from '../lib/internal-pages.js';
import { settingError, addressError, nameError } from '../lib/pages/validation.js';

test('management URLs and validation', async t => {
  const pages = createInternalPages({ clearCache: () => assert.fail('unexpected clear') });
  t.after(() => pages.close());
  assert.ok(nameError(' \n'));
  assert.ok(addressError('not a URL'));
  assert.ok(settingError('searchUrl', 'file:///search'));
  assert.ok(settingError('homeUrl', 'https:example.com'));
  assert.ok(settingError('language', 'bad language!'));
  assert.ok(settingError('unknown', true));
  assert.equal(settingError('language', 'ja-JP'), '');
  assert.equal(settingError('homeUrl', 'casty://settings'), '');
  const url = await pages.resolve('casty://BOOKMARKS/');
  assert.equal(pages.display(url), 'casty://bookmarks');
  assert.equal(await pages.resolve('https://example.com'), 'https://example.com');
  assert.equal((await fetch(new URL('/settings', url))).status, 404);
  assert.equal((await fetch(new URL('api/clear-cache', url), { method: 'POST' })).status, 403);
  assert.equal((await fetch(new URL('api/clear-cache', url), {
    method: 'POST', headers: { Origin: 'https://example.com', 'Content-Type': 'application/json' }, body: '{}',
  })).status, 403);
});

const shell = process.env.CASTY_TEST_HEADLESS_SHELL;
test('manage bookmarks, live settings and HTTP cache in Chrome', { skip: !shell, timeout: 35000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'casty-pages-'));
  const home = join(dir, '.casty');
  mkdirSync(home);
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const file = name => join(home, name + '.json');
  const read = name => JSON.parse(readFileSync(file(name), 'utf8'));
  let hits = 0;
  const site = createServer((req, res) => {
    if (req.url === '/asset') {
      res.writeHead(200, { 'Cache-Control': 'public,max-age=3600' });
      res.end(String(++hits));
    } else res.end('<title>Example</title>');
  }).listen(0, '127.0.0.1');
  await once(site, 'listening');
  t.after(() => { site.closeAllConnections(); site.close(); });
  const base = 'http://127.0.0.1:' + site.address().port;
  writeFileSync(file('bookmarks'), JSON.stringify({ Example: base }));
  writeFileSync(file('config'), JSON.stringify({ custom: 'preserved', homeUrl: base }));

  const cli = spawn(process.execPath, ['--input-type=module', '-e',
    "process.stdin.setRawMode = () => {}; process.argv.splice(1, 0, 'bin/casty.js'); await import('./bin/casty.js')",
    '--', '--headless-shell', shell, 'casty://bookmarks'], {
    env: { ...process.env, HOME: dir, TMUX: '', TERM_PROGRAM: 'bcon', CASTY_TRANSPORT: 'inline' }, stdio: 'pipe',
  });
  const exited = once(cli, 'exit');
  t.after(async () => { if (cli.exitCode === null) cli.kill(); await exited; });
  let output = '';
  cli.stdout.setEncoding('utf8').on('data', chunk => { output = (output + chunk).slice(-500000); });
  cli.stderr.resume();
  async function until(fn, label) {
    const end = Date.now() + 5000;
    let last;
    while (Date.now() < end) {
      try { const value = await fn(); if (value) return value; } catch (err) { last = err; }
      await sleep(25);
    }
    throw new Error('Timed out waiting for ' + label, { cause: last });
  }
  const port = await until(() => readFileSync(join(home, 'profile/DevToolsActivePort'), 'utf8').split('\n')[0], 'Chrome');
  const target = await until(async () => (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json())
    .find(item => item.url.endsWith('/bookmarks')), 'bookmarks target');
  const client = new CDPClient();
  await client.connect(target.webSocketDebuggerUrl);
  t.after(() => client.close());
  async function js(expression) {
    const { result, exceptionDetails } = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(result.description);
    return result.value;
  }
  const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const fill = (selector, value) => js(`(() => {const el=document.querySelector(${JSON.stringify(selector)}); el.value=${JSON.stringify(value)}; el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const address = url => cli.stdin.write('\x1bl' + url + '\r');
  const page = name => until(() => js(`document.title === ${JSON.stringify(name)}`), name);
  const pathIs = path => until(() => js(`location.pathname === ${JSON.stringify(path)}`), path);
  const disabled = selector => js(`document.querySelector(${JSON.stringify(selector)}).disabled`);
  const focused = selector => until(() => js(`document.activeElement.matches(${JSON.stringify(selector)})`), 'focus on ' + selector);

  await until(() => js("document.querySelector('.bookmark strong')?.textContent === 'Example'"), 'legacy bookmark');
  await until(() => output.includes('casty://bookmarks'), 'friendly address');
  await click('.bookmark .address');
  await until(() => js(`location.href === ${JSON.stringify(base + '/')}`), 'bookmark destination');
  address('/b');
  await until(() => js("!!document.querySelector('.bookmark')"), 'return to bookmarks');
  await click('[aria-label="Edit Example"]');
  await focused('[name=name]');
  await fill('[name=name]', 'Discarded');
  cli.stdin.write('\x1b');
  await focused('[aria-label="Edit Example"]');
  assert.deepEqual(read('bookmarks'), { Example: base });
  await click('#add');
  await fill('[name=name]', '日本語');
  await fill('[name=url]', 'not a URL');
  assert.equal(await js("document.querySelector('#bookmark-form').checkValidity()"), false);
  assert.equal(await js("document.querySelector('[name=url]').getAttribute('aria-invalid')"), 'true');
  assert.ok(await js("document.querySelector('[name=url] + .field-error').textContent"));
  assert.equal(await disabled('#bookmark-form .primary'), true);
  assert.equal(await js("document.querySelector('dialog')"), null);
  await fill('[name=url]', base + '/saved');
  assert.equal(await disabled('#bookmark-form .primary'), false);
  await click('#bookmark-form button.primary');
  await until(() => read('bookmarks')['日本語'] === base + '/saved', 'saved bookmark');
  await fill('#filter', '日本語');
  assert.equal(await js("document.querySelectorAll('li').length"), 1);
  await click('.row-actions button');
  await fill('[name=name]', 'Renamed');
  await click('#bookmark-form button.primary');
  await until(() => read('bookmarks').Renamed, 'renamed bookmark');
  await fill('#filter', 'Renamed');
  await click('.row-actions button:last-child');
  await focused('[aria-label="Confirm deletion of Renamed"]');
  cli.stdin.write('\x1b');
  await focused('[aria-label="Delete Renamed"]');
  assert.equal(read('bookmarks').Renamed, base + '/saved');
  await click('.row-actions button:last-child');
  await focused('[aria-label="Confirm deletion of Renamed"]');
  cli.stdin.write('\r');
  await until(() => !read('bookmarks').Renamed, 'removed bookmark');

  await click('nav a[href=settings]');
  await page('Settings');
  await until(() => js("document.querySelector('[name=homeUrl]').value !== ''"), 'settings loaded');
  const rejected = await js(`(async () => {
    const { version } = await (await fetch('api/settings')).json();
    const r = await fetch('api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version, changes: { language: 'invalid language' } }) });
    return [r.status, (await r.json()).field];
  })()`);
  assert.deepEqual(rejected, [400, 'language']);
  await fill('[name=homeUrl]', 'casty://bookmarks');
  await fill('[name=searchUrl]', 'file:///search');
  assert.ok(await js("document.querySelector('#searchUrl-error').textContent"));
  assert.equal(await disabled('#save'), true);
  await fill('[name=searchUrl]', base + '/search?q=');
  await click('summary');
  await fill('[name=language]', 'not a language tag');
  assert.equal(await disabled('#save'), true);
  await fill('[name=language]', 'en-US');
  await fill('[name=headlessShellPath]', join(dir, 'missing-executable'));
  await click('#save');
  await until(() => js("document.querySelector('#headlessShellPath-error').textContent.includes('executable')"), 'executable error');
  assert.equal(await disabled('#save'), true);
  assert.deepEqual(read('config'), { custom: 'preserved', homeUrl: base });
  await fill('[name=headlessShellPath]', '');
  assert.equal(await disabled('#save'), false);
  await click('#save');
  await until(() => read('config').homeUrl === 'casty://bookmarks', 'settings saved');
  assert.equal(read('config').custom, 'preserved');

  const tabs = async () => (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).filter(tab => tab.type === 'page');
  cli.stdin.write('\x14');
  await until(async () => (await tabs()).some(tab => tab.id !== target.id && tab.url.endsWith('/bookmarks')), 'new tab with saved home');
  cli.stdin.write('\x17');
  await until(async () => (await tabs()).length === 1, 'return to settings tab');
  address('two words');
  await pathIs('/search');
  assert.equal(await js('location.search'), '?q=two%20words');
  await js('history.back()');
  await page('Settings');
  await js('history.forward()');
  await pathIs('/search');
  address('/b Example');
  await pathIs('/');
  await js("document.cookie='signed=1;path=/'; localStorage.setItem('kept','yes')");
  await js("caches.open('kept').then(c=>c.put('/offline',new Response('offline')))");
  const stored = write => js(`new Promise((resolve, reject) => {
    const req = indexedDB.open('kept', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('values');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result, tx = db.transaction('values', '${write ? 'readwrite' : 'readonly'}');
      const operation = tx.objectStore('values').${write ? "put('saved', 'key')" : "get('key')"};
      tx.oncomplete = () => { db.close(); resolve(operation.result); };
      tx.onerror = () => reject(tx.error);
    };
  })`);
  await stored(true);
  const asset = () => js("fetch('/asset').then(r=>r.text())");
  assert.equal(await asset(), '1');
  assert.equal(await asset(), '1');
  address('casty://settings');
  await page('Settings');
  await click('#clear');
  await focused('#confirm-clear');
  cli.stdin.write('\x1b');
  await focused('#clear');
  cli.stdin.write('\r');
  await focused('#confirm-clear');
  cli.stdin.write('\t');
  await focused('#cancel-clear');
  cli.stdin.write('\x1b[Z');
  await focused('#confirm-clear');
  cli.stdin.write('\t');
  await focused('#cancel-clear');
  cli.stdin.write('\r');
  await focused('#clear');
  address('/b Example');
  await pathIs('/');
  assert.equal(await asset(), '1');
  address('casty://settings');
  await page('Settings');
  await click('#clear');
  await focused('#confirm-clear');
  cli.stdin.write('\r');
  await until(() => js("document.querySelector('#cache-status').textContent.includes('cleared')"), 'cache cleared');
  address('/b Example');
  await pathIs('/');
  assert.equal(await asset(), '2');
  assert.equal(await js('document.cookie'), 'signed=1');
  assert.equal(await js("localStorage.getItem('kept')"), 'yes');
  assert.equal(await stored(false), 'saved');
  assert.equal(await js("caches.open('kept').then(c=>c.match('/offline')).then(r=>r.text())"), 'offline');

  address('casty://settings');
  await page('Settings');
  await until(async () => !(await disabled('#defaults')), 'settings ready');
  await click('#defaults');
  assert.equal(await js("document.querySelector('[name=homeUrl]').value"), 'https://github.com/sanohiro/casty');
  assert.equal(read('config').homeUrl, 'casty://bookmarks');
  await click('#save');
  await until(() => Object.keys(read('config')).length === 1, 'defaults saved');
  assert.deepEqual(read('config'), { custom: 'preserved' });
  assert.deepEqual(read('bookmarks'), { Example: base });
  address('/b');
  await page('Bookmarks');
  await until(() => js("!document.querySelector('#add').disabled"), 'bookmarks reloaded');
  writeFileSync(file('bookmarks'), JSON.stringify([{ name: 'From editor', url: base, tag: 'keep' }]));
  await click('#add');
  await fill('[name=name]', 'Stale');
  await fill('[name=url]', base);
  await click('#bookmark-form button.primary');
  await until(() => js("document.querySelector('#status').textContent.includes('changed')"), 'concurrent edit');
  assert.equal(await disabled('#bookmark-form .primary'), true);
  assert.equal(read('bookmarks')[0].tag, 'keep');
  assert.equal(read('bookmarks').length, 1);
  await click('#status button');
  await until(() => js("document.querySelector('button[aria-label=\"Edit From editor\"]') !== null"), 'reload bookmarks');
  await click('[aria-label="Edit From editor"]');
  await fill('[name=name]', 'Edited');
  await click('#bookmark-form .primary');
  await until(() => read('bookmarks')[0].name === 'Edited', 'array edit');
  assert.deepEqual(read('bookmarks'), [{ name: 'Edited', url: base, tag: 'keep' }]);
  await until(() => js("document.querySelector('.bookmark strong')?.textContent === 'Edited'"), 'updated row');
  await click('[aria-label="Edit Edited"]');
  await fill('[name=url]', 'about:blank');
  await click('#bookmark-form .primary');
  await until(() => js("document.querySelector('.bookmark')?.title === 'about:blank'"), 'local bookmark ready');
  await click('.bookmark');
  await until(() => js("location.href === 'about:blank'"), 'local bookmark opened');
  cli.stdin.write('\x11');
  assert.equal((await exited)[0], 0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { CDPClient } from '../lib/cdp.js';
import { createInternalPages } from '../lib/internal-pages.js';
import { settingError, addressError, nameError } from '../lib/pages/validation.js';

async function until(fn, label) {
  const end = Date.now() + 5000;
  let last;
  while (Date.now() < end) {
    try { const value = await fn(); if (value) return value; } catch (err) { last = err; }
    await sleep(25);
  }
  throw new Error('Timed out waiting for ' + label, { cause: last });
}

function launchCLI(home, url, ssh = false) {
  return spawn(process.execPath, ['--input-type=module', '-e',
    "process.stdin.setRawMode = () => {}; process.argv.splice(1, 0, 'bin/casty.js'); await import('./bin/casty.js')",
    '--', '--headless-shell', shell, url], {
    env: { ...process.env, HOME: home, TMUX: '', ZELLIJ: '', HERDR_PANE_ID: '', TERM_PROGRAM: 'bcon', CASTY_TRANSPORT: 'inline',
      SSH_TTY: '', SSH_CLIENT: '', SSH_CONNECTION: ssh ? '192.0.2.1 54321 192.0.2.2 22' : '' }, stdio: 'pipe',
  });
}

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
  assert.equal(settingError('scrollStep', 'line'), '');
  assert.ok(settingError('scrollStep', 17));
  assert.equal(settingError('adaptiveResolution', false), '');
  assert.ok(settingError('adaptiveResolution', 'false'));
  for (const layer of ['auto', 'normal', 'background', 'native']) assert.equal(settingError('imageLayer', layer), '');
  assert.ok(settingError('imageLayer', 'inline'));
  assert.equal(settingError('homeUrl', 'casty://settings'), '');
  const url = await pages.resolve('casty://BOOKMARKS/');
  assert.equal(pages.display(url), 'casty://bookmarks');
  assert.equal(await pages.resolve('https://example.com'), 'https://example.com');
  assert.equal((await fetch(new URL('/settings', url))).status, 404);
  const clearSite = (origin, site) => fetch(new URL('api/clear-site', url), {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ origin: site, cookies: true, storage: true }),
  });
  assert.equal((await clearSite('https://example.com', 'https://site.test')).status, 403);
  for (const site of ['file:///tmp', 'https://x.test/path', 'https://user@x.test', 'https://.demo.test', '*', 'null'])
    assert.equal((await clearSite(new URL(url).origin, site)).status, 400);
  for (const route of ['recent-sites', 'cookie-sites', 'clear-cookies']) {
    const endpoint = new URL('api/' + route, url);
    assert.equal((await fetch(endpoint)).status, 405);
    assert.equal((await fetch(endpoint, {
      method: 'POST', headers: { Origin: 'https://example.com', 'Content-Type': 'application/json' }, body: '{}',
    })).status, 403);
  }
  assert.equal((await fetch(new URL('api/clear-cache', url), { method: 'POST' })).status, 403);
  assert.equal((await fetch(new URL('api/clear-cache', url), {
    method: 'POST', headers: { Origin: 'https://example.com', 'Content-Type': 'application/json' }, body: '{}',
  })).status, 403);
});

test('cookie controls expose counts only and recheck the selected domain before deleting', async t => {
  const cookies = [
    { name: 'session', value: 'private', path: '/signin', domain: 'demo.test' },
    { name: 'id', value: 'private', path: '/', domain: '.demo.test', partitionKeyOpaque: true },
  ];
  let active = true;
  const calls = [];
  const client = { async send(method, params) {
    calls.push([method, params]);
    if (method === 'Storage.getCookies') return { cookies };
  } };
  const pages = createInternalPages({ getSettingsClient() {
    if (!active) throw new Error('Settings closed');
    return client;
  } });
  t.after(() => pages.close());
  const url = new URL(await pages.resolve('casty://settings'));
  const post = (route, edit = {}) => fetch(new URL('api/' + route, url), {
    method: 'POST', headers: { Origin: url.origin, 'Content-Type': 'application/json' }, body: JSON.stringify(edit),
  });
  await fetch(url);
  assert.equal(calls.length, 0);
  assert.deepEqual(await (await post('cookie-sites')).json(), [
    { domain: 'demo.test', count: 1 }, { domain: '.demo.test', count: 1 },
  ]);
  assert.equal((await post('clear-cookies', { domain: '', count: 0 })).status, 400);
  for (const edit of [{ domain: 'demo.test', count: 2 }, { domain: '*', count: 1 }, { domain: '.demo.test', count: 1 }])
    assert.equal((await post('clear-cookies', edit)).status, 409);
  active = false;
  assert.equal((await post('cookie-sites')).status, 500);
  assert.equal((await post('clear-cookies', { domain: 'demo.test', count: 1 })).status, 500);
  assert.ok(calls.every(([method]) => method === 'Storage.getCookies'));
});

const shell = process.env.CASTY_TEST_HEADLESS_SHELL;
test('manage bookmarks, live settings and HTTP cache in Chrome', { skip: !shell, timeout: 35000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'casty-pages-'));
  const home = join(dir, '.casty');
  mkdirSync(home);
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
  const base = 'http://127.0.0.1:' + site.address().port;
  writeFileSync(file('bookmarks'), JSON.stringify({ Example: base }));
  const initialConfig = { custom: 'preserved', homeUrl: base, language: 'en-US' };
  writeFileSync(file('config'), JSON.stringify(initialConfig));

  const cli = launchCLI(dir, 'casty://bookmarks');
  const exited = once(cli, 'exit');
  t.after(async () => {
    if (cli.exitCode === null && !cli.signalCode) cli.kill();
    await exited;
    site.closeAllConnections();
    site.close();
    rmSync(dir, { force: true, recursive: true });
  });
  let output = '';
  cli.stdout.setEncoding('utf8').on('data', chunk => { output = (output + chunk).slice(-500000); });
  cli.stderr.resume();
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
  const page = name => until(() => js(`document.title === ${JSON.stringify(name)} && document.readyState === 'complete'`), name);
  const pathIs = path => until(() => js(`location.pathname === ${JSON.stringify(path)}`), path);
  const disabled = selector => js(`document.querySelector(${JSON.stringify(selector)}).disabled`);
  const focused = selector => until(() => js(`document.activeElement.matches(${JSON.stringify(selector)})`), 'focus on ' + selector);

  await until(() => js("document.querySelector('.bookmark strong')?.textContent === 'Example'"), 'legacy bookmark');
  await until(() => output.includes('casty://bookmarks'), 'friendly address');
  const originalWidth = await js('innerWidth');
  address('/zoom 125');
  await until(() => js('innerWidth === ' + Math.round(originalWidth / 1.25)), 'page zoom');
  address('/zoom reset');
  await until(() => js('innerWidth === ' + originalWidth), 'page zoom reset');
  cli.stdin.write('\x1b[?997;');
  await sleep(10);
  cli.stdin.write('1n');
  await until(() => js('matchMedia("(prefers-color-scheme: dark)").matches'), 'live dark scheme');
  cli.stdin.write('\x1b[?997;2n');
  await until(() => js('matchMedia("(prefers-color-scheme: light)").matches'), 'live light scheme');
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
  await js("window.exampleLink = document.querySelector('.bookmark'); true");
  await click('#add');
  await fill('[name=name]', '日本語');
  await fill('[name=url]', 'not a URL');
  assert.equal(await js("document.querySelector('#bookmark-form').checkValidity()"), false);
  assert.equal(await js("document.querySelector('[name=url]').getAttribute('aria-invalid')"), 'true');
  assert.ok(await js("document.querySelector('[name=url] + .field-error').textContent"));
  assert.equal(await disabled('#bookmark-form .primary'), true);
  assert.equal(await js("document.querySelector('dialog')"), null);
  await fill('[name=url]', base + '/saved');
  await fill('[name=name]', '  Example ');
  assert.equal(await disabled('#bookmark-form .primary'), true);
  assert.match(await js("document.querySelector('#name-error').textContent"), /already exists/);
  await fill('[name=name]', '  日本語  ');
  assert.equal(await disabled('#bookmark-form .primary'), false);
  await click('#bookmark-form button.primary');
  await until(() => js("document.querySelector('#bookmark-form').hidden"), 'saved bookmark');
  assert.equal(read('bookmarks')['日本語'], base + '/saved');
  assert.equal(await js("window.exampleLink === document.querySelector('.bookmark')"), true);
  const labels = () => js("Array.from(document.querySelectorAll('.bookmark strong'), el => el.textContent)");
  assert.deepEqual(await labels(), ['Example', '日本語']);
  // Matching rows stay attached when typing, clearing and switching delete prompts.
  await js(`(() => {
    const list = document.querySelector('#bookmarks'), kept = list.lastChild;
    window.removed = false;
    new MutationObserver(records => {
      if (records.some(record => [...record.removedNodes].includes(kept))) window.removed = true;
    }).observe(list, { childList: true });
  })()`);
  await fill('#filter', '日本');
  assert.deepEqual(await labels(), ['日本語']);
  await fill('#filter', '');
  await click('[aria-label="Delete Example"]');
  await focused('[aria-label="Confirm deletion of Example"]');
  await click('[aria-label="Cancel deletion"]');
  assert.deepEqual(await labels(), ['Example', '日本語']);
  assert.equal(await js('window.removed'), false);
  await fill('#filter', 'no-match');
  assert.deepEqual(await labels(), []);
  assert.equal(await js("document.querySelector('#empty').hidden"), false);
  await fill('#filter', '日本語');
  assert.equal(await js("document.querySelectorAll('li').length"), 1);
  await click('.row-actions button');
  await fill('[name=name]', 'Renamed');
  await click('#bookmark-form button.primary');
  await until(() => js("document.querySelector('#bookmark-form').hidden"), 'renamed bookmark');
  assert.equal(read('bookmarks').Renamed, base + '/saved');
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
  assert.equal(await js("document.querySelector('details').open"), false);
  await fill('[name=language]', 'not a language tag');
  assert.equal(await disabled('#save'), true);
  await fill('[name=language]', 'ja-JP');
  await js('document.forms.settings.language.focus()');
  await focused('[name=language]');
  cli.stdin.write('\t');
  await focused('[name=media]');
  cli.stdin.write(' ');
  await until(() => js('document.forms.settings.media.checked'), 'toggle media with the keyboard');
  await click('summary');
  const adaptive = 'document.forms.settings.adaptiveResolution.checked';
  assert.equal(await js(adaptive), true);
  assert.equal(await js('document.forms.settings.imageLayer.checked'), false);
  await click('[name=imageLayer]');
  await fill('[name=appearance]', 'dark');
  await click('[name=adaptiveResolution]');
  assert.equal(await js('document.forms.settings.minimizeBackgroundTabs.checked'), false);
  await click('[name=minimizeBackgroundTabs]');
  await fill('[name=headlessShellPath]', join(dir, 'missing-executable'));
  await click('#save');
  await until(() => js("document.querySelector('#headlessShellPath-error').textContent.includes('executable')"), 'executable error');
  assert.equal(await disabled('#save'), true);
  assert.deepEqual(read('config'), initialConfig);
  await fill('[name=headlessShellPath]', '');
  assert.equal(await disabled('#save'), false);
  await click('#save');
  await until(() => read('config').homeUrl === 'casty://bookmarks', 'settings saved');
  assert.equal(read('config').custom, 'preserved');
  assert.equal(read('config').language, 'ja-JP');
  assert.equal(read('config').media, true);
  assert.equal(read('config').appearance, 'dark');
  assert.equal(read('config').imageLayer, 'auto');
  assert.equal(read('config').adaptiveResolution, false);
  assert.equal(read('config').minimizeBackgroundTabs, true);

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
  await click('#show-sites');
  await focused('#site-url');
  await until(() => js("!!document.querySelector('#site-options button')"), 'recent sites');
  await fill('#site-url', 'not-a-match');
  assert.equal(await js("document.querySelector('#site-options button:not([hidden])')"), null);
  await fill('#site-url', '127.0.0.1');
  assert.deepEqual(await js("Array.from(document.querySelectorAll('#site-options button:not([hidden])'), el=>el.textContent)"), [base]);
  await click('#site-options button:not([hidden])');
  assert.equal(await js("document.querySelector('#site-url').value"), base);
  assert.equal(await js("document.querySelector('#site-confirm').hidden"), true);
  await click('#show-sites');
  cli.stdin.write('\x1b');
  await until(() => js("document.querySelector('#recent-sites').hidden"), 'dismiss recent sites');
  const preview = () => js("['storage-target', 'cookie-target'].map(id => document.getElementById(id).textContent)");
  assert.deepEqual(await preview(), [base, '127.0.0.1']);
  await fill('#site-url', 'https://www.demo.test:8080/page?q=test');
  assert.deepEqual(await preview(), ['https://www.demo.test:8080', 'www.demo.test']);
  await fill('#site-url', 'https://user:pass@demo.test');
  assert.deepEqual(await preview(), ['this site', 'this host']);
  await fill('#site-url', base + '/example?ignored');
  await click('#review-site');
  await focused('#cancel-site');
  assert.ok((await js("document.querySelector('#site-summary').textContent")).includes(base + '?'));
  cli.stdin.write('\x1b');
  await focused('#site-url');
  await js("localStorage.setItem('untouched', 'other port')");
  await click('#review-site');
  await click('#confirm-site');
  await until(() => js("document.querySelector('#site-status').textContent.includes('Cleared')"), 'site cleared');
  assert.equal(await js("localStorage.getItem('untouched')"), 'other port');
  address('/b Example');
  await pathIs('/');
  assert.equal(await js('document.cookie'), 'signed=1');
  assert.equal(await js("localStorage.getItem('kept')"), null);
  assert.equal(await js("caches.has('kept')"), false);
  assert.equal(await js("indexedDB.databases().then(list=>list.length)"), 0);
  await js("localStorage.setItem('keep-after-logout', 'yes')");
  address('casty://settings');
  await page('Settings');
  await fill('#site-url', base);
  await click('#site-storage');
  await click('#site-cookies');
  await click('#review-site');
  assert.match(await js("document.querySelector('#site-summary').textContent"), /all ports/);
  await click('#confirm-site');
  await until(() => js("document.querySelector('#site-status').textContent.includes('Cleared')"), 'cookies cleared');
  assert.equal(await js('document.cookie'), '');
  address('/b Example');
  await pathIs('/');
  assert.equal(await js("localStorage.getItem('keep-after-logout')"), 'yes');
  address('casty://settings');
  await page('Settings');
  assert.equal(await js("localStorage.getItem('untouched')"), 'other port');
  const putCookie = (domain, extra) => client.send('Network.setCookie', {
    domain, name: 'session', value: 'secret', httpOnly: true, path: '/', ...extra,
  });
  const domains = async () => (await client.send('Storage.getCookies')).cookies.map(c => c.domain).sort();
  for (const domain of ['demo.test', '.demo.test', 'a.demo.test', 'other.test']) await putCookie(domain);
  await putCookie('.demo.test', { path: '/account' });
  await putCookie('.demo.test', { secure: true, partitionKey: { topLevelSite: 'https://other.test', hasCrossSiteAncestor: true } });
  await putCookie('demo.test', { secure: true, partitionKey: { topLevelSite: 'https://other.test', hasCrossSiteAncestor: true } });
  await fill('#site-url', 'https://demo.test:4000');
  await click('#site-cookies');
  await click('#site-storage');
  await click('#review-site');
  const hostScope = 'cookies for demo.test only (all ports)';
  assert.equal(await js("document.querySelector('#site-summary').textContent"),
    'Delete ' + hostScope + '? You may lose work or be signed out.');
  await click('#confirm-site');
  await until(() => js("document.querySelector('#site-status').textContent.includes('Cleared')"), 'all host cookies cleared');
  assert.equal(await js("document.querySelector('#site-status').textContent"), 'Cleared ' + hostScope + '.');
  assert.deepEqual(await domains(), ['.demo.test', '.demo.test', '.demo.test', 'a.demo.test', 'other.test']);
  await putCookie('demo.test');
  const rows = () => js("Array.from(document.querySelectorAll('#cookie-list li:not([hidden]) strong'), el => el.textContent)");
  const cookieStatus = () => js("document.querySelector('#cookie-status').textContent");
  await click('#cookie-sites summary');
  await focused('#cookie-filter');
  await until(async () => (await rows()).length === 4, 'cookie domains');
  await fill('#cookie-filter', 'missing');
  assert.match(await cookieStatus(), /No matching/);
  await fill('#cookie-filter', ' DEMO ');
  const sharedScope = 'demo.test (shared with subdomains)';
  assert.deepEqual(await rows(), ['a.demo.test only', 'demo.test only', sharedScope]);
  assert.doesNotMatch(await js("document.querySelector('#cookie-list').textContent"), /secret|session|account/);
  const shared = '[aria-label="Delete cookies for ' + sharedScope + '"]';
  await click(shared);
  await focused('#cancel-cookies');
  assert.equal(await js("document.querySelector('#cookie-summary').textContent"), 'Delete 3 cookies for ' + sharedScope + '?');
  cli.stdin.write('\x1b');
  await focused(shared);
  assert.equal((await domains()).length, 6);
  await click(shared);
  await putCookie('.demo.test', { path: '/new' });
  await click('#confirm-cookies');
  await until(async () => (await cookieStatus()).includes('changed'), 'stale cookie count');
  assert.equal((await domains()).length, 7);
  await click('#refresh-cookies');
  await until(async () => (await rows()).length === 3, 'refreshed cookie domains');
  await click(shared);
  await click('#confirm-cookies');
  await until(async () => (await cookieStatus()).includes('Deleted'), 'shared cookies deleted');
  assert.equal(await cookieStatus(), 'Deleted cookies for ' + sharedScope + '.');
  assert.deepEqual(await domains(), ['a.demo.test', 'demo.test', 'other.test']);
  assert.deepEqual(await rows(), ['a.demo.test only', 'demo.test only']);
  await click('[aria-label="Delete cookies for demo.test only"]');
  await click('#confirm-cookies');
  await until(async () => (await rows()).length === 1, 'host-only cookies deleted');
  assert.deepEqual(await domains(), ['a.demo.test', 'other.test']);
  await click('#cookie-sites summary');
  await until(async () => !(await rows()).length, 'cookie list dismissed');
  assert.equal(await js("document.querySelector('#cookie-filter').value"), '');
  await until(async () => !(await disabled('#defaults')), 'settings ready');
  assert.equal(await js(adaptive), false);
  await click('#defaults');
  assert.equal(await js(adaptive), true);
  assert.equal(await js("document.querySelector('[name=homeUrl]').value"), 'https://github.com/sanohiro/casty');
  assert.equal(read('config').homeUrl, 'casty://bookmarks');
  await click('#save');
  await until(() => Object.keys(read('config')).length === 1, 'defaults saved');
  assert.deepEqual(read('config'), { custom: 'preserved' });
  assert.deepEqual(read('bookmarks'), { Example: base });
  address('/b');
  await page('Bookmarks');
  await until(() => js("!document.querySelector('#add').disabled"), 'bookmarks reloaded');
  // A conflict must disable the cached Example row even while filtered out.
  assert.deepEqual(await labels(), ['Example']);
  await fill('#filter', 'absent');
  assert.deepEqual(await labels(), []);
  writeFileSync(file('bookmarks'), JSON.stringify([{ name: 'From editor', url: base, tag: 'keep' }]));
  await click('#add');
  await fill('[name=name]', 'Stale');
  await fill('[name=url]', base);
  await click('#bookmark-form button.primary');
  await until(() => js("document.querySelector('#status').textContent.includes('changed')"), 'concurrent edit');
  assert.equal(await disabled('#bookmark-form .primary'), true);
  assert.equal(read('bookmarks')[0].tag, 'keep');
  assert.equal(read('bookmarks').length, 1);
  await fill('#filter', '');
  assert.deepEqual(await labels(), ['Example']);
  assert.equal(await js("document.querySelectorAll('.row-actions button:enabled').length"), 0);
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
  address('/bookmark');
  await until(() => output.includes('Open a web page or file first'), 'reject blank tab');
  output = '';
  address(base + '/new');
  await page('Example');
  // The test's CDP socket can see the title before the CLI has received it.
  await until(() => output.includes('\x1b]2;Example | casty\x1b\\'), 'current tab title');
  writeFileSync(file('bookmarks'), JSON.stringify({ Example: base }));
  address('/bookmark');
  await until(() => read('bookmarks')['Example (2)'] === base + '/new', 'bookmark current tab');
  address('/bookmark');
  await until(() => output.includes('Already bookmarked'), 'skip duplicate URL');
  assert.deepEqual(read('bookmarks'), { Example: base, 'Example (2)': base + '/new' });
  assert.equal(await js('location.href'), base + '/new');
  writeFileSync(file('bookmarks'), '[]');
  address('/bookmark');
  await until(() => read('bookmarks').length === 1, 'array bookmark');
  assert.deepEqual(read('bookmarks'), [{ name: 'Example', url: base + '/new' }]);

  // Identical display values do not identify an array entry after indices shift.
  const copies = Array.from({ length: 4 }, (_, index) => ({ name: 'Example', url: base, index }));
  writeFileSync(file('bookmarks'), JSON.stringify(copies));
  address('/b');
  await page('Bookmarks');
  await until(async () => (await labels()).length === 4, 'reload duplicate bookmarks');
  await click('#bookmarks li:nth-child(3) button');
  await click('#bookmarks li:first-child button:last-child');
  await click('#bookmarks li:first-child button');
  await until(async () => (await labels()).length === 3, 'delete before edited row');
  await click('#cancel-edit');
  await focused('#add');
  assert.deepEqual(read('bookmarks'), copies.slice(1));

  cli.stdin.write('\x11');
  assert.equal((await exited)[0], 0);
});

test('settings sync across tabs, windows and external edits without replacing drafts', { skip: !shell, timeout: 35000 }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'casty-sync-'));
  mkdirSync(join(home, '.casty'));
  const path = join(home, 'settings.json');
  const initial = { homeUrl: 'casty://settings', searchUrl: 'https://example.org/?q=', custom: 'keep', transport: 'shm', imageLayer: 'background' };
  writeFileSync(path, '{');
  symlinkSync(path, join(home, '.casty/config.json'));
  const windows = [], clients = [];
  function launch(ssh) {
    const cli = launchCLI(home, 'casty://settings', ssh);
    cli.stdout.resume(); cli.stderr.resume();
    windows.push({ cli, exit: once(cli, 'exit') });
    return cli;
  }
  t.after(async () => {
    for (const client of clients) client.close();
    for (const { cli } of windows) cli.kill();
    await Promise.all(windows.map(w => w.exit));
    rmSync(home, { recursive: true, force: true });
  });
  const left = launch();
  const port = await until(() => readFileSync(join(home, '.casty/profile/DevToolsActivePort'), 'utf8').split('\n')[0], 'Chrome');
  const list = async () => (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).filter(p => p.type === 'page');
  const seen = new Set();
  async function nextSettings(ready = true) {
    const target = await until(async () => (await list()).find(p => p.url.endsWith('/settings') && !seen.has(p.id)), 'settings target');
    seen.add(target.id);
    const client = new CDPClient();
    clients.push(client);
    await client.connect(target.webSocketDebuggerUrl);
    async function js(expression) {
      const { result, exceptionDetails } = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (exceptionDetails) throw new Error(result.description);
      return result.value;
    }
    const wait = expression => until(() => js(expression), expression);
    if (ready) await wait("!document.getElementById('defaults').disabled");
    async function save() {
      await js("document.querySelector('#save').click()");
      // Other windows can see the write before the submitting form receives its response.
      await wait('!document.forms.settings.inert');
    }
    return { js, wait, save, fill: (key, value) => js(`(() => {
      const field = document.forms.settings.elements[${JSON.stringify(key)}];
      field.focus(); field.value = ${JSON.stringify(value)}; field.dispatchEvent(new Event('input', {bubbles:true}));
    })()`) };
  }
  const a = await nextSettings(false);
  await a.wait("document.querySelector('#status')?.textContent.includes('config.json')");
  writeFileSync(path, JSON.stringify(initial));
  await a.wait("document.forms.settings.homeUrl.value === 'casty://settings' && !document.forms.settings.inert");
  left.stdin.write('\x14');
  const sibling = await nextSettings();
  const right = launch(true);
  const b = await nextSettings();
  const transfer = `(() => {
    const field = document.forms.settings.transport;
    return [field.value, field.disabled, !!field.querySelector('[value=shm]')];
  })()`;
  assert.deepEqual(await a.js(transfer), ['linux', 'darwin'].includes(process.platform) ? ['shm', false, true] : ['auto', false, false]);
  assert.deepEqual(await b.js(transfer), ['inline', true, false]);
  await b.fill('searchUrl', 'https://search.example/?q=');
  await a.fill('homeUrl', 'about:blank');
  await a.save();
  const homeField = 'document.forms.settings.homeUrl.value';
  await Promise.all([b.wait(homeField + " === 'about:blank'"), sibling.wait(homeField + " === 'about:blank'")]);
  assert.deepEqual(await b.js("[document.activeElement.name,document.forms.settings.searchUrl.value,document.querySelector('#save').disabled]"),
    ['searchUrl', 'https://search.example/?q=', false]);
  await b.save();
  await a.wait("document.forms.settings.searchUrl.value === 'https://search.example/?q='");
  assert.equal(JSON.parse(readFileSync(path)).transport, 'shm');
  assert.deepEqual(await b.js(transfer), ['inline', true, false]);

  const layer = 'document.forms.settings.imageLayer';
  assert.equal(await a.js(layer + '.checked'), true);
  assert.equal(JSON.parse(readFileSync(path)).imageLayer, 'background');
  await a.js(layer + '.click()');
  await a.save();
  await b.wait('!' + layer + '.checked');
  assert.equal(JSON.parse(readFileSync(path)).imageLayer ?? 'normal', 'normal');

  await b.fill('homeUrl', 'https://mine.example/');
  await b.js('document.forms.settings.homeUrl.setSelectionRange(2,6)');
  const replace = changes => {
    writeFileSync(path + '.tmp', JSON.stringify({ ...initial, ...changes }));
    renameSync(path + '.tmp', path);
  };
  replace({ homeUrl: 'https://saved.example/' });
  const conflict = "document.querySelector('.setting-conflict')";
  await b.wait(conflict + "?.textContent.includes('https://saved.example/')");
  assert.deepEqual(await b.js("[document.activeElement.name,document.activeElement.selectionStart,document.activeElement.selectionEnd,document.querySelector('#save').disabled]"), ['homeUrl', 2, 6, true]);
  replace({ homeUrl: 'about:blank' });
  await b.wait('!' + conflict + " && !document.querySelector('#save').disabled");
  assert.equal(await b.js(homeField), 'https://mine.example/');
  replace({ homeUrl: 'https://saved.example/' });
  await b.wait(conflict + "?.textContent.includes('https://saved.example/')");
  await b.js(conflict + ".querySelector('button').focus()");
  right.stdin.write('\r');
  await b.wait('!' + conflict);
  assert.equal(await b.js(homeField), 'https://mine.example/');
  await b.save();
  await until(() => JSON.parse(readFileSync(path)).homeUrl === 'https://mine.example/', 'kept edit saved to the symlink target');

  // Hold the push just for this document so its save arrives with an old version.
  await b.js("window.holdSync = e => e.stopImmediatePropagation(); window.addEventListener('casty-settings-changed', holdSync, true)");
  await b.fill('homeUrl', 'https://stale.example/');
  await a.wait(homeField + " === 'https://mine.example/'");
  await a.fill('homeUrl', 'https://newer.example/');
  await a.save();
  await sibling.wait(homeField + " === 'https://newer.example/'");
  await b.save();
  await b.wait(conflict + "?.textContent.includes('https://newer.example/')");
  assert.equal(await b.js(homeField), 'https://stale.example/');
  assert.equal(JSON.parse(readFileSync(path)).homeUrl, 'https://newer.example/');
  await b.js("window.removeEventListener('casty-settings-changed', holdSync, true)");
  await b.js(conflict + ".querySelector('button:last-child').click()");

  await b.fill('homeUrl', 'https://another.example/');
  writeFileSync(path, '{ unfinished');
  await b.wait("document.querySelector('#status').textContent.includes('config.json') && document.querySelector('#save').disabled");
  assert.equal(await b.js(homeField), 'https://another.example/');
  replace({ homeUrl: 'casty://bookmarks' });
  await b.wait(conflict + "?.textContent.includes('casty://bookmarks')");
  await b.js(conflict + ".querySelector('button:last-child').focus()");
  right.stdin.write('\r');
  await b.wait(homeField + " === 'casty://bookmarks'");
  assert.equal(await b.js("document.querySelector('#save').disabled"), true);
  right.stdin.write('\x14');
  await until(async () => (await list()).some(p => p.url.endsWith('/bookmarks')), 'live home in running terminal');

  await sibling.fill('language', 'fr');
  replace({ homeUrl: 'casty://bookmarks', transport: 'inlne' });
  await sibling.wait("document.forms.settings.transport.value === '' && document.querySelector('#save').disabled");
  replace({ homeUrl: 'casty://bookmarks', transport: 'file' });
  await sibling.wait("document.forms.settings.transport.value === 'file' && !document.querySelector('#save').disabled");
  assert.equal(await sibling.js('!!' + conflict), false);

  rmSync(path);
  await sibling.wait("document.querySelector('#status').textContent.includes('symlink target') && document.querySelector('#save').disabled");
  const missingVersion = createHash('sha256').update('').digest('hex');
  const status = await sibling.js(`(async () => (await fetch('api/settings', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({version:'${missingVersion}',changes:{language:'ja'}}) })).status)()`);
  assert.equal(status, 409);
  assert.ok(lstatSync(join(home, '.casty/config.json')).isSymbolicLink());
  replace({ homeUrl: 'about:blank' });
  await sibling.wait(homeField + " === 'about:blank' && !document.querySelector('#save').disabled");
  assert.equal(await sibling.js('document.forms.settings.language.value'), 'fr');
  await sibling.save();
  await until(() => JSON.parse(readFileSync(path)).language === 'fr', 'draft saved after restoring the symlink target');
});

test('closing internal pages during listen settles the pending navigation', async () => {
  const pages = createInternalPages({});
  const pending = pages.resolve('casty://settings');
  pages.close();
  await assert.rejects(pending, /closed/);
  await assert.rejects(pages.resolve('casty://settings'), /closed/);
});

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('a save preserves editor changes made while the replacement is being written', async t => {
  const home = fs.mkdtempSync(join(tmpdir(), 'casty-save-'));
  const dir = join(home, '.casty'), path = join(dir, 'config.json');
  const previousHome = process.env.HOME;
  process.env.HOME = home;
  fs.mkdirSync(dir);
  t.after(() => {
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    fs.rmSync(home, { recursive: true, force: true });
  });
  const { readPage, savePage } = await import('../lib/page-data.js');
  const write = fs.writeFileSync;
  let editInPlace = false;
  const edited = '{"homeUrl":"about:blank","other":"editor"}';
  // Make the editor publish at exactly the same point on every filesystem.
  const hook = t.mock.method(fs, 'writeFileSync', (temp, ...args) => {
    write(temp, ...args);
    if (editInPlace) write(path, edited);
    else {
      write(path + '.editor', edited);
      fs.renameSync(path + '.editor', path);
    }
  });
  syncBuiltinESMExports();
  t.after(() => { hook.mock.restore(); syncBuiltinESMExports(); });
  for (const kind of ['new', 'replaced', 'in-place']) {
    if (kind !== 'new') write(path, '{"homeUrl":"about:blank","other":"before"}');
    editInPlace = kind === 'in-place';
    const { version } = readPage('settings');
    assert.throws(() => savePage('settings', { version, changes: { language: 'ja' } }), { status: 409 });
    assert.equal(fs.readFileSync(path, 'utf8'), edited);
    assert.deepEqual(fs.readdirSync(dir), ['config.json']);
  }
});

test('quick bookmarks preserve malformed legacy entries and skip duplicate URLs', t => {
  const home = fs.mkdtempSync(join(tmpdir(), 'casty-quick-bookmark-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = join(home, '.casty'), path = join(dir, 'bookmarks.json');
  fs.mkdirSync(dir);
  const original = { Example: null, 'Example (2)': '', Existing: ' https://example.org/ ' };
  fs.writeFileSync(path, JSON.stringify(original));
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { bookmarkEdit, savePage } from './lib/page-data.js';
    assert.equal(bookmarkEdit('https://example.org/', 'Other'), null);
    const edit = bookmarkEdit('file:///tmp/example.html', 'Example');
    savePage('bookmarks', edit);
    assert.throws(() => savePage('bookmarks', edit), { status: 409 });
  `], { env: { ...process.env, HOME: home } });
  assert.deepEqual(JSON.parse(fs.readFileSync(path, 'utf8')), { ...original, 'Example (3)': 'file:///tmp/example.html' });
});

test('bookmark edits require the exact string id of a valid row', t => {
  const home = fs.mkdtempSync(join(tmpdir(), 'casty-bookmark-ids-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = join(home, '.casty');
  fs.mkdirSync(dir);
  const path = join(dir, 'bookmarks.json');
  const url = 'https://example.org/';
  fs.writeFileSync(path, JSON.stringify([null, { name: 'Name', url, extra: true }, { url }]));
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { readPage, savePage, bookmarkEdit } from './lib/page-data.js';
    const { version, entries } = readPage('bookmarks');
    assert.deepEqual(entries.map(e => e.id), ['1']);
    assert.equal(bookmarkEdit(entries[0].url, 'Duplicate'), null);
    for (const id of [1, '01', '0', '2', 'length', 'constructor', ['1']]) {
      assert.throws(() => savePage('bookmarks', { version, action: 'delete', id }), { status: 409 });
    }
    savePage('bookmarks', { version, action: 'edit', id: '1', name: 'Changed', url: entries[0].url });
  `], { env: { ...process.env, HOME: home } });
  assert.deepEqual(JSON.parse(fs.readFileSync(path)), [null, { name: 'Changed', url, extra: true }, { url }]);
});

test('saving a setting keeps invalid disk homeUrl and searchUrl out of the running config', t => {
  const home = fs.mkdtempSync(join(tmpdir(), 'casty-save-invalid-'));
  const dir = join(home, '.casty'), path = join(dir, 'config.json');
  fs.mkdirSync(dir);
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.writeFileSync(path, JSON.stringify({ homeUrl: 'javascript:alert(1)', searchUrl: 123 }));
  // Run in a fresh process so lib/config.js resolves configPath against the temp HOME.
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { DEFAULTS, loadConfig } from './lib/config.js';
    import { readPage, savePage } from './lib/page-data.js';
    const { version } = readPage('settings');
    savePage('settings', { version, changes: { language: 'ja' } });
    const running = loadConfig();
    assert.equal(running.homeUrl, DEFAULTS.homeUrl);
    assert.equal(running.searchUrl, DEFAULTS.searchUrl);
  `], { env: { ...process.env, HOME: home } });
});

test('restoring defaults over SSH keeps the saved local transport', t => {
  const home = fs.mkdtempSync(join(tmpdir(), 'casty-ssh-settings-'));
  const dir = join(home, '.casty'), path = join(dir, 'config.json');
  fs.mkdirSync(dir);
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.writeFileSync(path, JSON.stringify({ transport: 'file', language: 'ja', mouseMode: 99 }));
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { readPage, savePage } from './lib/page-data.js';
    const { version, settings } = readPage('settings');
    assert.equal(settings.mouseMode, 99);
    savePage('settings', { version, reset: true, keepTransport: true, changes: {} });
  `], { env: { ...process.env, HOME: home } });
  assert.deepEqual(JSON.parse(fs.readFileSync(path)), { transport: 'file' });
});

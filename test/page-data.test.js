import assert from 'node:assert/strict';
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

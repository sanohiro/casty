import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('/b opens the first valid match and picks up edits on the next search', async t => {
  const home = mkdtempSync(join(tmpdir(), 'casty-bookmarks-'));
  const previous = process.env.HOME;
  t.after(() => {
    if (previous === undefined) delete process.env.HOME;
    else process.env.HOME = previous;
    rmSync(home, { recursive: true, force: true });
  });
  process.env.HOME = home;
  mkdirSync(join(home, '.casty'));
  const { bookmarkPath, searchBookmarks } = await import('../lib/bookmarks.js');
  const { toURL } = await import('../lib/urlbar.js');
  assert.equal(bookmarkPath, join(home, '.casty', 'bookmarks.json'));
  assert.equal(toURL('/b'), 'casty://bookmarks');
  assert.equal(toURL('/b alpha'), null);
  const first = { name: '記録', url: 'https://example.test/Alpha', extra: 1 };
  const second = { name: 'ALPHA', url: 'https://example.test/b' };
  writeFileSync(bookmarkPath, JSON.stringify([
    null, { name: 'alpha' }, { name: 'alpha', url: ' ' }, { name: '', url: first.url },
    { name: 'alpha', url: ' JavaScript:void(0)' }, { name: 'alpha', url: 'a\nb' },
    { ...first, url: ' ' + first.url + ' ' }, second,
  ]));
  assert.equal(toURL('/b alpha'), first.url);
  assert.equal(toURL('/b 録'), first.url);
  assert.equal(toURL('/b missing'), null);
  assert.deepEqual(searchBookmarks('AlPhA'), [first, second]);
  assert.deepEqual(searchBookmarks(''), [first, second]);
  writeFileSync(bookmarkPath, JSON.stringify({ alpha: 0, Alpha2: ' /updated ', alpha3: '/later' }));
  assert.equal(toURL('/b alpha'), '/updated');
  writeFileSync(bookmarkPath, '{');
  assert.equal(toURL('/b alpha'), null);
});

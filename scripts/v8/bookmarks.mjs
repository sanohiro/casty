// Exercise the on-disk bookmark path in an isolated home, including revision hashing.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = pathToFileURL(resolve(process.argv[2] || '.') + '/');
const filter = new RegExp(process.argv[3] || '');
const verify = process.argv[4] === '--verify';
const home = mkdtempSync(join(tmpdir(), 'casty-bookmarks-'));
process.env.HOME = home;
const results = {};
try {
  const { readPage, bookmarkEdit } = await import(new URL('lib/page-data.js', root));
  const dir = join(home, '.casty');
  mkdirSync(dir);
  for (const [kind, count, n] of [['small', 12, 800], ['array', 2000, 60], ['legacy', 2000, 40]]) {
    const items = Array.from({ length: count }, (_, i) => ({ name: 'Page ' + i, url: 'https://example.org/' + i }));
    const data = kind === 'legacy' ? Object.fromEntries(items.map(i => [i.name, i.url])) : items;
    writeFileSync(join(dir, 'bookmarks.json'), JSON.stringify(data));
    for (const [op, run] of [
      ['list', () => readPage('bookmarks')],
      ['first', () => bookmarkEdit(items[0].url, 'First')],
      ['last', () => bookmarkEdit(items.at(-1).url, 'Last')],
      ['miss', () => bookmarkEdit('https://example.org/new', 'New')],
    ]) {
      const key = kind + '/' + op;
      if (!filter.test(key)) continue;
      if (verify) { results[key] = run(); continue; }
      for (let i = 0; i < n / 2; i++) run();
      const cpu = process.cpuUsage(), start = performance.now();
      for (let i = 0; i < n; i++) run();
      const us = (performance.now() - start) * 1000 / n;
      const { user, system } = process.cpuUsage(cpu);
      results[key] = { n, us, cpu: (user + system) / n, bytes: Buffer.byteLength(JSON.stringify(run())), writes: 0 };
    }
  }
} finally {
  rmSync(home, { recursive: true, force: true });
}
console.log(JSON.stringify(results));

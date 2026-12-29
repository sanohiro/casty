// Include the synchronous publish and response paths, isolated from the user's profile.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [root = '.', pattern = ''] = process.argv.slice(2);
const filter = new RegExp(pattern);
const home = mkdtempSync(join(tmpdir(), 'casty-bookmark-saves-'));
process.env.HOME = home;
try {
  const { savePage, readPage } = await import(pathToFileURL(resolve(root, 'lib/page-data.js')));
  const dir = join(home, '.casty'), path = join(dir, 'bookmarks.json');
  mkdirSync(dir);
  for (const [kind, count, n] of [['legacy', 12, 70], ['array', 2000, 30], ['legacy', 2000, 28], ['legacy', 12000, 8]]) {
    const rows = Array.from({ length: count }, (_, i) => ({ name: 'Page ' + i, url: 'https://example.org/' + i }));
    const legacy = kind === 'legacy';
    const initial = legacy ? Object.fromEntries(rows.map(row => [row.name, row.url])) : rows;
    const index = count >> 1, original = rows[index];
    const id = name => legacy ? name : String(index);
    for (const op of ['edit', 'rename', 'change']) {
      const key = kind + count + '/' + op;
      if (!filter.test(key)) continue;
      writeFileSync(path, JSON.stringify(initial, null, 2) + '\n');
      let state = readPage('bookmarks');
      const name = op === 'rename' ? 'Renamed' : original.name;
      const edits = op === 'change' ? [
        { action: 'add', name: 'new', url: 'https://example.org/new' },
        { action: 'delete', id: legacy ? 'new' : String(count) },
      ] : [
        { action: 'edit', id: id(original.name), name, url: 'https://example.org/other' },
        { action: 'edit', id: id(name), ...original },
      ];
      const save = i => { state = savePage('bookmarks', { version: state.version, ...edits[i % 2] }); };
      for (let i = 0; i < 8; i++) save(i);
      const samples = [], cpu = process.cpuUsage(), start = performance.now();
      for (let i = 0; i < n; i++) {
        const tick = performance.now();
        save(i);
        samples.push(performance.now() - tick);
      }
      const ms = (performance.now() - start) / n, { user, system } = process.cpuUsage(cpu);
      const file = readFileSync(path);
      assert.deepEqual(JSON.parse(file), initial);
      assert.equal(state.version, createHash('sha256').update(file).digest('hex'));
      assert.deepEqual(state, readPage('bookmarks'));
      samples.sort((a, b) => a - b);
      console.log(JSON.stringify({ key, n, ms, cpuMs: (user + system) / 1000 / n,
        p95: samples[Math.ceil(n * 0.95) - 1], bytes: file.length, reply: Buffer.byteLength(JSON.stringify(state)) }));
    }
  }
} finally {
  rmSync(home, { recursive: true, force: true });
}

// Replay a Chrome PDF stream through savePdf, excluding printing and CDP latency.
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [root, path, count = '3'] = process.argv.slice(2);
const n = Number(count);
assert(root && path && Number.isSafeInteger(n) && n > 0, 'Usage: node scripts/v8/pdf.mjs ROOT PDF [ITERATIONS]');
const { savePdf } = await import(pathToFileURL(resolve(root, 'lib/save-page.js')));
const pdf = readFileSync(path);
const chunks = [];
const size = 1 << 20;
for (let at = 0; at < pdf.length; at += size)
  chunks.push({ data: pdf.toString('base64', at, at + size), base64Encoded: true, eof: false });
chunks.push({ data: '', base64Encoded: true, eof: true });

let index;
const client = {
  async send(method) {
    if (method === 'Page.getNavigationHistory') return { currentIndex: 0, entries: [{ title: 'Report' }] };
    if (method === 'Page.printToPDF') return { stream: 'pdf' };
    if (method === 'IO.read') return chunks[index++];
    assert.equal(method, 'IO.close');
  },
};
const dir = mkdtempSync(join(tmpdir(), 'casty-pdf-'));
async function run(count, verify) {
  let pages;
  for (let i = 0; i < count; i++) {
    index = 0;
    const result = await savePdf(client, { dir });
    const file = join(dir, result.name);
    if (verify) assert(readFileSync(file).equals(pdf));
    pages = result.pages;
    unlinkSync(file);
  }
  return pages;
}
try {
  const expected = await run(2, true);
  const cpu = process.cpuUsage(), start = performance.now();
  const pages = await run(n, false);
  const ms = (performance.now() - start) / n;
  const { user, system } = process.cpuUsage(cpu);
  assert.equal(pages, expected);
  console.log(JSON.stringify({ pages, bytes: pdf.length, ms, cpuMs: (user + system) / 1000 / n }));
} finally {
  rmSync(dir, { recursive: true, force: true });
}

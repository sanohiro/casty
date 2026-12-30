// Research only. Instrument a private copy of the production Worker in memory.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { stats } from '../e2e/metrics.mjs';

const [, , file, mode = 'check', rounds = '5'] = process.argv;
assert.ok(['check', 'stock', 'band'].includes(mode));
const { frames, hints, trials } = JSON.parse(await readFile(file));
const source = await readFile(new URL('../../lib/png-patch.js', import.meta.url), 'utf8');
function worker(band) {
  if (!band) return new Worker(new URL('../../lib/png-patch.js', import.meta.url));
  // Do the ordinary row scan inside the hint first. Verify both exterior
  // regions before accepting it, retrying the entire scan on any mismatch.
  const code = source.replace('({ seed, data,', '({ seed, band, data,')
    .replace('0.9, slowFull)', '0.9, slowFull, band)')
    .replace('budget, slowFull) {', 'budget, slowFull, band) {')
    .replace('for (let y = 0; y < height; y++) {\n    const start = y * stride + 1', `
  const from = band?.[0] ?? 0, to = band?.[1] ?? height;
  for (let y = from; y < to; y++) {
    const start = y * stride + 1`)
    .replace('y + 16 <= height', 'y + 16 <= to')
    .replace('if (top < 0) return [];', `
  if (band && (old.compare(pixels, 0, from * stride, 0, from * stride) ||
      old.compare(pixels, to * stride, pixels.length, to * stride, pixels.length)))
    return compare(base, frame, cols, rows, local, budget, slowFull);
  if (top < 0) return [];`);
  for (const marker of ['seed, band, data', 'slowFull, band)', 'budget, slowFull, band)', 'y = from;', '16 <= to', 'if (band &&'])
    assert.ok(code.includes(marker), marker);
  return new Worker(new URL('data:text/javascript;base64,' + Buffer.from(code).toString('base64')));
}

const jobs = [];
for (const { at, end, base } of trials) {
  const frame = frames.find(f => f.at >= at && f.at < end && f.data !== base.data);
  if (!frame) continue;
  const boxes = hints.filter(h => h.at >= at && h.at <= frame.at).flatMap(h => h.boxes);
  const top = Math.max(0, Math.floor(Math.min(...boxes.map(b => b[1]))));
  const bottom = Math.min(600, Math.ceil(Math.max(...boxes.map(b => b[3]))) + 1);
  const band = top < bottom ? [top, bottom] : undefined;
  jobs.push({ seed: base.data, data: frame.data, cols: 80, rows: 30, band });
}
assert.ok(jobs.length);
async function run(w, job) {
  const reply = once(w, 'message');
  w.postMessage(job);
  return (await reply)[0];
}
const w = worker(mode !== 'stock');
const reference = mode === 'check' ? worker(false) : null;
try {
  if (reference) {
    let checks = 0, patches = 0;
    for (const [i, job] of jobs.entries()) {
      for (const sample of [job, { ...job, band: [400, 401] }, { ...job, seed: jobs[Math.max(i - 2, 0)].seed }]) {
        const expected = await run(reference, sample);
        assert.deepEqual(await run(w, sample), expected);
        checks++;
        if (expected?.length) patches++;
      }
    }
    assert.ok(patches);
    console.log({ checks, patches });
  } else {
    const times = [];
    let bytes = 0;
    for (const job of jobs) await run(w, job);
    const start = process.cpuUsage();
    for (let i = 0; i < Number(rounds); i++) {
      for (const job of jobs) {
        const t = performance.now();
        const patch = await run(w, job);
        times.push(performance.now() - t);
        bytes += patch ? patch.reduce((n, p) => n + p.data.length, 0) : job.data.length;
      }
    }
    const { user, system } = process.cpuUsage(start);
    console.log({ mode, bands: jobs.filter(j => j.band).length, bytes, cpuMs: (user + system) / 1000, ms: stats(times) });
  }
} finally {
  await w.terminate();
  await reference?.terminate();
}

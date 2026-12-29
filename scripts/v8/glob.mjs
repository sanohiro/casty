// Alternate batches in two warm processes over the same directory.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { stats } from '../e2e/metrics.mjs';

const [base, trial = '.', count = '12', workload = 'single'] = process.argv.slice(2);
const n = 6;
const stride = workload === 'many' ? 16 : 256;
const filename = i => '2026-12-28_collection-project-uploads-' + String(i).padStart(4, '0') + (i % stride ? '.png' : '.js');
const patterns = { single: '*.js', multi: '*project*000*.png', miss: '*project*temp*.png', many: '*.js', overflow: '*.png' };
assert(Object.hasOwn(patterns, workload), 'Expected single, multi, miss, many or overflow');

if (base === '--batch') {
  const { resolveUploads } = await import(pathToFileURL(join(trial, 'lib/upload.js')));
  const pattern = patterns[workload];
  const expected = workload === 'miss' ? { error: 'No files match' } :
    workload === 'overflow' ? { error: 'Too many files (201+), at most 200' } : {
    files: Array.from({ length: 3072 }, (_, i) => filename(i))
      .filter(name => pattern === '*.js' ? name.endsWith('.js') : name.includes('000') && name.endsWith('.png'))
      .map(name => resolve(name)),
  };
  for await (const _ of createInterface({ input: process.stdin })) {
    const results = [];
    const cpu = process.cpuUsage(), start = performance.now();
    for (let i = 0; i < n; i++) results.push(await resolveUploads(pattern, true));
    const ms = (performance.now() - start) / n;
    const { user, system } = process.cpuUsage(cpu);
    for (const result of results) assert.deepEqual(result, expected);
    console.log(JSON.stringify({ ms, cpuMs: (user + system) / 1000 / n }));
  }
} else {
  const rounds = Number(count);
  assert(base && Number.isSafeInteger(rounds) && rounds > 0, 'Usage: node scripts/v8/glob.mjs BASE [TRIAL [PAIRS [WORKLOAD]]]');
  const cwd = mkdtempSync(join(tmpdir(), 'casty-glob-'));
  const children = [];
  function start(root) {
    const child = spawn(process.execPath, [process.argv[1], '--batch', resolve(root), count, workload], {
      cwd, stdio: ['pipe', 'pipe', 'inherit'],
    });
    children.push(child);
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    return async () => {
      child.stdin.write('\n');
      const { value, done } = await lines.next();
      assert(!done, 'Upload benchmark exited before returning a batch');
      return JSON.parse(value);
    };
  }
  try {
    for (let i = 0; i < 3072; i++) writeFileSync(join(cwd, filename(i)), 'x');
    const run = { base: start(base), trial: start(trial) };
    const pairs = [];
    for (let i = -1; i < rounds; i++) {
      const pair = {};
      for (const side of i % 2 ? ['trial', 'base'] : ['base', 'trial']) pair[side] = await run[side]();
      if (i >= 0) pairs.push(pair);
    }
    const median = key => ['base', 'trial'].map(side => stats(pairs.map(pair => pair[side][key])).median);
    console.log(JSON.stringify({ node: process.version, arch: process.arch, workload, n, ms: median('ms'), cpuMs: median('cpuMs'), pairs }, null, 2));
  } finally {
    await Promise.all(children.map(child => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const done = once(child, 'exit');
      child.stdin.end();
      return done;
    }));
    rmSync(cwd, { recursive: true, force: true });
  }
}

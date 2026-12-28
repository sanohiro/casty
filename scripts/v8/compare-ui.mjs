// Alternate process order to limit warm-up and machine load bias.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./ui.mjs', import.meta.url));
const [base, trial = '.', count = '8', filter = ''] = process.argv.slice(2);
const rounds = Number(count);
assert(base && Number.isSafeInteger(rounds) && rounds > 0,
  'Usage: node scripts/v8/compare-ui.mjs BASE [TRIAL [PAIRS [FILTER]]]');

const runs = [];
for (let i = 0; i < rounds; i++) {
  const run = {};
  for (const side of i % 2 ? ['trial', 'base'] : ['base', 'trial']) {
    const root = side === 'base' ? base : trial;
    run[side] = JSON.parse(execFileSync(process.execPath, [script, root, filter]));
  }
  runs.push(run);
}

function median(values) {
  values.sort((x, y) => x - y);
  return (values[values.length >> 1] + values[(values.length - 1) >> 1]) / 2;
}

const summary = {};
assert(Object.keys(runs[0].base).length, 'No matching workload');
for (const name of Object.keys(runs[0].base)) {
  const pairs = runs.map(({ base, trial }) => [base[name], trial[name]]);
  for (const [a, b] of pairs) {
    for (const key of ['n', 'bytes', 'writes']) assert.equal(a[key], b[key], name + ' ' + key);
  }
  const times = key => [0, 1].map(i => median(pairs.map(p => p[i][key])));
  const ratio = key => median(pairs.map(([a, b]) => b[key] / a[key]));
  const wins = key => pairs.filter(([a, b]) => a[key] > b[key]).length;
  const us = times('us');
  summary[name] = {
    us, cpu: times('cpu'), ratio: ratio('us'), wins: wins('us'),
    cpuRatio: ratio('cpu'), cpuWins: wins('cpu'), rate: us.map(x => 1e6 / x),
  };
}
console.log(JSON.stringify({ node: process.version, arch: process.arch, rounds, summary, runs }, null, 2));

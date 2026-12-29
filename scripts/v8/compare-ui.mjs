// Alternate process order to limit warm-up and machine load bias.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [base, trial = '.', count = '8', filter = '', suite = 'ui'] = process.argv.slice(2);
assert(['ui', 'bookmarks'].includes(suite));
const script = fileURLToPath(new URL(`./${suite}.mjs`, import.meta.url));
const rounds = Number(count);
assert(base && Number.isSafeInteger(rounds) && rounds > 0,
  'Usage: node scripts/v8/compare-ui.mjs BASE [TRIAL [PAIRS [FILTER [ui|bookmarks]]]]');

function run(root, ...args) {
  return JSON.parse(execFileSync(process.execPath, [script, root, filter, ...args]));
}

const expected = run(base, '--verify');
const workloads = Object.keys(expected);
assert(workloads.length, 'No matching workload');
const actual = run(trial, '--verify');
assert.deepEqual(Object.keys(actual), workloads);
for (const name of workloads) assert.deepEqual(actual[name], expected[name], name + ' output');

const runs = [];
for (let i = 0; i < rounds; i++) {
  const pair = {};
  for (const side of i % 2 ? ['trial', 'base'] : ['base', 'trial']) {
    pair[side] = run(side === 'base' ? base : trial);
  }
  runs.push(pair);
}

function median(values) {
  values.sort((x, y) => x - y);
  return (values[values.length >> 1] + values[(values.length - 1) >> 1]) / 2;
}

const summary = {};
for (const name of workloads) {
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

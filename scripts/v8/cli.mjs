// Measure a key from the parent's stdin write to a complete address row on the pipe.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { stats } from '../e2e/metrics.mjs';

const [base, trial = '.', mode = 'tab', count] = process.argv.slice(2);
const rounds = Number(count ?? (mode === 'edit' ? 18 : 5));
assert(base && ['tab', 'edit', 'arrows'].includes(mode) && Number.isSafeInteger(rounds) && rounds > 0,
  'Usage: node scripts/v8/cli.mjs BASE [TRIAL [tab|edit|arrows [PAIRS]]]');
assert(process.env.CASTY_TEST_HEADLESS_SHELL, 'Set CASTY_TEST_HEADLESS_SHELL to the Chrome Headless Shell executable');
const shell = resolve(process.env.CASTY_TEST_HEADLESS_SHELL);
const setup = "process.stdin.setRawMode = () => {}; await import('./bin/casty.js')";
const page = 'data:text/html,<title>edit-test</title><input id=f type=file>' +
  '<script>document.onkeydown=e=>{if(e.key==="u")document.getElementById("f").click()}</script>';
const line = /\x1b\[1;1H[^\r\n]*? > [^\r\n]*?\x1b\[0m\x1b\[1;\d+H/;
const prompt = /\x1b\[1;1H[^\r\n]*?\[Enter\] \[Esc\][^\r\n]*?> [^\r\n]*?\x1b\[0m\x1b\[1;\d+H/;
const seeds = {
  unicode: '👩‍💻e\u0301🇯🇵'.repeat(16), short: 'https://a.test/abcd',
  long: 'a'.repeat(2048), longJP: '界'.repeat(1024),
};
const expected = {};

async function withCli(cwd, run) {
  const home = await mkdtemp(join(tmpdir(), 'casty-cli-'));
  const child = spawn(process.execPath, ['--input-type=module', '-e', setup, '--', 'bin/casty.js',
    '--no-mac-option', '--headless-shell', shell, page], {
    cwd, env: { ...process.env, HOME: home, TMUX: '', TERM_PROGRAM: 'bcon', CASTY_TRANSPORT: 'inline', CASTY_TRACE_MOUSE: '0' },
  });
  let data = '', diagnostic = '', check, closed = false;
  child.stdout.setEncoding('utf8').on('data', chunk => { data += chunk; check?.(); });
  child.stderr.setEncoding('utf8').on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-500); });
  child.on('error', err => { diagnostic = err.message; });
  child.stdin.on('error', err => { diagnostic = err.message; });
  const done = new Promise(resolve => child.once('close', () => { closed = true; check?.(); resolve(); }));
  function receive(pattern, key, timeout = 3000) {
    if (key) data = '';
    return new Promise((accept, reject) => {
      const fail = () => reject(new Error(`Expected ${pattern} from ${cwd}: ${diagnostic}`));
      const timer = setTimeout(fail, timeout);
      check = () => {
        const match = pattern.exec(data);
        if (!match && !closed) return;
        clearTimeout(timer);
        check = null;
        if (match) accept(match[0]);
        else fail();
      };
      if (key) child.stdin.write(key);
      check();
    });
  }

  async function measure(name, seed, key = '\x7f', n = 80, warm = 10) {
    const pattern = name === 'tab' ? prompt : line;
    const times = [], rows = [];
    for (let i = -warm; i < n; i++) {
      if (mode !== 'arrows' || i === -warm) {
        if (name !== 'warmup') await receive(pattern, '\x15');
        const edit = await receive(pattern, '\x1b[200~' + seed + '\x1b[201~');
        if (mode === 'arrows') assert(edit.includes(seed.slice(-3)));
        if (key === '\x1b[3~') await receive(pattern, '\x1b[D');
      }
      if (mode === 'arrows') key = i % 2 ? '\x1b[C' : '\x1b[D';
      const start = performance.now();
      const row = await receive(pattern, key);
      if (i >= 0) {
        times.push((performance.now() - start) * 1000);
        rows.push(row);
      }
    }
    const bytes = rows.reduce((sum, row) => sum + Buffer.byteLength(row), 0);
    if (name === 'tab') {
      // The warning cell blinks every 600 ms. Normalize only its color.
      for (const [i, row] of rows.entries()) {
        assert.match(row, /1024:/);
        rows[i] = row.replace('\x1b[38;5;250m\x1b[48;5;236m!', '\x1b[38;5;16;48;5;220m!');
      }
    }
    expected[name] ??= rows;
    assert.deepEqual(rows, expected[name], name + ' output');
    const { median: p50, p95 } = stats(times);
    return { n, bytes, p50, p95 };
  }

  try {
    await receive(/edit-test \| casty/, null, 15000);
    await pause(250);
    await receive(line, '\x1bl');
    return await run(measure, receive, child.stdin);
  } finally {
    if (!closed) child.stdin.write('\x11');
    const timer = setTimeout(() => child.kill('SIGKILL'), 2500);
    await done;
    clearTimeout(timer);
    await rm(home, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function freshSession(dir, measure, receive, input) {
  if (mode === 'arrows') {
    const jp = '界'.repeat(1024);
    const texts = { warmup: 'https://example.org/ready', jp, url: 'https://example.org/path',
      short: '次のページ', command: '/b ' + jp };
    const result = {};
    for (const [name, text] of Object.entries(texts)) result[name] = await measure(name, text, null, 480, 140);
    return result;
  }
  // Reproduce the original editing sequence before opening the file chooser.
  await measure('short', seeds.short, '\x7f', 180, 50);
  await measure('long', seeds.long, '\x7f', 220, 40);
  await measure('delete', seeds.long, '\x1b[3~', 180, 40);
  await measure('word', seeds.long, '\x17', 180, 40);
  await measure('unicode', seeds.unicode, '\x7f', 110, 30);
  input.write('\x03');
  await pause(140);
  await receive(prompt, 'u', 6000);
  const tab = await measure('tab', join(dir, 'é'), '\t', 35, 5);
  input.write('\x03');
  await pause(100);
  return { tab };
}

const paths = { base, trial }, pairs = [];
const order = i => i % 2 ? ['trial', 'base'] : ['base', 'trial'];
if (mode !== 'edit') {
  const dir = mode === 'tab' && await mkdtemp(join(tmpdir(), 'casty-menu-'));
  try {
    for (let i = 0; dir && i < 1024; i++) {
      const name = (i % 2 ? 'é' : 'e\u0301') + 'attachment-project-common-description-' + String(i).padStart(4, '0') + '.zip';
      await writeFile(join(dir, name), '');
    }
    for (let i = 0; i < rounds; i++) {
      const pair = {};
      for (const side of order(i)) pair[side] = await withCli(paths[side], freshSession.bind(null, dir));
      pairs.push(pair);
    }
  } finally { if (dir) await rm(dir, { recursive: true, force: true }); }
} else {
  await withCli(base, a => withCli(trial, async b => {
    const measure = { base: a, trial: b };
    for (let i = -2; i < rounds; i++) {
      const pair = { base: {}, trial: {} };
      for (const [name, seed] of Object.entries(seeds)) {
        for (const side of order(i + 1)) pair[side][name] = await measure[side](name, seed);
      }
      if (i >= 0) pairs.push(pair);
    }
  }));
}

const summary = {};
for (const name of Object.keys(pairs[0].base)) {
  const medians = key => ['base', 'trial'].map(side => stats(pairs.map(pair => pair[side][name][key])).median);
  const wins = pairs.filter(({ base, trial }) => trial[name].p50 < base[name].p50).length;
  summary[name] = { p50: medians('p50'), p95: medians('p95'), wins };
}
console.log(JSON.stringify({ node: process.version, arch: process.arch, mode, units: 'us', summary, pairs }, null, 2));

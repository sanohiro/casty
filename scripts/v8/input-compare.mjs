// Node 22+. Run on two trusted casty checkouts. No extra dependencies.
// node input-compare.mjs /path/to/stock /path/to/trial [pairs=5]
// The child uses casty's real stdin parser with a mock CDP. No Chrome or TTY.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setImmediate as turn } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

function median(a) {
  const b = a.slice().sort((x,y) => x-y);
  return (b[(b.length-1)>>1]+b[b.length>>1])/2;
}

async function measure(root, stalled) {
  const { startInputHandling } = await import(pathToFileURL(resolve(root, 'lib/input.js')).href);
  process.stdout.write = () => true;
  process.stdin.setRawMode = () => {};
  const client = new EventEmitter();
  let gate = stalled, release;
  const events = [];
  client.send = async (method, params) => {
    if (method === 'Page.getNavigationHistory') return { entries: [], currentIndex: 0 };
    events.push(params);
    if (gate && params?.type === 'mouseWheel') {
      gate = false;
      await new Promise(r => { release = r; });
    }
    return {};
  };
  startInputHandling(client, 10, 20, 1.25, { 'ctrl+q': 'quit' }, () => {}, () => {});
  const input = str => process.stdin.emit('data', str);
  const down = '\x1b[<65;30;30M', up = '\x1b[<64;30;30M', move = '\x1b[<35;31;31M';
  const result = {};
  if (stalled) {
    // Keep the first wheel in flight, as in casty's trackpad regression.
    input(down);
    await turn();
    assert.equal(typeof release, 'function');
    for (const [name, chunk, reports] of [
      ['hover', move, 1], ['wheel', down, 1], ['pair', down+move, 2],
      ['burst16', (down+move).repeat(8), 16],
    ]) {
      const batches = [];
      for (let j = -5; j < 15; j++) {
        const start = performance.now();
        for (let i = 0; i < 8192/reports; i++) input(chunk);
        if (j >= 0) batches.push(1000*(performance.now()-start)/8192);
      }
      result['stalled_'+name] = median(batches);
    }
    input(up+'hello'+'\x1b[<0;30;30M\x1b[<32;31;30M\x1b[<0;31;30m');
    release();
    await turn();
    assert.deepEqual(events.filter(e => e.type === 'mouseWheel').map(e => e.deltaY), [100, -100]);
    assert.deepEqual(events.filter(e => e.type === 'mousePressed' || e.type === 'mouseReleased')
      .map(e => e.type), ['mousePressed', 'mouseReleased']);
    assert.ok(events.some(e => e.text === 'hello'));
    return result;
  }
  // Return CDP results immediately and let the queue drain on every turn.
  // Wall time includes the setImmediate handoff, with no pacing or network.
  const wheel = Array.from({length:32}, (_, i) => '\x1b[<' + (i<16?65:64) + ';' + (9+i) + ';22M');
  const mixed = [];
  for (let i = 0; i < 8; i++) {
    const xy = ';' + (12+2*i) + ';20';
    mixed.push('\x1b[<35'+xy+'M', wheel[i*4], '\x1b[<0'+xy+'M', '\x1b[<0'+xy+'m');
  }
  for (const [name, sequence] of [['wheel', wheel], ['mixed', mixed]]) {
    const batches = [];
    for (let j = -5; j < 15; j++) {
      events.length = 0;
      const start = performance.now();
      for (let i = 0; i < 2048; i++) {
        input(sequence[i%32]);
        await turn();
      }
      if (j >= 0) batches.push(1000*(performance.now()-start)/2048);
      // Hover is intentionally throttled. Every wheel and click must survive.
      const delivered = events.filter(e => e.type !== 'mouseMoved');
      const mixedCase = name === 'mixed';
      assert.equal(delivered.length, mixedCase ? 1536 : 2048);
      for (let k = 0; k < delivered.length; k++) {
        const ev = delivered[k];
        const kind = mixedCase ? ['mouseWheel','mousePressed','mouseReleased'][k%3] : 'mouseWheel';
        assert.equal(ev.type, kind);
        const index = mixedCase ? (Math.floor(k/3)%8)*4 : k%32;
        if (kind === 'mouseWheel') {
          assert.equal(ev.deltaY, index < 16 ? 100 : -100);
          assert.equal(ev.x, (8.5+index)*8);
          assert.equal(ev.y, 328);
        } else {
          assert.equal(ev.buttons, kind === 'mousePressed' ? 1 : 0);
          assert.equal(ev.x, (11.5+index/2)*8);
          assert.equal(ev.y, 296);
        }
      }
    }
    result['flow_'+name] = median(batches);
  }
  return result;
}

if (process.argv[2] === '--child') {
  const data = await measure(process.argv[3], process.argv[4] === 'stalled');
  writeFileSync(1, JSON.stringify(data));
  process.exit(0);
}
const [a, b, count = '5'] = process.argv.slice(2), pairs = Number(count);
assert.ok(a && b && Number.isInteger(pairs) && pairs > 0,
  'Usage: node input-compare.mjs /path/to/stock /path/to/trial [pairs=5]');
const home = mkdtempSync(join(tmpdir(), 'casty-input-lab-'));
const runs = [[], []];
try {
  for (let i = 0; i < pairs; i++) for (const index of (i%2 ? [1,0] : [0,1])) {
    const record = {};
    for (const mode of ['stalled','flow']) {
      const child = spawnSync(process.execPath, [
        fileURLToPath(import.meta.url), '--child', resolve([a,b][index]), mode
      ], {
        cwd:home, encoding:'utf8', timeout:60000,
        env:{ HOME:home, PATH:process.env.PATH, TERM_PROGRAM:'kitty', LANG:'en_US.UTF-8' },
      });
      if (child.error) throw child.error;
      assert.equal(child.status, 0, child.stderr);
      Object.assign(record, JSON.parse(child.stdout));
    }
    runs[index].push(record);
  }
} finally {
  rmSync(home, {recursive:true, force:true});
}
const summary = Object.keys(runs[0][0]).map(name => {
  const [stock,trial] = runs.map(series => median(series.map(v => v[name])));
  return {name, stock_us:stock, trial_us:trial, reduction_pct:100*(1-trial/stock)};
});
console.log(JSON.stringify({node:process.version, v8:process.versions.v8, pairs,
  units:'microseconds per input report, median per child then across pairs', summary,
  runs:{stock:runs[0],trial:runs[1]}}, null, 2));

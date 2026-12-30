// Replay decoded CDP strings with optional inline output and immediate or delayed DA1.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { resolve } from 'node:path';

const [root = '.', mode = 'all', count = '256', bytes = '1249588', path = 'browser'] = process.argv.slice(2);
assert.ok(['browser', 'inline', 'pending'].includes(path));
const loops = Number(count), length = Number(bytes);
assert.ok(Number.isSafeInteger(loops) && loops > 0 && Number.isSafeInteger(length) && length >= 64);
delete process.env.TMUX;
process.env.CASTY_PARTIAL = '0';
process.env.CASTY_TRACE_MOUSE = '0';
process.env.CASTY_TRANSPORT = 'inline';
const { startScreencast } = await import(resolve(root, 'lib/browser.js'));
const kitty = path === 'browser' ? null : await import(resolve(root, 'lib/kitty.js'));
const write = process.stdout.write;
let queued = 0, sent = 0, writes = 0, dropped = 0;
if (kitty) {
  kitty.setDisplaySize(128, 32, false);
  process.stdout.write = chunk => {
    sent += chunk.length;
    queued++;
    writes++;
    return true;
  };
}
function acknowledge() {
  if (!queued) return;
  queued--;
  kitty.frameAcknowledged();
}

const client = new EventEmitter();
let acks = 0, shown = 0, expected, moved, latest;
client.send = async method => { if (method === 'Page.screencastFrameAck') acks++; };
const cast = await startScreencast(client, {
  width: 1280, height: 720, motion: true, playback: false,
  onFrame(data, scroll) {
    shown++;
    if (expected !== undefined) {
      assert.equal(data, expected);
      assert.equal(scroll, moved);
    }
    if (kitty?.sendFrame(data, scroll)) dropped++;
    if (path === 'inline' || shown % 8 === 0) acknowledge();
  },
});

function images(n, change, vary = false) {
  return Array.from({ length: 8 }, (_, i) => {
    const data = Buffer.alloc(n + (vary ? 4 * i : 0), 65);
    if (change) data[change] = 66 + i;
    return data.toString('latin1');
  });
}

const cases = {
  crc: () => images(length, length - 20),
  middle: () => images(length, length >> 1),
  early: () => images(length, 42),
  same: () => images(length),
  // A previous equal fixture would keep its own string in the browser cache.
  identity: () => Array(8).fill(Buffer.alloc(length, 66).toString('latin1')),
  resized: () => images(length, 0, true),
  small: () => images(384, 100),
  shortRepeat: () => images(3176),
  transitions: () => [images(length)[0], ...images(length, length - 20).slice(1, 3),
    ...images(length, length >> 1).slice(2, 4), ...images(length, 0, true).slice(5)],
};

function run(source, times, verify) {
  let total = 0;
  for (let i = 0; i < times; i++) {
    const data = source[i & 7];
    total += data.length;
    const scrollOffsetY = i >> 2;
    if (verify) {
      expected = data;
      moved = latest !== undefined && latest !== scrollOffsetY;
      latest = scrollOffsetY;
    }
    client.emit('Page.screencastFrame', {
      data, sessionId: i, metadata: { scrollOffsetY, scrollOffsetX: 0, deviceWidth: 1280, deviceHeight: 720 },
    });
  }
  while (queued) acknowledge();
  return total;
}

try {
  assert.ok(mode === 'all' || Object.hasOwn(cases, mode));
  run(images(1024, 180), 512, true);
  for (const [name, source] of Object.entries(cases)) {
    if (mode !== 'all' && mode !== name) continue;
    const fixture = source();
    run(fixture, 16, true);
    expected = undefined;
    acks = shown = sent = writes = dropped = 0;
    const start = performance.now(), cpu = process.cpuUsage();
    const total = run(fixture, loops, false);
    const elapsed = performance.now() - start, usage = process.cpuUsage(cpu);
    assert.equal(acks, loops);
    assert.equal(shown, loops);
    latest = (loops - 1) >> 2;
    write.call(process.stdout, JSON.stringify({ root, node: process.version, path, name, shown, total, sent, writes, dropped,
      elapsed, cpu: (usage.user + usage.system) / loops, ...usage }) + '\n');
  }
} finally {
  process.stdout.write = write;
  await cast.cleanup();
  kitty?.cleanup();
}

import { enableTimers } from '../scripts/mock-timers.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { decodePng } from '../scripts/e2e/harness.mjs';
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import childProcess, { spawnSync } from 'node:child_process';
import fs, { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

import { transferContext } from '../lib/config.js';

const moduleUrl = new URL('../lib/kitty.js', import.meta.url);
const CURSOR_HOME = '\x1b[2;1H';
const DA1 = '\x1b[c'; // Flow control query after each frame

function tmuxWrap(seq) {
  return `\x1bPtmux;${seq.replaceAll('\x1b', '\x1b\x1b')}\x1b\\`;
}

async function withKitty(env, fn) {
  const keys = ['TMUX', 'TMUX_PANE', 'ZELLIJ', 'HERDR_PANE_ID', 'TERM_PROGRAM', 'CASTY_TRANSPORT', 'SSH_CONNECTION', 'SSH_CLIENT', 'SSH_TTY'];
  function apply(values) {
    for (const key of keys) {
      if (values[key] === undefined) delete process.env[key];
      else process.env[key] = values[key];
    }
  }
  const saved = { ...process.env };
  try {
    apply({ TERM_PROGRAM: 'kitty', ...env });
    const kitty = await import(`${moduleUrl.href}?test=${Date.now()}-${Math.random()}`);
    kitty.configureImageLayer('auto');
    return await fn(kitty);
  } finally { apply(saved); }
}

function captureStdout(fn) {
  const chunks = [];
  const originalWrite = process.stdout.write;

  process.stdout.write = (chunk, encoding, callback) => {
    const text = typeof chunk === 'string'
      ? chunk
      : chunk.toString(typeof encoding === 'string' ? encoding : undefined);
    chunks.push(text);

    if (typeof encoding === 'function') encoding();
    if (typeof callback === 'function') callback();
    return true;
  };

  try {
    fn();
    return chunks.join('');
  } finally {
    process.stdout.write = originalWrite;
  }
}

test('clearScreen keeps raw kitty output outside tmux', async () => {
  await withKitty({}, (kitty) => {
    const output = captureStdout(() => kitty.clearScreen());
    assert.equal(output, '\x1b_Ga=d,d=A,q=2;\x1b\\\x1b[2J\x1b[H');
  });
});

test('clearScreen only deletes this window’s image inside tmux', async () => {
  await withKitty({ TMUX: '/tmp/tmux-1/default,1,0' }, (kitty) => {
    captureStdout(() => kitty.sendFrame('abc'));
    const cleared = captureStdout(() => kitty.clearScreen());
    const remove = (n) => `\x1b_Ga=d,d=I,i=${kitty.windowImageId(n)},q=2;\x1b\\`;
    assert.equal(cleared, tmuxWrap([1, 2, 3, 4, 5, 6, 7, 8].map(remove).join('')) + '\x1b[2J\x1b[H');
  });
});

test('sendFrame emits raw inline kitty graphics outside tmux', async () => {
  await withKitty({}, (kitty) => {
    kitty.setDisplaySize(10, 5);
    const output = captureStdout(() => kitty.sendFrame('abc'));
    assert.equal(output, `${CURSOR_HOME}\x1b_Ga=T,f=100,q=2,C=1,i=1,c=10,r=5,z=-1073741826;abc\x1b\\${DA1}`);
  });
});

test('a sliced frame finishes before resize and never overwrites a queued stream write', async () => {
  await withKitty({ CASTY_TRANSPORT: 'inline' }, kitty => {
    kitty.finishTransportProbe();
    const stdout = process.stdout;
    const tty = Object.getOwnPropertyDescriptor(stdout, 'isTTY');
    const writeSync = fs.writeSync, write = stdout.write;
    const queued = [], sent = [];
    let pause = true;
    try {
      Object.defineProperty(stdout, 'isTTY', { value: true, configurable: true });
      stdout.write = data => { if (Buffer.isBuffer(data)) queued.push(data); return true; };
      fs.writeSync = (fd, buffer, offset, length) => {
        if (pause) { pause = false; return 0; }
        sent.push(Buffer.from(buffer.subarray(offset, offset + length)));
        return length;
      };
      syncBuiltinESMExports();
      kitty.sendFrame('A'.repeat(100000));
      assert.ok(stdout.writableCorked);
      kitty.sendFrame('B'.repeat(90000));
      kitty.clearForResize();
      kitty.frameAcknowledged();
      assert.equal(stdout.writableCorked, 0);
      stdout.cork();
      try { kitty.sendFrame('C'.repeat(85000)); }
      finally { stdout.uncork(); }
      kitty.frameAcknowledged();
      kitty.sendFrame('D'.repeat(80000));
      kitty.holdFrames();
      const payloads = chunks => [...Buffer.concat(chunks).toString()
        .replaceAll(/\x1b\\\x1b_Gm=[01];/g, '').matchAll(/a=T,[^;]*;([^\x1b]+)/g)].map(m => m[1]);
      assert.deepEqual(payloads(sent), ['A'.repeat(100000), 'D'.repeat(80000)]);
      assert.deepEqual(payloads(queued), ['C'.repeat(85000)]);
    } finally {
      kitty.cleanup();
      fs.writeSync = writeSync;
      syncBuiltinESMExports();
      stdout.write = write;
      if (tty) Object.defineProperty(stdout, 'isTTY', tty);
      else delete stdout.isTTY;
    }
  });
});

test('a resize holds the display until the first frame, or a timeout without one', async t => {
  enableTimers(t.mock, { apis: ['setTimeout'] });
  await withKitty({}, kitty => {
    assert.equal(captureStdout(() => kitty.clearForResize()), '\x1b[?2026h\x1b[1;1H\x1b[J');
    assert.equal(captureStdout(() => kitty.clearForResize()), '\x1b[1;1H\x1b[J');
    const frame = captureStdout(() => kitty.sendFrame('abc'));
    assert.ok(frame.endsWith(`abc\x1b\\\x1b[?2026l${DA1}`));
    kitty.frameAcknowledged();
    assert.ok(!captureStdout(() => kitty.sendFrame('abd')).includes('2026'));
    kitty.frameAcknowledged();
    captureStdout(() => kitty.clearForResize());
    assert.equal(captureStdout(() => t.mock.timers.tick(300)), '\x1b[?2026l');
    assert.equal(captureStdout(() => kitty.endSync()), '');
    kitty.cleanup();
  });
  await withKitty({ TMUX: '/tmp/tmux-1000/default,1,0' }, kitty => {
    assert.equal(captureStdout(() => kitty.clearForResize()), '\x1b[1;1H\x1b[J');
    kitty.cleanup();
  });
});

test('frame output preserves a visible prompt cursor and cleanup releases the cached frame and timer', async t => {
  await withKitty({}, kitty => {
    const timers = t.mock.method(globalThis, 'setTimeout');
    const cleared = t.mock.method(globalThis, 'clearTimeout');
    captureStdout(() => kitty.showCursor());
    const output = captureStdout(() => kitty.sendFrame('frame'));
    assert.ok(output.startsWith('\x1b7' + CURSOR_HOME));
    assert.ok(output.endsWith('\x1b8'));
    kitty.frameAcknowledged();
    assert.equal(captureStdout(() => kitty.sendFrame('frame')), '');
    kitty.cleanup();
    const expiry = timers.mock.calls.find(call => call.arguments[1] === 5000).result;
    assert.ok(cleared.mock.calls.some(call => call.arguments[0] === expiry));
    assert.notEqual(captureStdout(() => kitty.sendFrame('frame')), '');
    kitty.cleanup();
  });
});

test('sendFrame wraps chunked inline kitty graphics for tmux', async () => {
  await withKitty({ TMUX: '/tmp/tmux-1/default,1,0' }, (kitty) => {
    kitty.setDisplaySize(10, 5);
    const payload = 'a'.repeat(5000);
    const sequence = [
      `\x1b_Ga=T,f=100,q=2,C=1,i=${kitty.windowImageId(1)},c=10,r=5,z=-1073741826,m=1;${payload.slice(0, 4096)}\x1b\\`,
      `\x1b_Gm=0;${payload.slice(4096)}\x1b\\`,
    ].join('');

    const output = captureStdout(() => kitty.sendFrame(payload));
    assert.equal(output, `${CURSOR_HOME}${tmuxWrap(sequence)}${tmuxWrap(DA1)}`);
  });
});

test('sendFrame wraps file transfer mode for tmux', async () => {
  await withKitty({ TMUX: '/tmp/tmux-1/default,1,0', TERM_PROGRAM: 'kitty', CASTY_TRANSPORT: 'file' }, (kitty) => {
    kitty.setDisplaySize(10, 5);
    const output = captureStdout(() => kitty.sendFrame('YWJj'));
    const tmpPathB64 = output.match(/;([A-Za-z0-9+/=]+)\x1b\x1b\\/)[1];
    const tmpPath = Buffer.from(tmpPathB64, 'base64').toString();

    assert.equal(
      output,
      `${CURSOR_HOME}${tmuxWrap(`\x1b_Ga=T,f=100,t=f,q=2,C=1,i=${kitty.windowImageId(1)},c=10,r=5,z=-1073741826;${tmpPathB64}\x1b\\`)}${tmuxWrap(DA1)}`,
    );
    // Frame file is private and holds the decoded image bytes
    assert.ok(tmpPath.startsWith(tmpdir()) || (process.platform === 'linux' && tmpPath.startsWith('/dev/shm/')));
    assert.equal(readFileSync(tmpPath, 'utf8'), 'abc');
    assert.equal(statSync(tmpPath).mode & 0o777, 0o600);

    // A tmp cleaner may remove the frame directory between two writes.
    rmSync(dirname(tmpPath), { recursive: true });
    kitty.frameAcknowledged();
    const next = captureStdout(() => kitty.sendFrame('ZGVm'));
    const path = Buffer.from(next.match(/;([A-Za-z0-9+/=]+)\x1b\x1b\\/)[1], 'base64').toString();
    assert.equal(readFileSync(path, 'utf8'), 'def');
    assert.notEqual(dirname(tmpPath), dirname(path));
    kitty.cleanup();
  });
});

for (const TERM_PROGRAM of ['ghostty', 'kitty', 'bcon']) {
  for (const TMUX of [undefined, '/tmp/tmux-test']) {
    test(`frame replacement keeps the old image until transfer completes (${TERM_PROGRAM}, tmux=${!!TMUX})`, async () => {
      await withKitty({ TERM_PROGRAM, TMUX }, kitty => {
        try {
          kitty.setDisplaySize(20, 10);
          const send = data => { kitty.frameAcknowledged(); return captureStdout(() => kitty.sendFrame(data)); };
          send('a'.repeat(9000));
          const ack = TMUX ? tmuxWrap(DA1) : DA1;
          const output = send('b'.repeat(9000));
          assert.ok(output.endsWith(ack));
          const frame = output.slice(CURSOR_HOME.length, -ack.length);
          const raw = TMUX ? frame.slice(7, -2).replaceAll('\x1b\x1b', '\x1b') : frame;
          assert.ok(raw.startsWith('\x1b_Ga=T,') && raw.includes(`i=${kitty.windowImageId(2)},c=20,r=10`));
          assert.ok(raw.endsWith(`\x1b_Ga=d,d=i,i=${kitty.windowImageId(1)},q=2;\x1b\\`));
          if (kitty.transport === 'inline') {
            assert.ok(raw.indexOf('\x1b_Gm=0;') < raw.indexOf('a=d,d=i'));
          }
          assert.equal(send('b'.repeat(9000)), '');
          const next = send('c'.repeat(9000));
          assert.ok(next.includes(`i=${kitty.windowImageId(1)},c=20,r=10`));
          assert.ok(next.includes(`a=d,d=i,i=${kitty.windowImageId(2)},q=2`));
          captureStdout(() => kitty.clearScreen());
          const reset = send('c'.repeat(9000));
          assert.ok(reset.includes(`i=${kitty.windowImageId(1)},c=20,r=10`));
          assert.doesNotMatch(reset, /a=d/);
        } finally { kitty.cleanup(); }
      });
    });
  }
}

function checksum(body) {
  let crc = 0xffffffff;
  for (const byte of body) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (~crc) >>> 0;
}

function noisePng(seed, width = 64, height = 32, edit) {
  function chunk(type, data) {
    const body = Buffer.concat([Buffer.from(type), data]);
    const result = Buffer.alloc(body.length + 8);
    result.writeUInt32BE(data.length);
    body.copy(result, 4);
    result.writeUInt32BE(checksum(body), result.length - 4);
    return result;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const pixels = Buffer.alloc((width * 3 + 1) * height);
  for (let i = 0; i < pixels.length; i++) {
    if (i % (width * 3 + 1) === 0) continue;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    pixels[i] = seed >>> 24;
  }
  edit?.(pixels);
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

test('a large first paint replaces a solid base without penalizing small edits', async () => {
  const worker = new Worker(new URL('../lib/png-patch.js', import.meta.url));
  const width = 800, height = 600, stride = width * 3 + 1;
  async function compare(seed, data) {
    worker.postMessage({ seed, data, cols: 80, rows: 30 });
    return (await once(worker, 'message'))[0];
  }
  try {
    for (const filter of [0, 2]) {
      const frame = (paint, dot, uniform = true) => noisePng(42, width, height, bytes => {
        for (let y = 0; y < height; y++) {
          const pos = y * stride;
          bytes[pos] = filter;
          const start = paint && y >= 20 && y < 40 ? 300 : 0;
          bytes.fill(filter && y ? 0 : 255, pos + 1 + start, pos + stride);
        }
        if (!uniform) bytes[bytes.length - 1]--;
        if (dot) {
          bytes[100 * stride + 1]++;
          if (filter) bytes[101 * stride + 1]--;
        }
      });
      const blank = frame(false, false);
      assert.equal((await compare(blank, frame(false, true))).length, 1);
      assert.equal((await compare(frame(false, false, false), frame(true, false, false))).length, 1);
      assert.equal(await compare(blank, frame(true, false)), undefined);
      const updated = frame(true, true);
      const [patch] = await compare(undefined, updated);
      assert.deepEqual([patch.col, patch.row, patch.cols, patch.rows], [0, 5, 1, 1]);
      const crop = decodePng(Buffer.from(patch.data, 'base64'));
      const full = decodePng(Buffer.from(updated, 'base64'));
      for (let y = 0; y < 20; y++) {
        for (let x = 0; x < 10; x++) assert.deepEqual(crop.px(x, y), full.px(x, 100 + y));
      }
    }
  } finally { worker.postMessage({ close: true }); }
});

test('a failed PNG seed cannot reply on behalf of the next comparison', async () => {
  const worker = new Worker(new URL('../lib/png-patch.js', import.meta.url));
  try {
    const seed = noisePng(42, 400, 200);
    const broken = Buffer.from(seed, 'base64');
    broken[41] = 0; // Invalid zlib header in the first IDAT.
    worker.postMessage({ seed: broken.toString('base64') });
    worker.postMessage({ seed, data: seed, cols: 40, rows: 10 });
    const [patches] = await once(worker, 'message');
    assert.deepEqual(patches, []);
  } finally { await worker.terminate(); }
});

test('PNG workers close cleanly with a seed in flight', async () => {
  const seed = noisePng(42, 400, 200);
  for (let i = 0; i < 3; i++) {
    const worker = new Worker(new URL('../lib/png-patch.js', import.meta.url));
    const exit = once(worker, 'exit');
    worker.postMessage({ seed });
    worker.postMessage({ close: true });
    assert.deepEqual(await exit, [0]);
  }
});

test('the PNG worker returns a reusable buffer after failed and successful comparisons', async () => {
  const worker = new Worker(new URL('../lib/png-patch.js', import.meta.url));
  try {
    const seed = noisePng(42, 400, 200);
    let input = Buffer.allocUnsafeSlow(seed.length);
    for (const data of ['iVBORw0KGgoAAAANSUhEUg==', seed]) {
      const bytes = input.subarray(0, input.write(data, 'base64'));
      worker.postMessage({ seed, data: bytes, wireSize: data.length, cols: 40, rows: 10 }, [input.buffer]);
      assert.equal(input.byteLength, 0);
      const [{ patch, buffer }] = await once(worker, 'message');
      assert.deepEqual(patch, data === seed ? [] : null);
      input = Buffer.from(buffer);
      const original = Buffer.from(data, 'base64');
      assert.deepEqual(input.subarray(0, original.length), original);
      assert.equal(input.length, seed.length);
    }
  } finally { await worker.terminate(); }
});

test('PNG Up comparisons preserve changes through unchanged filtered rows', async () => {
  const worker = new Worker(new URL('../lib/png-patch.js', import.meta.url));
  const width = 200, height = 100, stride = width * 3 + 1;
  const frame = (first, end) => noisePng(42, width, height, pixels => {
    // Add the same offset down a column. Only its ends differ after filtering.
    for (let row = first; row < end; row++) pixels[row * stride + 32] += 128;
    for (let row = height - 1; row >= 0; row--) {
      pixels[row * stride] = 2;
      if (row) for (let i = 1; i < stride; i++) pixels[row * stride + i] -= pixels[(row - 1) * stride + i];
    }
  });
  try {
    const seed = frame(0, 0);
    for (const [first, end] of [[20, 40], [20, 100], [0, 1], [99, 100]]) {
      const data = frame(first, end);
      worker.postMessage({ seed, data, cols: 20, rows: 10 });
      const [patches] = await once(worker, 'message');
      const patch = patches?.[0];
      assert.equal(patch.col, 1);
      assert.equal(patch.cols, 1);
      assert.equal(patch.row, Math.floor(first / 10));
      assert.equal(patch.rows, Math.ceil(end / 10) - patch.row);
      const expected = decodePng(Buffer.from(data, 'base64'));
      const bytes = Buffer.from(patch.data, 'base64');
      for (let at = 8; at < bytes.length;) {
        const end = at + 8 + bytes.readUInt32BE(at);
        assert.equal(bytes.readUInt32BE(end), checksum(bytes.subarray(at + 4, end)));
        at = end + 4;
      }
      const actual = decodePng(bytes);
      for (let y = 0; y < actual.height; y++) {
        for (let x = 0; x < actual.width; x++) assert.deepEqual(actual.px(x, y), expected.px(x + 10, y + patch.row * 10));
      }
    }
  } finally { await worker.terminate(); }
});

test('expanding PNG edges include one-byte changes beyond cell boundaries', async () => {
  const worker = new Worker(new URL('../lib/png-patch.js', import.meta.url));
  try {
    const seed = noisePng(42, 400, 200);
    for (const step of [63, 64, 65, 255]) {
      const data = noisePng(42, 400, 200, pixels => {
        for (const [row, inset] of [[40, step], [41, 0]]) {
          const start = row * 1201 + 1;
          for (let x = 299 + inset; x < 901 - inset; x++) pixels[start + x] ^= 1;
        }
      });
      worker.postMessage({ seed, data, cols: 40, rows: 10 });
      const [patches] = await once(worker, 'message');
      assert.deepEqual(patches.map(p => [p.col, p.row, p.cols, p.rows]), [[9, 2, 22, 1]]);
      const crop = decodePng(Buffer.from(patches[0].data, 'base64'));
      const full = decodePng(Buffer.from(data, 'base64'));
      for (let x = 0; x < crop.width; x++) assert.deepEqual(crop.px(x, 1), full.px(x + 90, 41));
    }
  } finally { worker.postMessage({ close: true }); }
});

test('Up crops retain exact pixels across row changes, gaps and reseeding', async () => {
  const worker = new Worker(new URL('../lib/png-patch.js', import.meta.url));
  const width = 128, height = 140, stride = width * 3 + 1;
  try {
    for (const id of [42, 91]) {
      const frame = (y, x, w) => noisePng(id, width, height, bytes => {
        for (let j = 0; j < height; j++) bytes[j * stride] = 2;
        // Change one scanline and cancel it on the next. The crop's
        // first row still needs the full history above the changed line.
        for (let i = x * 3; i < (x + w) * 3; i++) {
          bytes[y * stride + 1 + i] += 173;
          bytes[(y + 1) * stride + 1 + i] -= 173;
        }
      });
      worker.postMessage({ seed: frame(0, 0, 0) });
      // Seven-pixel cells exercise both directions and the scalar tail.
      for (const [row, x, w] of [[11, 8, 80], [14, 16, 48], [12, 24, 32],
        // Row 16 covers both ends but not the middle. Row 15 must
        // reconstruct the whole span before it can fill the gap on 16.
        [16, 8, 16], [16, 56, 16], [15, 8, 64], [16, 8, 64],
        [13, 8, 64], [2, 8, 64],
        // Leave a nearby, fully covering span for the next seed's first
        // request. Reusing it across that boundary would corrupt row 11.
        [9, 8, 80]]) {
        const data = frame(row * 7, x, w);
        worker.postMessage({ data, cols: 16, rows: 20, local: true });
        const [parts] = await once(worker, 'message');
        assert.equal(parts?.length, 1);
        const crop = decodePng(Buffer.from(parts[0].data));
        const full = decodePng(Buffer.from(data, 'base64'));
        assert.deepEqual([parts[0].col, parts[0].row, crop.width, crop.height], [x / 8, row, w, 7]);
        for (let dy = 0; dy < 7; dy++) {
          for (let dx = 0; dx < w; dx++) assert.deepEqual(crop.px(dx, dy), full.px(x + dx, row * 7 + dy));
        }
      }
    }
  } finally {
    worker.postMessage({ close: true });
    await once(worker, 'exit');
  }
});

test('PNG crops respect the local and inline area limits after cell alignment', async () => {
  const worker = new Worker(new URL('../lib/png-patch.js', import.meta.url));
  const seed = noisePng(42, 400, 200);
  try {
    for (const local of [true, false]) {
      const limit = local ? 50 : 100;
      for (const extra of [0, 1]) {
        const data = noisePng(42, 400, 200, pixels => {
          for (let y = 40; y < 40 + limit + extra; y++) pixels.fill(128, y * 1201 + 1, (y + 1) * 1201);
        });
        worker.postMessage({ seed, data, cols: 40, rows: 20, local });
        const [patches] = await once(worker, 'message');
        if (extra) assert.ok(!patches);
        else assert.deepEqual(patches.map(p => [p.col, p.row, p.cols, p.rows]), [[0, 4, 40, limit / 10]]);
      }
    }
  } finally { await worker.terminate(); }
});

test('PNG patches group vertical bands and split around a central sprite', async () => {
  const worker = new Worker(new URL('../lib/png-patch.js', import.meta.url));
  const width = 400, height = 240, stride = 3 * width + 1;
  const scenes = [
    // The first three bands are much cheaper to combine than the last three.
    { cells: [[35, 1], [35, 5], [35, 9], [2, 14], [29, 22]], area: 11 },
    { cells: [[1, 10], [19, 10], [37, 10]], area: 3 },
    { cells: [[1, 10], [4, 10], [19, 10], [37, 10]], area: 6 },
  ];
  try {
    for (const up of [false, true]) {
      const frame = cells => noisePng(49, width, height, pixels => {
        for (const [x, y] of cells) pixels[(y * 10 + 3) * stride + x * 30 + 5] ^= 255;
        if (!up) return;
        for (let y = height - 1; y >= 0; y--) {
          pixels[y * stride] = 2;
          if (y) for (let i = 1; i < stride; i++) pixels[y * stride + i] -= pixels[(y - 1) * stride + i];
        }
      });
      const seed = frame([]);
      for (const { cells, area } of scenes) {
        const data = frame(cells);
        const expected = decodePng(Buffer.from(data, 'base64'));
        for (const local of [false, true]) {
          worker.postMessage({ seed, data, cols: 40, rows: 24, local });
          const [parts] = await once(worker, 'message');
          assert.equal(parts?.length, 3);
          assert.equal(parts.reduce((sum, p) => sum + p.rows * p.cols, 0), area);
          for (const [x, y] of cells) {
            assert.ok(parts.some(p => x >= p.col && x < p.col + p.cols && y >= p.row && y < p.row + p.rows));
          }
          for (const p of parts) {
            const img = decodePng(Buffer.from(p.data, 'base64'));
            assert.deepEqual([img.width, img.height], [p.cols * 10, p.rows * 10]);
            for (let y = 0; y < img.height; y++) {
              for (let x = 0; x < img.width; x++) assert.deepEqual(img.px(x, y), expected.px(x + 10 * p.col, y + 10 * p.row));
            }
          }
        }
      }
    }
  } finally { await worker.terminate(); }
});

test('opposite sidebars with an unchanged center still use narrow patches', async () => {
  const worker = new Worker(new URL('../lib/png-patch.js', import.meta.url));
  try {
    const seed = noisePng(31, 200, 100);
    const data = noisePng(31, 200, 100, pixels => {
      for (let y = 0; y < 100; y++) {
        pixels[y * 601 + 1]++;
        pixels[y * 601 + 600]++;
      }
    });
    worker.postMessage({ seed, data, cols: 20, rows: 10, local: true });
    const [parts] = await once(worker, 'message');
    assert.deepEqual(parts.map(p => [p.col, p.row, p.cols, p.rows]), [[0, 0, 1, 10], [19, 0, 1, 10]]);
  } finally { await worker.terminate(); }
});

test('large local comparisons reuse full-frame storage only when it fits', async t => {
  const post = t.mock.method(Worker.prototype, 'postMessage');
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  await withKitty({ CASTY_TRANSPORT: 'file' }, async kitty => {
    kitty.setDisplaySize(100, 36);
    const send = data => {
      now += 400;
      return frameOutput(kitty, data, false, () => { now += 32; });
    };
    const request = () => post.mock.calls.at(-1).arguments[0];
    try {
      await send(noisePng(5, 400, 200));
      const base = noisePng(6, 1000, 720);
      const edit = noisePng(6, 1000, 720, pixels => { pixels[1] ^= 1; });
      const next = noisePng(7, 1000, 720);
      assert.ok(Buffer.byteLength(base, 'base64') > 2 * 1024 * 1024);
      assert.equal(readFileSync(filePath(await send(base)), 'base64'), base);
      assert.equal(typeof request().data, 'string');
      const crop = decodePng(readFileSync(filePath(await send(edit))));
      assert.equal(crop.width, 10);
      assert.ok(Buffer.isBuffer(request().data));
      assert.equal(request().data.byteLength, 0);
      assert.equal(request().wireSize, edit.length);
      assert.equal(readFileSync(filePath(await send(next)), 'base64'), next);
      assert.ok(Buffer.isBuffer(request().data));
      assert.equal(request().data.byteLength, 0);
      assert.equal(request().wireSize, next.length);
    } finally { kitty.cleanup(); }
  });
});

for (const mode of ['inline', 'file', 'shm']) {
  test(`a full-frame miss sends only the newest queued PNG over ${mode}`, {
    skip: mode === 'shm' && (process.platform !== 'linux' || !existsSync('/dev/shm')),
  }, async t => {
    let now = 1000;
    t.mock.method(Date, 'now', () => now);
    await withKitty({ CASTY_TRANSPORT: mode }, async kitty => {
      kitty.setDisplaySize(40, 10);
      const [base, miss, latest] = [31, 32, 33].map(seed => noisePng(seed, 400, 200));
      try {
        await frameOutput(kitty, base, false, () => { now += 40; });
        // Queue the next image before the half-reply deadline.
        assert.equal(captureStdout(() => kitty.sendFrame(miss)), '');
        now += 1;
        const sent = await frameOutput(kitty, latest, false, () => { now += 40; });
        if (mode === 'inline') assert.ok(sent.includes(latest.slice(0, 128)));
        else {
          const path = mode === 'file' ? filePath(sent)
            : '/dev/shm' + Buffer.from(sent.match(/t=s,[^;]+;([^\x1b]+)/)[1], 'base64').toString();
          assert.ok(readFileSync(path, 'base64') === latest);
        }
        // The worker promoted the skipped miss. Re-seed from the actual display.
        now += 300;
        const edit = noisePng(33, 400, 200, pixels => { pixels[1] ^= 1; });
        assert.match(await frameOutput(kitty, edit), /c=1,r=1,/);
      } finally { kitty.cleanup(); }
    });
  });
}

test('a late comparison yields to the latest frame and reuses its worker with a new base', async t => {
  const post = t.mock.method(Worker.prototype, 'postMessage');
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  await withKitty({ CASTY_TRANSPORT: 'inline' }, async kitty => {
    kitty.setDisplaySize(40, 10);
    try {
      captureStdout(() => kitty.sendFrame(noisePng(10, 400, 200)));
      now += 40;
      kitty.frameAcknowledged();
      const late = noisePng(11, 400, 200), latest = noisePng(12, 400, 200);
      assert.equal(captureStdout(() => kitty.sendFrame(late)), '');
      const worker = post.mock.calls.at(-1).this;
      worker.ref();
      const discarded = once(worker, 'message');
      now += 21;
      const out = captureStdout(() => kitty.sendFrame(latest));
      assert.ok(out.includes(latest.slice(0, 128)));
      assert.ok(!out.includes(late.slice(0, 128)));
      assert.equal(out.split(DA1).length, 2);
      kitty.frameAcknowledged();
      // Even after the deadline, a stale reply must never claim a new frame.
      now += 1100;
      const next = noisePng(13, 400, 200);
      assert.ok(captureStdout(() => kitty.sendFrame(next)).includes(next.slice(0, 128)));
      kitty.frameAcknowledged();
      await discarded;
      const edit = noisePng(13, 400, 200, pixels => { pixels[1] ^= 1; });
      assert.match(await frameOutput(kitty, edit), /z=-1073741825/);
      assert.equal(post.mock.calls.at(-1).this, worker);
      assert.equal(post.mock.calls.at(-1).arguments[0].seed, next);
    } finally { kitty.cleanup(); }
  });
});

test('an isolated late comparison retries immediately, repeated misses back off until a cheap patch', async t => {
  const post = t.mock.method(Worker.prototype, 'postMessage');
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  await withKitty({ CASTY_TRANSPORT: 'inline' }, async kitty => {
    kitty.setDisplaySize(20, 10);
    let index = 0;
    const edit = () => noisePng(17, 200, 100, pixels => { pixels[1] = ++index; });
    const send = () => frameOutput(kitty, edit(), false, () => { now += 40; });
    async function miss() {
      assert.equal(captureStdout(() => kitty.sendFrame(edit())), '');
      const worker = post.mock.calls.at(-1).this;
      worker.ref();
      const stale = once(worker, 'message');
      now += 41;
      const latest = edit();
      assert.ok(captureStdout(() => kitty.sendFrame(latest)).includes(latest.slice(0, 128)));
      now += 40;
      kitty.frameAcknowledged();
      await stale;
    }
    try {
      await send();
      await miss();
      assert.match(await send(), /z=-1073741825/);
      for (let i = 0; i < 3; i++) await miss();
      // Keep the source active throughout the 500 ms interval.
      for (let i = 0; i < 3; i++) {
        assert.doesNotMatch(await send(), /z=-1073741825/);
        now += 120;
      }
      assert.match(await send(), /z=-1073741825/);
      await miss();
      assert.match(await send(), /z=-1073741825/);
    } finally { kitty.cleanup(); }
  });
});

test('inline patches keep a full reply budget even after removing the last overlay', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  await withKitty({ CASTY_TRANSPORT: 'inline' }, async kitty => {
    kitty.setDisplaySize(20, 10);
    const edit = i => noisePng(17, 200, 100, pixels => { pixels[1] = i; });
    try {
      await frameOutput(kitty, edit(0), false, () => { now += 100; });
      assert.match(await frameOutput(kitty, edit(1)), /z=-1073741825/);
      assert.doesNotMatch(await frameOutput(kitty, edit(0)), /a=T/);
      assert.equal(captureStdout(() => {
        kitty.sendFrame(edit(2));
        now += 60;
        assert.equal(kitty.sendFrame(edit(3)), false);
        now += 30;
        assert.equal(kitty.sendFrame(edit(4)), false);
      }), '');
      now += 10;
      const latest = edit(5);
      assert.ok(captureStdout(() => kitty.sendFrame(latest)).includes(latest.slice(0, 128)));
      kitty.frameAcknowledged();
    } finally { kitty.cleanup(); }
  });
});

test('inline diagnostics time the two outstanding frames in order and keep the newest queue time', () => {
  const dir = mkdtempSync(join(tmpdir(), 'casty-frame-trace-'));
  try {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import * as k from '${moduleUrl.href}';
      let now = 1000;
      Date.now = () => now;
      k.sendFrame('first');
      now += 10;
      k.sendFrame('second');
      now += 10;
      k.sendFrame('queued');
      now += 10;
      k.sendFrame('replacement');
      now += 15;
      k.frameAcknowledged();
      now += 5;
      k.frameAcknowledged();
      now += 5;
      k.frameAcknowledged();
      k.cleanup();
    `], { env: { ...process.env, CASTY_TRANSPORT: 'inline', CASTY_TRACE_MOUSE: '1', CASTY_TRACE_DIR: dir } });
    assert.equal(child.status, 0, child.stderr.toString());
    const events = readFileSync(join(dir, readdirSync(dir).find(f => f.endsWith('.jsonl'))), 'utf8')
      .trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(events.filter(e => e.event === 'frame-ack').map(e => e.wait), [45, 40, 10]);
    assert.deepEqual(events.filter(e => e.event === 'frame-sent').map(e => e.queueMs), [0, 0, 15]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('restoring the base by removing overlays records a zero-byte frame', t => {
  const dir = mkdtempSync(join(tmpdir(), 'casty-restore-trace-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Large synchronous stdin transfers can stall on macOS with Node 24.
  const base = separatedPng(), input = join(dir, 'frames.json');
  writeFileSync(input, JSON.stringify([base, separatedPng(3)]));
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { readFileSync } from 'node:fs';
    import * as kitty from '${moduleUrl.href}';
    ${frameOutput}
    kitty.setDisplaySize(40, 10);
    const [base, edit] = JSON.parse(readFileSync(process.argv[1], 'utf8'));
    for (const frame of [base, edit, base]) await frameOutput(kitty, frame);
    kitty.cleanup();
  `, input], {
    timeout: 10000,
    env: { ...process.env, TMUX: '', CASTY_PARTIAL: '1', CASTY_TRANSPORT: 'inline',
      CASTY_TRACE_MOUSE: '1', CASTY_TRACE_DIR: dir },
  });
  assert.equal(child.status, 0, child.stderr.toString() || child.error?.message);
  const events = readFileSync(join(dir, readdirSync(dir).find(f => f.endsWith('.jsonl'))), 'utf8')
    .trim().split('\n').map(line => JSON.parse(line));
  const frames = events.filter(e => e.event === 'frame-sent');
  assert.deepEqual(frames.map(e => e.images), [1, 3, 0]);
  assert.equal(frames[2].bytes, 0);
  assert.equal(frames[2].fullBytes, base.length);
  assert.equal(frames[2].patch, true);
});

test('scrolling supersedes a pending comparison and survives a held output queue', async () => {
  await withKitty({ CASTY_TRANSPORT: 'inline' }, kitty => {
    kitty.setDisplaySize(40, 10);
    const frames = [0, 1, 2].map(i => noisePng(10, 400, 200, pixels => { pixels[1] = i; }));
    try {
      for (const replace of [true, false]) {
        kitty.resetFrameCache();
        captureStdout(() => kitty.sendFrame(frames[0]));
        kitty.frameAcknowledged();
        assert.equal(captureStdout(() => kitty.sendFrame(frames[1])), '');
        kitty.holdFrames();
        assert.equal(captureStdout(() => kitty.sendFrame(frames[2], true)), '');
        if (replace) kitty.sendFrame(frames[1]);
        const output = captureStdout(() => kitty.holdFrames(false));
        assert.ok(output.includes('c=40,r=10'));
        assert.ok(output.includes(frames[replace ? 1 : 2].slice(0, 128)));
        kitty.frameAcknowledged();
      }
    } finally { captureStdout(() => kitty.cleanup()); }
  });
});

// Two changes in one row and one far below it, all on the same full base.
function separatedPng(shift = 0, up = true) {
  const stride = 1201;
  return noisePng(82, 400, 200, pixels => {
    if (shift) {
      for (const [col, row] of [[shift, 2], [37, 2], [15, 8]]) {
        for (let y = row * 20; y < row * 20 + 20; y++) {
          const start = y * stride + 1 + col * 30;
          pixels.fill(shift, start, start + 30);
        }
      }
    }
    if (up) {
      for (let y = 199; y >= 0; y--) {
        pixels[y * stride] = 2;
        if (y) for (let i = 1; i < stride; i++) pixels[y * stride + i] -= pixels[(y - 1) * stride + i];
      }
    }
  });
}

test('separated changes yield exact crops as the cached PNG prefix grows in both directions', async () => {
  const worker = new Worker(new URL('../lib/png-patch.js', import.meta.url));
  try {
    for (const up of [true, false]) {
      worker.postMessage({ seed: separatedPng(0, up) });
      for (const shift of [5, 2, 10]) {
        worker.postMessage({ data: separatedPng(shift, up), cols: 40, rows: 10, local: true });
        const [parts] = await once(worker, 'message');
        assert.deepEqual(parts.map(p => [p.col, p.row]), [[shift, 2], [15, 8], [37, 2]]);
        for (const part of parts) {
          const img = decodePng(Buffer.from(part.data));
          assert.deepEqual([img.width, img.height, part.cols, part.rows], [10, 20, 1, 1]);
          for (let y = 0; y < 20; y++) {
            for (let x = 0; x < 10; x++) assert.deepEqual(img.px(x, y), [shift, shift, shift]);
          }
        }
      }
    }
  } finally { await worker.terminate(); }
});

test('reusing a compressed band checks the last byte and survives local transfers', async () => {
  const worker = new Worker(new URL('../lib/png-patch.js', import.meta.url));
  try {
    worker.postMessage({ seed: noisePng(43, 400, 200) });
    for (const [value, local] of [[3, true], [3, false], [4, true], [3, true]]) {
      const data = noisePng(43, 400, 200, pixels => {
        pixels[1] ^= value;
        for (let y = 80; y < 100; y++) pixels.fill(7, y * 1201 + 1, y * 1201 + 61);
        pixels[99 * 1201 + 60] = value;
      });
      worker.postMessage({ data, cols: 40, rows: 10, local });
      const [parts] = await once(worker, 'message');
      assert.equal(parts.length, 2);
      const band = decodePng(Buffer.from(parts[1].data, 'base64'));
      assert.deepEqual(band.px(19, 19), [7, 7, value]);
    }
  } finally { await worker.terminate(); }
});

async function frameOutput(kitty, data, moved = false, beforeAck) {
  const original = process.stdout.write;
  const output = [];
  process.stdout.write = value => {
    if (!String(value).startsWith('\x1b')) return original.call(process.stdout, value);
    output.push(String(value));
    return true;
  };
  try {
    kitty.sendFrame(data, moved);
    for (let i = 0; !output.length && i < 200; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(output.length, 1);
    beforeAck?.();
    kitty.frameAcknowledged();
    return output[0];
  } finally { process.stdout.write = original; }
}

for (const mode of ['inline', 'file', 'shm']) {
  test(`unchanged overlays survive updates and retire independently over ${mode}`, {
    skip: mode === 'shm' && (process.platform !== 'linux' || !existsSync('/dev/shm')),
  }, async t => {
    let now = 1000;
    t.mock.method(Date, 'now', () => now);
    await withKitty({ CASTY_TRANSPORT: mode }, async kitty => {
      const scene = (...cells) => noisePng(43, 400, 200, pixels => {
        for (const [row, value] of cells) {
          for (let y = row * 20; y < row * 20 + 20; y++) pixels.fill(value, y * 1201 + 1, y * 1201 + 31);
        }
      });
      async function update(frame, sent, removed) {
        const out = await frameOutput(kitty, frame);
        assert.deepEqual([...out.matchAll(/a=T,[^;]*?i=(\d+),/g)].map(m => +m[1]), sent);
        assert.deepEqual([...out.matchAll(/a=d,d=i,i=(\d+),/g)].map(m => +m[1]), removed);
        assert.equal(out.split(DA1).length, 2);
      }
      try {
        kitty.setDisplaySize(40, 10);
        const base = scene(), first = scene([0, 1], [4, 2], [8, 3]);
        await frameOutput(kitty, base, false, () => { now += 20; });
        await update(first, [3, 5, 7], []);
        await update(scene([0, 1], [4, 4], [8, 3]), [6], [5]);
        await update(first, [5], [6]);
        await update(scene([1, 1], [4, 2], [8, 3]), [4], [3]);
        await update(scene([1, 1], [4, 2]), [], [7]);
        await update(scene([1, 5], [4, 6]), [3, 6], [4, 5]);
        await update(base, [], [3, 6]);

        // The middle crop changes index even when replaying a cached pair.
        const upper = scene([0, 1], [4, 2]), lower = scene([4, 2], [8, 3]);
        await update(upper, [3, 5], []);
        await update(lower, [4], [3]);
        await update(upper, [3], [4]);
        // Leave the first slot vacant, then reuse it without disturbing the rest.
        await update(first, [7], []);
        await update(lower, [], [3]);
        await update(first, [3], []);
        await update(scene([0, 1], [8, 3]), [], [5]);
        await update(scene([0, 1], [8, 4]), [5], [7]);
        await update(scene([8, 4]), [], [3]);
        await update(base, [], [5]);
      } finally { kitty.cleanup(); }
    });
  });

  test(`large frames retain small unchanged overlays over ${mode}`, {
    skip: mode === 'shm' && (process.platform !== 'linux' || !existsSync('/dev/shm')),
  }, async () => {
    await withKitty({ CASTY_TRANSPORT: mode }, async kitty => {
      const scene = value => noisePng(43, 800, 200, pixels => {
        if (!value) return;
        pixels[1] ^= value;
        pixels[80 * 2401 + 1] ^= 5;
      });
      try {
        kitty.setDisplaySize(80, 10);
        const base = scene(0);
        assert.ok(base.length > 512 * 1024);
        await frameOutput(kitty, base);
        assert.match(await frameOutput(kitty, scene(1)), /a=T,.*i=3,.*a=T,.*i=5,/);
        const changed = await frameOutput(kitty, scene(2));
        assert.match(changed, /a=T,.*i=4,.*d=i,i=3,/);
        assert.doesNotMatch(changed, /,i=[56],/);
        assert.match(await frameOutput(kitty, base), /d=i,i=4,.*d=i,i=5,/);
      } finally { kitty.cleanup(); }
    });
  });

  test(`oversized crop sets retain small placements without replaying incomplete frames over ${mode}`, {
    skip: mode === 'shm' && (process.platform !== 'linux' || !existsSync('/dev/shm')),
  }, async () => {
    await withKitty({ CASTY_TRANSPORT: mode }, async kitty => {
      const scene = value => noisePng(43, 500, 240, pixels => {
        if (!value) return;
        for (let y = 0; y < 60; y++) {
          const start = y * 1501 + 1;
          for (let i = start; i < start + 1200; i++) pixels[i] ^= value;
        }
        pixels[160 * 1501 + 1] ^= 5;
      });
      try {
        kitty.setDisplaySize(50, 12);
        const first = scene(1);
        assert.ok(first.length <= 512 * 1024);
        await frameOutput(kitty, scene(0));
        assert.match(await frameOutput(kitty, first), /a=T,.*i=3,.*a=T,.*i=5,/);
        const second = await frameOutput(kitty, scene(2));
        assert.match(second, /a=T,.*i=4,.*d=i,i=3,/);
        assert.doesNotMatch(second, /,i=[56],/);
        const again = await frameOutput(kitty, first);
        assert.match(again, /a=T,.*i=3,.*d=i,i=4,/);
        assert.doesNotMatch(again, /,i=[56],/);
      } finally { kitty.cleanup(); }
    });
  });

  test(`one write and acknowledgement per multi-image update over ${mode}`, {
    skip: mode === 'shm' && (process.platform !== 'linux' || !existsSync('/dev/shm')),
  }, async () => {
    await withKitty({ CASTY_TRANSPORT: mode }, async kitty => {
      try {
        kitty.setDisplaySize(40, 10);
        const base = separatedPng();
        await frameOutput(kitty, base);
        let packet;
        for (const ids of [[3, 5, 7], [4, 6, 8]]) {
          packet = await frameOutput(kitty, separatedPng(ids[0]));
          assert.equal(packet.split(DA1).length, 2);
          const images = [...packet.matchAll(/a=T,f=100,([^;]*)i=(\d+),c=1,r=1,z=-1073741825;([^\x1b]+)/g)];
          assert.deepEqual(images.map(m => +m[2]), ids);
          if (mode !== 'inline') {
            for (const [, control, , encoded] of images) {
              assert.ok(control.includes(mode === 'file' ? 't=f,' : 't=s,'));
              const path = (mode === 'shm' ? '/dev/shm' : '') + Buffer.from(encoded, 'base64').toString();
              assert.equal(decodePng(readFileSync(path)).width, 10);
            }
          }
        }
        const restore = await frameOutput(kitty, base);
        assert.ok(!restore.includes('a=T'));
        for (const id of [3, 5, 7]) assert.ok(packet.indexOf(`a=d,d=i,i=${id},`) > packet.lastIndexOf('a=T'));
        for (const id of [4, 6, 8]) assert.ok(restore.includes(`a=d,d=i,i=${id},`));
      } finally { kitty.cleanup(); }
    });
  });
}

test('reusing one shm crop preserves its base and retries the whole PNG on eviction', {
  skip: process.platform !== 'linux' || !existsSync('/dev/shm'),
}, async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  await withKitty({ CASTY_TRANSPORT: 'shm' }, async kitty => {
    try {
      const id = kitty.fileProbeQuery().match(/i=(\d+);/)[1];
      kitty.checkFileProbeReply(`\x1b_Gi=${id};OK\x1b\\`);
      kitty.finishTransportProbe();
      kitty.setDisplaySize(40, 10);
      const edit = x => noisePng(42, 400, 200, pixels => { pixels[40 * 1201 + 1 + 3 * x] ^= 1; });
      const base = noisePng(42, 400, 200), left = edit(10), right = edit(390);
      await frameOutput(kitty, base);
      assert.match(await frameOutput(kitty, left), /i=3,c=1,r=1,z=-1073741825/);
      assert.match(await frameOutput(kitty, right), /i=4,c=1,r=1,z=-1073741825/);
      const place = captureStdout(() => kitty.sendFrame(left));
      assert.ok(place.startsWith('\x1b[4;2H\x1b_Ga=p,i=3,p=1,C=1,c=1,r=1,z=-1073741825;'));
      assert.ok(place.includes('d=i,i=4,') && !place.includes('d=i,i=1,'));
      kitty.placementAcknowledged('i=3,p=1;OK');
      assert.equal(captureStdout(kitty.frameAcknowledged), '');
      now += 250;
      const pair = noisePng(42, 400, 200, pixels => {
        pixels[40 * 1201 + 1 + 30] ^= 1;
        pixels[160 * 1201 + 1] ^= 1;
      });
      const multi = await frameOutput(kitty, pair);
      assert.match(multi, /i=5,c=1,r=1,/);
      assert.doesNotMatch(multi, /,i=[34],/);
      const single = await frameOutput(kitty, left);
      assert.match(single, /d=i,i=5,/);
      assert.doesNotMatch(single, /a=[Tp]|,i=3,/);
      // A lone survivor can still occupy the second slot after a replay.
      const lower = noisePng(42, 400, 200, pixels => { pixels[160 * 1201 + 1] ^= 1; });
      assert.match(await frameOutput(kitty, pair), /a=T,.*i=5,/);
      assert.match(await frameOutput(kitty, lower), /d=i,i=3,/);
      now += 250;
      const restore = await frameOutput(kitty, base);
      assert.ok(restore.includes('d=i,i=5,') && !restore.includes('a=T'));
      assert.match(captureStdout(() => kitty.sendFrame(lower)), /a=p,i=5,p=2,/);
      kitty.placementAcknowledged('i=5,p=2;OK');
      assert.equal(captureStdout(kitty.frameAcknowledged), '');
      assert.match(await frameOutput(kitty, pair), /a=T,.*i=3,/);
      assert.match(await frameOutput(kitty, lower), /d=i,i=3,/);
      assert.match(await frameOutput(kitty, base), /d=i,i=5,/);
      assert.match(captureStdout(() => kitty.sendFrame(lower)), /a=p,i=5,p=3,/);
      const retry = captureStdout(kitty.frameAcknowledged);
      assert.match(retry, /a=T,f=100,t=s,.*i=2,c=40,r=10,z=-1073741826;/);
      assert.ok(retry.includes('d=i,i=5,') && retry.includes('d=i,i=1,'));
    } finally { kitty.cleanup(); }
  });
});

test('slow shm overlaps small PNG comparisons with a bounded synchronized update', {
  skip: process.platform !== 'linux' || !existsSync('/dev/shm'),
}, async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  await withKitty({ CASTY_TRANSPORT: 'shm' }, async kitty => {
    const start = '\x1b[?2026h', end = '\x1b[?2026l';
    try {
      const id = kitty.fileProbeQuery().match(/i=(\d+);/)[1];
      kitty.checkFileProbeReply(`\x1b_Gi=${id};OK\x1b\\`);
      kitty.finishTransportProbe();
      kitty.setDisplaySize(16, 8);
      const edit = value => noisePng(21, 96, 48, pixels => { pixels[1] = value; });
      for (let i = 0; i < 3; i++) {
        assert.match(captureStdout(() => kitty.sendFrame(edit(i))), /a=T/);
        now += 8;
        kitty.frameAcknowledged();
      }
      assert.equal(captureStdout(() => kitty.sendFrame(edit(3))), start);
      assert.equal(captureStdout(kitty.resetFrameCache), end);
      assert.equal(captureStdout(kitty.endSync), '');
      // A resize takes ownership and keeps its own timeout.
      for (let i = 0; i < 3; i++) {
        captureStdout(() => kitty.sendFrame(edit(i)));
        now += 8;
        kitty.frameAcknowledged();
      }
      assert.equal(captureStdout(() => kitty.sendFrame(edit(3))), start);
      const resize = captureStdout(kitty.clearForResize);
      assert.ok(!resize.includes(end) && !resize.includes(start));
      assert.equal(captureStdout(kitty.endSync), end);
    } finally { kitty.cleanup(); }
  });
});

test('fast file replies skip sustained PNG comparisons until motion settles', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  await withKitty({ CASTY_TRANSPORT: 'file' }, async kitty => {
    try {
      kitty.setDisplaySize(40, 10);
      const base = separatedPng(), edit = separatedPng(2);
      await frameOutput(kitty, base);
      for (let i = 1; i <= 6; i++) {
        now += 16;
        // Vary the edits so the last frame cannot use a cached return.
        const packet = await frameOutput(kitty, i === 6 ? base : separatedPng(i));
        if (i === 1) assert.match(packet, /z=-1073741825/);
        if (i === 6) assert.match(packet, /c=40,r=10,z=-1073741826;/);
      }
      now += 250;
      assert.match(await frameOutput(kitty, edit), /z=-1073741825/);
    } finally { kitty.cleanup(); }
  });
});

test('equal frame suffixes preserve distinct inline and pending images', async () => {
  await withKitty({ CASTY_TRANSPORT: 'inline' }, kitty => {
    try {
      const image = marker => 'A'.repeat(5000) + marker + 'B'.repeat(1000);
      const send = marker => captureStdout(() => kitty.sendFrame(image(marker)));
      assert.ok(send('AAAA').includes(image('AAAA').slice(4096)));
      assert.equal(send('AAAA'), '');
      assert.ok(send('CCCC').includes(image('CCCC').slice(4096)));
      // Both inline slots are busy. Only the last replacement should drain.
      assert.equal(kitty.sendFrame(image('DDDD')), false);
      assert.equal(kitty.sendFrame(image('DDDD')), false);
      assert.equal(kitty.sendFrame(image('EEEE')), true);
      assert.ok(captureStdout(kitty.frameAcknowledged).includes(image('EEEE').slice(4096)));
    } finally { kitty.cleanup(); }
  });
});

test('resolution feedback counts only distinct frames displaced by slow output', async () => {
  await withKitty({ CASTY_TRANSPORT: 'inline' }, kitty => {
    try {
      captureStdout(() => {
        kitty.sendFrame('first');
        kitty.sendFrame('second');
        assert.equal(kitty.sendFrame('pending'), false);
        assert.equal(kitty.sendFrame('pending'), false);
        assert.equal(kitty.sendFrame('replacement'), true);
        kitty.holdFrames();
        assert.equal(kitty.sendFrame('during query'), false);
      });
    } finally { kitty.cleanup(); }
  });
});

test('queued patches and overlay removal do not signal full-frame pressure', async () => {
  await withKitty({ CASTY_TRANSPORT: 'inline' }, async kitty => {
    kitty.setDisplaySize(20, 10);
    const edit = i => noisePng(17, 200, 100, pixels => { pixels[1] = i; });
    try {
      await frameOutput(kitty, edit(0));
      await frameOutput(kitty, edit(1));
      await frameOutput(kitty, edit(0));
      // Replay the two cached states without acknowledging either.
      const out = captureStdout(() => {
        kitty.sendFrame(edit(1));
        kitty.sendFrame(edit(0));
        assert.equal(kitty.sendFrame(edit(2)), false);
        assert.equal(kitty.sendFrame(edit(3)), false);
      });
      assert.equal(out.split(DA1).length, 3);
      assert.match(out, /z=-1073741825/);
      assert.match(out, /a=d,d=i/);
    } finally { kitty.cleanup(); }
  });
});

test('slow inline replies keep comparison backoff until the source goes idle', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  await withKitty({ CASTY_TRANSPORT: 'inline' }, async kitty => {
    kitty.setDisplaySize(40, 10);
    const edit = n => noisePng(11, 400, 200, pixels => { pixels[1] = n; });
    const send = n => captureStdout(() => kitty.sendFrame(edit(n)));
    try {
      await frameOutput(kitty, noisePng(10, 400, 200));
      now += 50;
      await frameOutput(kitty, edit(0)); // Broad change starts a 500 ms backoff.

      // Fill both inline slots. Only the newest edit survives the wait.
      now += 10;
      assert.ok(send(1).endsWith(DA1));
      now += 10;
      assert.ok(send(2).endsWith(DA1));
      now += 100;
      assert.equal(send(3), '');
      now += 100;
      assert.equal(send(4), '');
      now += 100;
      const output = captureStdout(() => kitty.frameAcknowledged());
      assert.ok(output.includes(edit(4).slice(0, 128)), '300 ms between writes must not restart comparisons');
      kitty.frameAcknowledged();
      kitty.frameAcknowledged();

      now += 150; // 250 ms since the last arrival, only 150 ms since the write.
      assert.ok((await frameOutput(kitty, edit(5))).includes('z=-1073741825'));
    } finally { kitty.cleanup(); }
  });
});

test('a stable PNG prefix reopens exact comparisons on slow inline output', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  await withKitty({ CASTY_TRANSPORT: 'inline' }, async kitty => {
    kitty.setDisplaySize(40, 10);
    const send = data => frameOutput(kitty, data, false, () => { now += 40; });
    const edit = n => noisePng(11, 400, 200, pixels => { pixels[120101] = n; });
    try {
      await send(noisePng(10, 400, 200));
      assert.doesNotMatch(await send(edit(0)), /z=-1073741825/);
      assert.match(await send(edit(1)), /z=-1073741825/);
      assert.match(await send(edit(2)), /z=-1073741825/);
    } finally { kitty.cleanup(); }
  });
});

test('a timed probe resumes top-row changes without a matching prefix', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  await withKitty({ CASTY_TRANSPORT: 'inline' }, async kitty => {
    kitty.setDisplaySize(40, 10);
    const send = data => frameOutput(kitty, data, false, () => { now += 100; });
    try {
      for (let seed = 10; seed < 18; seed++) await send(noisePng(seed, 400, 200));
      const changed = noisePng(17, 400, 200, pixels => { pixels[1] ^= 1; });
      assert.match(await send(changed), /z=-1073741825/);
    } finally { kitty.cleanup(); }
  });
});

test('a missed timed probe preserves the original deadline for top-row edits', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  await withKitty({ CASTY_TRANSPORT: 'inline' }, async kitty => {
    kitty.setDisplaySize(40, 10);
    const send = data => frameOutput(kitty, data, false, () => { now += 100; });
    const edit = n => noisePng(18, 400, 200, pixels => { pixels[1] = n; });
    try {
      for (let seed = 10; seed < 18; seed++) await send(noisePng(seed, 400, 200));
      // Broad comparisons at 1100 and 1600, then one early miss at 1800.
      assert.doesNotMatch(await send(edit(0)), /z=-1073741825/);
      for (let i = 1; i < 8; i++) assert.doesNotMatch(await send(edit(i)), /z=-1073741825/);
      assert.match(await send(edit(8)), /z=-1073741825/);
    } finally { kitty.cleanup(); }
  });
});

test('an identical frame does not extend comparison backoff', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  await withKitty({ CASTY_TRANSPORT: 'inline' }, async kitty => {
    kitty.setDisplaySize(40, 10);
    const base = separatedPng();
    try {
      await frameOutput(kitty, noisePng(10, 400, 200));
      now += 50;
      await frameOutput(kitty, base);
      now += 100;
      assert.equal(captureStdout(() => kitty.sendFrame(base)), '');
      kitty.holdFrames();
      now += 100;
      assert.equal(captureStdout(() => kitty.sendFrame(base)), '');
      assert.equal(captureStdout(() => kitty.holdFrames(false)), '');
      now += 50;
      assert.ok((await frameOutput(kitty, separatedPng(2))).includes('z=-1073741825'));
    } finally { kitty.cleanup(); }
  });
});

test('a cache reset without another frame still releases the decode buffer', () => {
  const source = `
    import { mock } from 'node:test';
    import { enableTimers } from './scripts/mock-timers.mjs';
    enableTimers(mock, { apis: ['setTimeout', 'Date'] });
    process.stdout.write = () => true;
    const kitty = await import('./lib/kitty.js');
    // Freed buffers leave the count on the next turn.
    const held = async () => { gc(); await new Promise(setImmediate); gc(); return process.memoryUsage().arrayBuffers; };
    kitty.setDisplaySize(40, 10);
    const before = await held();
    kitty.sendFrame(Buffer.alloc(4 << 20, 1).toString('base64'));
    kitty.resetFrameCache();
    const reset = await held();
    mock.timers.tick(5000);
    const after = await held();
    kitty.cleanup();
    process.stderr.write(JSON.stringify({ reset: reset - before, after: after - before }));
    process.exit(0);
  `;
  const { TMUX, TMUX_PANE, SSH_CONNECTION, SSH_CLIENT, SSH_TTY, ...env } = process.env;
  const child = spawnSync(process.execPath, ['--expose-gc', '--no-warnings', '--input-type=module', '-e', source], {
    cwd: dirname(dirname(new URL(import.meta.url).pathname)), encoding: 'utf8', timeout: 10000,
    env: { ...env, CASTY_TRANSPORT: 'file', CASTY_PARTIAL: '0' },
  });
  assert.equal(child.status, 0, child.stderr);
  const { reset, after } = JSON.parse(child.stderr);
  assert.ok(reset > 4 << 20, 'the buffer is reused by the next frame');
  assert.ok(after < 1 << 20, 'the idle timer releases it');
});

test('a small change immediately after viewport movement can use a patch', async () => {
  await withKitty({ CASTY_TRANSPORT: 'inline' }, async kitty => {
    kitty.setDisplaySize(40, 10);
    try {
      await frameOutput(kitty, separatedPng());
      assert.doesNotMatch(await frameOutput(kitty, separatedPng(2), true), /z=-1073741825/);
      assert.match(await frameOutput(kitty, separatedPng(3)), /z=-1073741825/);
    } finally { kitty.cleanup(); }
  });
});

test('a multi-image tmux update uses the outer pane position for each part', async () => {
  await withKitty({ SSH_CONNECTION: 'remote' }, async kitty => {
    kitty.detectRemoteTmux('\x1bP>|tmux 3.5a\x1b\\');
    kitty.setRemoteOrigin({ top: 2, left: 5 });
    kitty.setDisplaySize(40, 10);
    try {
      await frameOutput(kitty, separatedPng());
      const output = await frameOutput(kitty, separatedPng(3));
      for (const position of ['6;9', '12;21', '6;43']) assert.ok(output.includes('\x1b\x1b[' + position + 'H'));
      assert.ok(output.endsWith(tmuxWrap(DA1)));
      const cleared = captureStdout(() => kitty.clearPageFrame());
      assert.equal(cleared, tmuxWrap([3, 5, 7, 1].map(id => `\x1b_Ga=d,d=i,i=${kitty.windowImageId(id)},q=2;\x1b\\`).join('')));
    } finally { kitty.cleanup(); }
  });
});

test('inline updates mix chunked and short crops without losing bytes', async () => {
  for (const tmux of [false, true]) {
    await withKitty({ SSH_CONNECTION: 'remote' }, async kitty => {
      try {
        if (tmux) {
          kitty.detectRemoteTmux('\x1bP>|tmux 3.5a\x1b\\');
          kitty.setRemoteOrigin({ top: 2, left: 5 });
        }
        kitty.setDisplaySize(40, 10);
        await frameOutput(kitty, noisePng(42, 400, 200));
        const data = noisePng(42, 400, 200, pixels => {
          pixels[2] ^= 255;
          for (let y = 120; y < 160; y++) {
            const start = y * 1201 + 1;
            for (let i = start; i < start + 300; i++) pixels[i] ^= 255;
          }
        });
        const output = await frameOutput(kitty, data);
        const packet = tmux ? output.replaceAll('\x1b\x1b', '\x1b') : output;
        assert.ok(packet.includes('\x1b_Gm=0;'));
        const images = [...packet.replaceAll(/\x1b\\\x1b_Gm=[01];/g, '')
          .matchAll(/a=T,[^;]*;([^\x1b]+)/g)].map(m => decodePng(Buffer.from(m[1], 'base64')));
        assert.deepEqual(images.map(i => i.width), [10, 100]);
        const expected = decodePng(Buffer.from(data, 'base64'));
        assert.deepEqual(images[0].px(0, 0), expected.px(0, 0));
        assert.deepEqual(images[1].px(99, 39), expected.px(99, 159));
      } finally { kitty.cleanup(); }
    });
  }
});

test('inline patches replace each other over one base and retire on reset', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const tmux of [false, true]) {
    await withKitty({ SSH_CONNECTION: 'remote' }, async kitty => {
      if (tmux) {
        kitty.detectRemoteTmux('\x1bP>|tmux 3.5a\x1b\\');
        kitty.setRemoteOrigin({ top: 2, left: 5 });
      }
      kitty.setDisplaySize(40, 10);
      const base = noisePng(10, 400, 200);
      const change = x => noisePng(10, 400, 200, pixels => {
        for (let row = 40; row < 60; row++) pixels.fill(128, row * 1201 + 1 + x * 3, row * 1201 + 1 + (x + 10) * 3);
      });
      const send = data => frameOutput(kitty, data);
      try {
        const id = kitty.windowImageId;
        assert.ok((await send(base)).includes(`i=${id(1)},c=40,r=10`));
        const first = await send(change(60));
        assert.ok(first.includes(tmux ? '\x1b\x1b[6;12H' : '\x1b[4;7H'));
        assert.ok(first.includes(`i=${id(3)},c=1,r=1,z=-1073741825;`));
        assert.ok(first.length < 500);
        const restore = captureStdout(() => kitty.sendFrame(base));
        kitty.frameAcknowledged();
        assert.ok(restore.includes(`a=d,d=i,i=${id(3)},`));
        assert.ok(!restore.includes('a=T'));
        assert.equal(captureStdout(() => kitty.sendFrame(change(60))), first);
        kitty.frameAcknowledged();
        const second = await send(change(390));
        assert.ok(second.includes(`i=${id(4)},c=1,r=1,z=-1073741825;`));
        assert.ok(second.includes(`a=d,d=i,i=${id(3)},`));
        const replay = captureStdout(() => kitty.sendFrame(change(60)));
        kitty.frameAcknowledged();
        assert.ok(replay.includes(`i=${id(3)},c=1,r=1,z=-1073741825;`));
        assert.ok(replay.includes(`a=d,d=i,i=${id(4)},`));
        assert.equal(captureStdout(() => kitty.sendFrame(change(390))), second);
        kitty.frameAcknowledged();
        now += 250;
        const restored = await send(base);
        assert.ok(restored.includes(`a=d,d=i,i=${id(4)},`));
        assert.ok(!restored.includes('a=T'));
        await send(change(0));
        kitty.sendFrame(change(20));
        kitty.resetFrameCache();
        const full = await send(base);
        assert.ok(full.includes(`i=${id(2)},c=40,r=10`));
        assert.ok(full.includes(`a=d,d=i,i=${id(3)},`));
        assert.ok(full.includes(`a=d,d=i,i=${id(1)},`));
        assert.ok((await send(noisePng(11, 400, 200))).includes(`i=${id(1)},c=40,r=10`));
      } finally {
        kitty.cleanup();
      }
    });
  }
});

// Runs Kitty's actual parser and graphics state without opening a GUI window.
test('native Kitty retains a displayed image throughout chunked frame replacement', { skip: !process.env.CASTY_TEST_KITTY }, async () => {
  await withKitty({ CASTY_TRANSPORT: 'inline' }, async kitty => {
    const frames = [];
    kitty.setDisplaySize(20, 10);
    for (let seed = 1; seed <= 6; seed++) {
      const frame = await frameOutput(kitty, noisePng(seed));
      assert.ok(frame.includes('m=1;') && frame.includes('m=0;'));
      frames.push(frame);
    }
    const clear = captureStdout(() => kitty.clearScreen());
    const script = `
import base64, json, re
from kitty.fast_data_types import Screen, set_options
from kitty.options.types import defaults
set_options(defaults)
# Kitty runs Python with assertions disabled, so use explicit checks.
def check(condition, message='Native Kitty check failed'):
    if not condition:
        raise AssertionError(message)
screen = Screen(None, 24, 80, 100, 10, 20)
def parse(data, screen=screen):
    data = memoryview(data)
    while data:
        target = screen.test_create_write_buffer()
        n = screen.test_commit_write_buffer(data, target)
        data = data[n:]
        screen.test_parse_written_data(None)
displayed = set()
for index, frame in enumerate(json.loads(base64.b64decode('${Buffer.from(JSON.stringify(frames)).toString('base64')}'))):
    parse(b"\\x1b[2;1H")
    for command in re.findall(r'\\x1b_G.*?\\x1b\\\\', frame):
        if 'a=T,' in command:
            image_id = int(re.search(r',i=(\\d+)', command).group(1))
            check(image_id not in displayed, 'Retransmitting an image that is still displayed')
            uploading = image_id
        parse(command.encode())
        if 'a=d,' in command:
            displayed.discard(int(re.search(r',i=(\\d+)', command).group(1)))
        elif 'm=0;' in command:
            displayed.add(uploading)
        layers = screen.grman.update_layers(0, -1, 1, 2/80, 2/24, 80, 24, 10, 20)
        if index:
            check(layers, 'Displayed image vanished during transfer')
            images = [screen.grman.image_for_client_id(image_id) for image_id in displayed]
            check(any(img and img['root_frame_data_loaded'] and img['refs.count'] for img in images), 'No complete image remains during transfer')
        check(screen.grman.image_count <= 2, 'Old images are accumulating')
    check(len(layers) == 1, f'Frame {index}: layers={layers}')
    # Placement deletion keeps the two alternating image IDs until clearScreen.
    check(screen.grman.image_count == min(index + 1, 2), f'Frame {index}: count={screen.grman.image_count}')
    check(displayed == {uploading}, f'Frame {index}: displayed={displayed}')
parse(base64.b64decode('${Buffer.from(clear).toString('base64')}'))
check(screen.grman.image_count == 0, 'Images remain after clearing the screen')
print('Six frames retained an image throughout transfer; no image leak')
`;
    const result = spawnSync(process.env.CASTY_TEST_KITTY, ['+runpy', script], {
      encoding: 'utf8', timeout: 10000,
    });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    assert.match(result.stdout, /Six frames retained an image/);
  });
});

for (const terminal of ['ghostty', 'kitty']) {
  test(`slow output retains only the newest frame and clear cancels it (${terminal})`, async () => {
    await withKitty({ TERM_PROGRAM: terminal }, kitty => {
      const originalWrite = process.stdout.write;
      const frames = [];
      const initialListeners = process.stdout.listenerCount('drain');
      process.stdout.write = chunk => { frames.push(chunk); return false; };
      try {
        kitty.sendFrame('first');
        for (let i = 0; i < 1000; i++) kitty.sendFrame('frame-' + i);
        assert.equal(frames.length, 1, 'blocked output must not buffer every frame');
        assert.equal(process.stdout.listenerCount('drain'), initialListeners + 1);
        kitty.frameAcknowledged();
        process.stdout.emit('drain');
        assert.equal(frames.length, 2);
        if (terminal === 'ghostty') assert.ok(frames.at(-1).includes(';frame-999\x1b\\'));
        kitty.frameAcknowledged();
        kitty.sendFrame('paused');
        kitty.resetFrameCache();
        kitty.frameAcknowledged();
        process.stdout.emit('drain');
        assert.equal(frames.length, 2, 'pausing must discard a deferred frame');
        kitty.sendFrame('resumed');
        kitty.sendFrame('stale');
        kitty.clearScreen();
        assert.equal(process.stdout.listenerCount('drain'), initialListeners);
        const count = frames.length;
        kitty.frameAcknowledged();
        process.stdout.emit('drain');
        assert.equal(frames.length, count, 'clear must not be followed by a stale deferred image');
      } finally {
        process.stdout.write = originalWrite;
        kitty.cleanup();
      }
    });
  });
}

test('a frame waits for the terminal to answer the previous one; silence is not waited for', async () => {
  await withKitty({ TERM_PROGRAM: 'kitty', CASTY_TRANSPORT: 'file' }, async kitty => {
    try {
      const first = captureStdout(() => kitty.sendFrame(Buffer.from('one').toString('base64')));
      assert.ok(first.endsWith(DA1));
      // A slow parser (WezTerm) keeps only the newest of the waiting frames
      assert.equal(captureStdout(() => {
        for (const text of ['two', 'three']) kitty.sendFrame(Buffer.from(text).toString('base64'));
      }), '');
      const next = captureStdout(() => kitty.frameAcknowledged());
      const path = Buffer.from(next.match(/t=f,[^;]*;([A-Za-z0-9+/=]+)\x1b\\/)[1], 'base64').toString();
      assert.equal(readFileSync(path, 'utf8'), 'three');
      assert.equal(captureStdout(() => kitty.frameAcknowledged()), '', 'no frame is waiting');
      // No reply within the timeout releases the frame anyway
      captureStdout(() => kitty.sendFrame(Buffer.from('four').toString('base64')));
      const late = captureStdout(() => kitty.sendFrame(Buffer.from('five').toString('base64')));
      assert.equal(late, '');
      const write = process.stdout.write;
      let timer;
      const released = await new Promise((resolve, reject) => {
        // Keep the event loop alive for the unref'ed ACK timer.
        timer = setTimeout(() => reject(new Error('No frame after ACK timeout')), 3000);
        process.stdout.write = function (chunk, ...args) {
          // The test runner also writes binary reports to stdout.
          if (typeof chunk !== 'string' || !chunk.startsWith(CURSOR_HOME)) {
            return write.call(this, chunk, ...args);
          }
          resolve(chunk);
          return true;
        };
      }).finally(() => {
        clearTimeout(timer);
        process.stdout.write = write;
      });
      assert.match(released, /a=T,f=100,t=f/);
    } finally { kitty.cleanup(); }
  });
});

test('inline keeps two frames in flight; size queries hold frames; a silent terminal is only probed', async () => {
  await withKitty({ TERM_PROGRAM: 'ghostty', CASTY_TRANSPORT: 'inline' }, async kitty => {
    const frame = text => captureStdout(() => kitty.sendFrame(Buffer.from(text).toString('base64')));
    try {
      assert.ok(frame('one').endsWith(DA1));
      assert.ok(frame('two').endsWith(DA1), 'a second inline frame does not wait');
      assert.equal(frame('three'), '');
      assert.match(captureStdout(() => kitty.frameAcknowledged()), /dGhyZWU=/);
      // A size query is told how many frame replies precede its own
      assert.equal(kitty.holdFrames(), 2);
      captureStdout(() => { kitty.frameAcknowledged(); kitty.frameAcknowledged(); });
      assert.equal(frame('four'), '', 'held during the query');
      assert.match(captureStdout(() => kitty.holdFrames(false)), /Zm91cg==/);
      captureStdout(() => kitty.frameAcknowledged());
      // No DA1 reply at startup: frames do not wait, DA1 is only an occasional probe
      kitty.setFrameAcks(false);
      const probed = [frame('five'), frame('six'), frame('seven')];
      assert.equal(probed.filter(out => out.endsWith(DA1)).length, 1);
      assert.ok(probed.every(out => out.includes('a=T')));
      // Any reply resumes waiting
      kitty.frameAcknowledged();
      assert.ok(frame('eight').endsWith(DA1));
    } finally { kitty.cleanup(); }
  });
});

test('Direct SSH sends inline PNG without a file or shared memory probe', async () => {
  assert.equal(transferContext('darwin', {}), 'mac-shm');
  assert.equal(transferContext('linux', {}), 'linux');
  for (const variable of ['SSH_CONNECTION', 'SSH_CLIENT', 'SSH_TTY']) {
    for (const setting of ['auto', 'file', 'shm', 'inline']) {
      await withKitty({ TERM_PROGRAM: 'bcon', CASTY_TRANSPORT: setting, [variable]: 'present' }, kitty => {
        try {
          assert.equal(kitty.fileProbeQuery(), '');
          kitty.checkFileProbeReply(`\x1b_Gi=${kitty.windowImageId(0x7ca57)};OK\x1b\\`);
          assert.equal(kitty.transport, 'inline');
          assert.equal(kitty.selectCaptureFormat(), 'png');
          const frame = captureStdout(() => kitty.sendFrame('iVBORw0KGgo='));
          assert.match(frame, /;iVBORw0KGgo=/);
          assert.doesNotMatch(frame, /,t=[fs],/);
        } finally { kitty.cleanup(); }
      });
    }
  }
});

test('a tmux pane opened before an SSH attach uses the session environment', t => {
  const dir = mkdtempSync(join(tmpdir(), 'casty-tmux-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { PATH: dir, TMUX: '/tmp/tmux-1/default,1,0', TMUX_PANE: '%7' };
  writeFileSync(join(dir, 'tmux'), `#!/bin/sh
[ "$*" = 'show-environment -t %7 SSH_CONNECTION' ] || exit 1
echo "$SESSION_VALUE"
`, { mode: 0o700 });
  assert.equal(transferContext('linux', { ...env, SESSION_VALUE: 'SSH_CONNECTION=192.0.2.1 4000 192.0.2.2 22' }), 'ssh');
  assert.equal(transferContext('linux', { ...env, SESSION_VALUE: '-SSH_CONNECTION' }), 'linux');
  assert.equal(transferContext('linux', { ...env, SSH_TTY: '/dev/pts/1', SESSION_VALUE: '-SSH_CONNECTION' }), 'ssh');
});

test('SSH forces inline through tmux passthrough', async () => {
  const env = { TMUX: '/tmp/tmux-1/default,1,0', SSH_CONNECTION: '192.0.2.1 4000 192.0.2.2 22' };
  await withKitty({ ...env, CASTY_TRANSPORT: 'shm' }, kitty => {
    try {
      assert.equal(kitty.fileProbeQuery(), '');
      kitty.finishTransportProbe();
      assert.equal(kitty.transport, 'inline');
      const frame = captureStdout(() => kitty.sendFrame('iVBORw0KGgo='));
      assert.match(frame, /Ptmux;/);
      assert.match(frame, /;iVBORw0KGgo=/);
    } finally { kitty.cleanup(); }
  });
});

test('unknown multiplexers use SSH detection and empty markers do not override it', () => {
  const env = { TERM_PROGRAM: 'other', HERDR_PANE_ID: '', ZELLIJ: '', HERDR_SOCKET_PATH: '/tmp/socket' };
  assert.equal(transferContext('linux', env), 'linux');
  assert.equal(transferContext('linux', { ...env, SSH_CLIENT: '192.0.2.1 4000 22' }), 'ssh');
});

for (const [name, marker] of [['Herdr', { HERDR_PANE_ID: 'w1:p2' }], ['Zellij', { ZELLIJ: '0' }]]) {
  test(`${name} reads images locally even over SSH`, async () => {
    const env = { ...marker, SSH_CONNECTION: '192.0.2.1 4000 192.0.2.2 22', SSH_TTY: '/dev/pts/1' };
    assert.equal(transferContext('linux', env), 'linux');
    assert.equal(transferContext('darwin', env), 'mac-shm');
    for (const mode of ['auto', 'file', 'shm', 'inline']) {
      await withKitty({ ...env, CASTY_TRANSPORT: mode }, kitty => {
        try {
          const query = kitty.fileProbeQuery();
          if (mode === 'auto') {
            const id = query.match(/t=f,[^;]*i=(\d+);/)[1];
            kitty.checkFileProbeReply(`\x1b_Gi=${id};OK\x1b\\`);
          } else if (mode === 'shm') {
            assert.throws(kitty.finishTransportProbe, /transport=shm unavailable/);
            return;
          } else if (mode === 'file') assert.doesNotMatch(query, /t=s,/);
          else assert.equal(query, '');
          kitty.finishTransportProbe();
          assert.equal(kitty.transport, mode === 'auto' ? 'file' : mode);
        } finally { kitty.cleanup(); }
      });
    }
  });
}

test('auto transport probes unknown terminals and switches to file on OK', async () => {
  await withKitty({ TMUX: undefined, TERM_PROGRAM: 'ghostty' }, async (kitty) => {
    assert.equal(kitty.transport, 'inline');
    const query = kitty.fileProbeQuery();
    const m = query.match(/\x1b_Ga=q,t=f,f=100,i=(\d+);([A-Za-z0-9+/=]+)\x1b\\$/);
    assert.ok(m, JSON.stringify(query));
    const file = Buffer.from(m[2], 'base64').toString();
    assert.equal(readFileSync(file).subarray(1, 4).toString(), 'PNG');
    assert.equal(statSync(file).mode & 0o777, 0o600);

    kitty.checkFileProbeReply(`\x1b_Gi=${m[1]};ENOENT:no such file\x1b\\\x1b[?62c`);
    assert.equal(kitty.transport, 'inline');
    kitty.checkFileProbeReply(`\x1b[6;20;10t\x1b_Gi=${m[1]};OK\x1b\\\x1b[?62c`);
    assert.equal(kitty.transport, 'file');
    kitty.finishTransportProbe();
    kitty.checkFileProbeReply(`\x1b_Gi=${kitty.windowImageId(0x7ca58)};OK\x1b\\`);
    assert.equal(kitty.transport, 'file');
    const output = captureStdout(() => kitty.sendFrame(Buffer.from('frame').toString('base64')));
    assert.match(output, /\x1b_Ga=T,f=100,t=f,/);
    kitty.cleanup();
  });
});

test('bcon skips the file probe; tmux probes through passthrough', async () => {
  await withKitty({ TMUX: undefined, TERM_PROGRAM: 'bcon' }, async (kitty) => {
    assert.equal(kitty.transport, 'file');
    try { assert.doesNotMatch(kitty.fileProbeQuery(), /t=f,/); }
    finally { kitty.cleanup(); }
  });
  await withKitty({ TMUX: '/tmp/tmux-1/default,1,0', TERM_PROGRAM: 'tmux' }, async (kitty) => {
    const query = kitty.fileProbeQuery();
    // Wrapped for the outer terminal, every ESC doubled inside the envelope
    assert.match(query, /\x1bPtmux;\x1b\x1b_Ga=q,t=f,f=100,i=\d+;[A-Za-z0-9+/=]+\x1b\x1b\\\x1b\\$/);
    assert.equal(kitty.transport, 'inline');
    kitty.checkFileProbeReply(`\x1b_Gi=${kitty.windowImageId(0x7ca57)};OK\x1b\\`);
    assert.equal(kitty.transport, 'file');
    kitty.cleanup();
  });
});

test('capture format uses PNG unless the terminal supports JPEG file decoding', async () => {
  await withKitty({}, kitty => {
    for (const terminal of ['kitty', 'ghostty', 'bcon', '']) {
      for (const mode of ['file', 'inline']) {
        for (const requested of ['auto', 'png', 'jpeg']) {
          assert.equal(kitty.selectCaptureFormat(requested, mode, terminal),
            terminal === 'bcon' && mode === 'file' && requested !== 'png' ? 'jpeg' : 'png');
        }
      }
    }
  });
});

test('a size query still expects the replies of frames whose ack timed out', async () => {
  await withKitty({ TERM_PROGRAM: 'ghostty', CASTY_TRANSPORT: 'inline' }, async kitty => {
    try {
      captureStdout(() => kitty.sendFrame(Buffer.from('one').toString('base64')));
      await new Promise(resolve => setTimeout(resolve, 1100));
      // The late reply comes before the query's sentinel, which is counted too
      assert.equal(kitty.holdFrames(true, true), 1);
      assert.equal(kitty.holdFrames(true), 2);
      kitty.frameAcknowledged();
      kitty.frameAcknowledged();
      assert.equal(kitty.holdFrames(true), 0);
      captureStdout(() => kitty.holdFrames(false));
    } finally { kitty.cleanup(); }
  });
});

test('a failed frame rename cleans up without sending inline in forced file mode', async () => {
  await withKitty({ CASTY_TRANSPORT: 'file' }, kitty => {
    try {
      // Use the system directory so there is no second location to retry.
      const query = kitty.fileProbeQuery();
      if (query) kitty.checkFileProbeReply(`\x1b_Gi=${kitty.windowImageId(0x7ca57)};OK\x1b\\`);
      kitty.finishTransportProbe();
      const first = captureStdout(() => kitty.sendFrame('YWJj'));
      const file = Buffer.from(first.match(/;([A-Za-z0-9+/=]+)\x1b\\/)[1], 'base64').toString();
      kitty.frameAcknowledged();
      const next = join(dirname(file), 'frame-2.png');
      mkdirSync(next);
      const fallback = captureStdout(() => kitty.sendFrame('iVBORw0KGgo='));
      assert.equal(fallback, '');
      assert.equal(kitty.transport, 'file');
      assert.equal(existsSync(next + '.tmp'), false);
    } finally { kitty.cleanup(); }
  });
});

test('forced shm never accepts a file reply or an unanswered probe', async () => {
  await withKitty({ CASTY_TRANSPORT: 'shm' }, kitty => {
    try {
      assert.doesNotMatch(kitty.fileProbeQuery(), /t=f,/);
      kitty.checkFileProbeReply(`\x1b_Gi=${kitty.windowImageId(0x7ca57)};OK\x1b\\`);
      assert.throws(kitty.finishTransportProbe, /transport=shm unavailable/);
    } finally { kitty.cleanup(); }
  });
});

test('explicit file and inline never probe or switch to shm', async () => {
  for (const mode of ['file', 'inline']) {
    await withKitty({ CASTY_TRANSPORT: mode }, kitty => {
      try {
        assert.doesNotMatch(kitty.fileProbeQuery(), /t=s,/);
        kitty.checkFileProbeReply(`\x1b_Gi=${kitty.windowImageId(0x7ca58)};OK\x1b\\`);
        kitty.finishTransportProbe();
        assert.equal(kitty.transport, mode);
      } finally { kitty.cleanup(); }
    });
  }
});

function filePath(command) {
  const payload = command.match(/t=f,[^;]+;([^\x1b]+)/)[1];
  return Buffer.from(payload, 'base64').toString();
}

const linuxTmpfs = process.platform === 'linux' && existsSync('/dev/shm') &&
  statfsSync('/dev/shm').type === 0x01021994 && tmpdir() !== '/dev/shm';

test('a tmpfs failure in the second patch republishes the entire batch in temp', { skip: !linuxTmpfs }, async () => {
  await withKitty({ CASTY_TRANSPORT: 'file' }, async kitty => {
    try {
      kitty.setDisplaySize(40, 10);
      const dir = dirname(filePath(await frameOutput(kitty, separatedPng())));
      assert.equal(dirname(dir), '/dev/shm');
      mkdirSync(join(dir, 'frame-5.png'));
      const packet = await frameOutput(kitty, separatedPng(5));
      const paths = [...packet.matchAll(/t=f,[^;]+;[^\x1b]+/g)].map(m => filePath(m[0]));
      assert.equal(paths.length, 3);
      for (const path of paths) {
        assert.equal(dirname(dirname(path)), tmpdir());
        assert.equal(decodePng(readFileSync(path)).width, 10);
      }
    } finally { kitty.cleanup(); }
  });
});

test('file probes prefer tmpfs in either reply order and respect terminal visibility',
  { skip: !linuxTmpfs }, async () => {
    for (const mode of ['auto', 'file']) {
      for (const replies of [[0, 1], [1, 0], [1]]) {
        await withKitty({ CASTY_TRANSPORT: mode }, kitty => {
          const probes = [...kitty.fileProbeQuery().matchAll(/t=f,[^;]+i=(\d+);([^\x1b]+)/g)];
          const paths = probes.map(m => filePath(m[0]));
          try {
            assert.equal(paths.length, 2);
            assert.equal(dirname(dirname(paths[0])), '/dev/shm');
            assert.equal(dirname(dirname(paths[1])), tmpdir());
            for (const i of replies) kitty.checkFileProbeReply(`\x1b_Gi=${probes[i][1]};OK\x1b\\`);
            kitty.finishTransportProbe();
            const path = filePath(captureStdout(() => kitty.sendFrame('YWJj')));
            assert.equal(dirname(path), dirname(paths[replies.includes(0) ? 0 : 1]));
            assert.equal(readFileSync(path, 'utf8'), 'abc');
          } finally { kitty.cleanup(); }
          for (const path of paths) assert.ok(!existsSync(dirname(path)));
        });
      }
    }
  });

test('bcon uses private tmpfs files when shm is disabled and retries failed writes in temp',
  { skip: !linuxTmpfs }, async () => {
    await withKitty({ TERM_PROGRAM: 'bcon', CASTY_TRANSPORT: 'auto' }, kitty => {
      try {
        kitty.fileProbeQuery();
        kitty.finishTransportProbe();
        assert.equal(kitty.transport, 'file');
        assert.equal(kitty.selectCaptureFormat(), 'jpeg');
        const send = data => filePath(captureStdout(() => kitty.sendFrame(data)));
        const first = send('YWJj');
        assert.equal(dirname(dirname(first)), '/dev/shm');
        assert.equal(statSync(dirname(first)).mode & 0o777, 0o700);
        assert.equal(statSync(first).mode & 0o777, 0o600);
        kitty.frameAcknowledged();
        mkdirSync(join(dirname(first), 'frame-2.png'));
        const next = send('ZGVm');
        assert.equal(dirname(dirname(next)), tmpdir());
        assert.equal(readFileSync(next, 'utf8'), 'def');
        assert.ok(!existsSync(dirname(first)));
        kitty.frameAcknowledged();
        assert.equal(dirname(send('Z2hp')), dirname(next));
        assert.equal(kitty.transport, 'file');
      } finally { kitty.cleanup(); }
    });
  });

test('local shm prefers shared memory, then a confirmed file, then inline', {
  skip: !(process.platform === 'linux' && existsSync('/dev/shm') ||
    process.platform === 'darwin' && process.env.CASTY_TEST_MAC_SHM),
}, async t => {
  const env = { CASTY_TRANSPORT: 'auto', TERM_PROGRAM: 'kitty' };
  for (const first of ['file', 'shm']) {
    await withKitty(env, kitty => {
      try {
        const query = kitty.fileProbeQuery();
        const shm = query.match(/t=s,[^;]*i=(\d+);/)[1];
        const file = query.match(/t=f,[^;]*i=(\d+);/)[1];
        assert.notEqual(shm, file);
        const reply = (id, status = 'OK') => `\x1b_Gi=${id};${status}\x1b\\`;
        kitty.checkFileProbeReply(reply(shm, 'ERROR') + reply(file, 'ENOENT'));
        assert.equal(kitty.transport, 'inline');
        if (first === 'file') {
          kitty.checkFileProbeReply(reply(shm, 'ERROR') + reply(file));
          assert.equal(kitty.transport, 'file');
          assert.match(captureStdout(() => kitty.sendFrame('YWJj')), /a=T,f=100,t=f,/);
          kitty.checkFileProbeReply(reply(shm));
        } else {
          kitty.checkFileProbeReply(reply(shm));
          kitty.checkFileProbeReply(reply(file));
        }
        assert.equal(kitty.transport, 'shm');
        kitty.finishTransportProbe();
        if (first === 'shm') {
          // Fail the next POSIX name allocation after both probes succeeded.
          const random = t.mock.method(crypto, 'randomBytes', () => { throw new Error('no name'); });
          try {
            syncBuiltinESMExports();
            assert.equal(captureStdout(() => kitty.sendFrame('YWJj')), '');
            assert.equal(kitty.transport, 'shm');
          } finally {
            random.mock.restore();
            syncBuiltinESMExports();
          }
        }
      } finally { kitty.cleanup(); }
    });
  }
});

test('a previous shm frame needs a matching placement reply before DA1', {
  skip: process.platform !== 'linux' || !existsSync('/dev/shm'),
}, async () => {
  for (const failure of ['silent', 'evicted', 'stale', 'newer', 'reset', 'scroll']) {
    await withKitty({ CASTY_TRANSPORT: 'shm' }, kitty => {
      try {
        const id = kitty.fileProbeQuery().match(/i=(\d+);/)[1];
        kitty.checkFileProbeReply(`\x1b_Gi=${id};OK\x1b\\`);
        kitty.finishTransportProbe();
        kitty.setDisplaySize(8, 4);
        const [a, b, c] = [1, 2, 3].map(seed => noisePng(seed));
        const send = (data, moved) => captureStdout(() => kitty.sendFrame(data, moved));
        for (const frame of [a, b]) {
          assert.match(send(frame), /a=T,f=100,t=s/);
          kitty.frameAcknowledged();
        }
        if (failure === 'scroll') {
          assert.match(send(a, true), /a=T,f=100,t=s/);
          return;
        }
        assert.ok(send(a).includes('a=p,i=1,p=1,C=1,c=8,r=4,z=-1073741826;'));
        kitty.placementAcknowledged('i=1,p=1;OK');
        assert.equal(captureStdout(kitty.frameAcknowledged), '');
        assert.ok(send(b).includes('a=p,i=2,p=2'));
        if (failure === 'evicted') kitty.placementAcknowledged('i=2,p=2;ENOENT:missing');
        if (failure === 'stale') kitty.placementAcknowledged('i=1,p=1;OK');
        if (failure === 'newer') assert.equal(send(c), '');
        if (failure === 'reset') {
          kitty.resetFrameCache();
          assert.equal(captureStdout(kitty.frameAcknowledged), '');
          assert.match(send(a), /a=T/);
          return;
        }
        const retry = captureStdout(kitty.frameAcknowledged);
        assert.match(retry, /a=T,f=100,t=s/);
        const path = Buffer.from(retry.match(/;([^;\x1b]+)\x1b\\/)[1], 'base64').toString();
        assert.equal(readFileSync('/dev/shm' + path, 'base64'), failure === 'newer' ? c : b);
        kitty.frameAcknowledged();
        assert.match(send(a), /a=T/);
        kitty.frameAcknowledged();
        assert.match(send(b), /a=T/);
      } finally { kitty.cleanup(); }
    });
  }
});

test('a split placement OK between pasted bytes restores the image without typing the reply', {
  skip: process.platform !== 'linux' || !existsSync('/dev/shm'),
}, () => {
  const script = String.raw`
    import assert from 'node:assert/strict';
    import * as kitty from './lib/kitty.js';
    import { setInputReceiver } from './lib/terminal-input.js';
    let pasted = '', writes = '';
    process.stdin.setRawMode = () => {};
    process.stdout.write = s => { writes += s; return true; };
    const input = s => process.stdin.emit('data', s);
    setInputReceiver({
      editing: () => false, queryingSize: () => false, destination: () => ({}),
      key: () => assert.fail('unexpected key'), paste: text => pasted += text, flush() {},
    }, true);
    try {
      const id = kitty.fileProbeQuery().match(/i=(\d+);/)[1];
      kitty.checkFileProbeReply('\x1b_Gi=' + id + ';OK\x1b\\');
      kitty.finishTransportProbe();
      kitty.setDisplaySize(10, 10);
      const a = 'iVBORw0KGgoAAA', b = 'iVBORw0KGgoBBB';
      for (const data of [a, b]) {
        kitty.sendFrame(data);
        kitty.frameAcknowledged();
      }
      kitty.sendFrame(a);
      assert.ok(kitty.awaitingPlacement());
      writes = '';
      input('\x1b[200~left\x1b_Gi=1,');
      input('p=1;OK\x1b');
      input('\\\x1b[?1;2cright\x1b[201~');
      assert.equal(pasted, 'leftright');
      assert.equal(writes, '');
      assert.ok(!kitty.awaitingPlacement());

      // A tab switch forgets the frame, but its reply can still be in transit.
      kitty.sendFrame(b);
      assert.ok(kitty.awaitingPlacement());
      kitty.resetFrameCache();
      writes = '';
      input('\x1b[200~next\x1b_Gi=2,p=2;OK\x1b\\\x1b[?1;2ctab\x1b[201~');
      assert.equal(pasted, 'leftrightnexttab');
      assert.equal(writes, '');
      assert.ok(!kitty.awaitingPlacement());
    } finally { kitty.cleanup(); process.stdin.pause(); }
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, CASTY_TRANSPORT: 'shm', SSH_CLIENT: '', SSH_TTY: '', SSH_CONNECTION: '', TMUX: '' },
    encoding: 'utf8', timeout: 5000,
  });
  assert.equal(result.status, 0, result.stderr);
});

test('Linux shm probes, sends private one-use names and cleans up unread frames',
  { skip: process.platform !== 'linux' || !existsSync('/dev/shm') }, async () => {
    for (const terminal of ['kitty', 'bcon']) {
      await withKitty({ TERM_PROGRAM: terminal, CASTY_TRANSPORT: 'shm' }, kitty => {
        const paths = [];
        function pathOf(command) {
          const encoded = command.match(/t=s,[^;]+;([^\x1b]+)\x1b/)[1];
          const name = Buffer.from(encoded, 'base64').toString();
          assert.match(name, /^\/casty-[0-9a-f]{32}$/);
          const path = '/dev/shm' + name;
          assert.equal(statSync(path).mode & 0o777, 0o600);
          paths.push(path);
          return path;
        }
        try {
          const probe = kitty.fileProbeQuery();
          const id = probe.match(/i=(\d+);/)[1];
          assert.equal(readFileSync(pathOf(probe)).subarray(1, 4).toString(), 'PNG');
          kitty.checkFileProbeReply(`\x1b_Gi=${id};ENOENT\x1b\\`);
          assert.throws(kitty.finishTransportProbe, /transport=shm unavailable/);
          rmSync(paths[0]); // Terminal consumes the probe.
          kitty.checkFileProbeReply(`\x1b_Gi=${id};OK\x1b\\`);
          kitty.finishTransportProbe();
          assert.equal(kitty.transport, 'shm');
          assert.equal(kitty.selectCaptureFormat(), terminal === 'bcon' ? 'jpeg' : 'png');
          const send = data => kitty.sendFrame(Buffer.from(data).toString('base64'));
          const first = pathOf(captureStdout(() => send('first')));
          assert.equal(readFileSync(first, 'utf8'), 'first');
          assert.equal(captureStdout(() => { send('old'); send('latest'); }), '');
          const next = pathOf(captureStdout(() => kitty.frameAcknowledged()));
          assert.equal(readFileSync(next, 'utf8'), 'latest');
          kitty.frameAcknowledged();
          assert.equal(captureStdout(() => send('latest')), '');
          for (const data of ['third', 'fourth']) {
            pathOf(captureStdout(() => send(data)));
            kitty.frameAcknowledged();
          }
          assert.ok(!existsSync(first));
          // Cross two random-byte refills with both consumed and unread objects.
          for (let i = 0; i < 64; i++) {
            const path = pathOf(captureStdout(() => send(String(i))));
            assert.equal(readFileSync(path, 'utf8'), String(i));
            if (i % 2 === 0) rmSync(path);
            kitty.frameAcknowledged();
          }
          assert.equal(new Set(paths).size, paths.length);
        } finally { kitty.cleanup(); }
        assert.ok(paths.every(path => !existsSync(path)));
      });
    }
  });

test('native Kitty accepts the shm probe and loads the PNG', {
  skip: process.platform !== 'linux' || !process.env.CASTY_TEST_KITTY,
}, async () => {
  await withKitty({ TERM_PROGRAM: 'kitty', CASTY_TRANSPORT: 'shm' }, kitty => {
    const parse = command => {
      const script = `
import base64, io
from kitty.fast_data_types import Screen, set_options
from kitty.options.types import defaults
set_options(defaults)
out = io.BytesIO()
screen = Screen(None, 24, 80, 100, 10, 20, 0, out)
data = memoryview(base64.b64decode('${Buffer.from(command).toString('base64')}'))
while data:
    target = screen.test_create_write_buffer()
    data = data[screen.test_commit_write_buffer(data, target):]
    screen.test_parse_written_data(None)
print(screen.grman.image_count, out.getvalue().decode('ascii'))
`;
      const result = spawnSync(process.env.CASTY_TEST_KITTY, ['+runpy', script], { encoding: 'utf8', timeout: 10000 });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout;
    };
    try {
      kitty.checkFileProbeReply(parse(kitty.fileProbeQuery()));
      kitty.finishTransportProbe();
      assert.equal(kitty.transport, 'shm');
      const frame = captureStdout(() => kitty.sendFrame(noisePng(1)));
      assert.match(parse(frame), /^1 /);
      const name = Buffer.from(frame.match(/;([^;]+)\x1b\\/)[1], 'base64').toString();
      assert.equal(existsSync('/dev/shm' + name), false);
    } finally { kitty.cleanup(); }
  });
});

test('large inline frames in tmux split DCS passthrough envelopes below 1 MiB', async () => {
  await withKitty({ TMUX: '/tmp/tmux-1/default,1,0', CASTY_TRANSPORT: 'inline' }, kitty => {
    try {
      kitty.setDisplaySize(80, 24);
      // 525_000 bytes => 129 chunks (split lands on the final chunk: TMUX_SPLIT_LAST_BUF),
      // 600_000 bytes => 147 chunks (split on middle chunk: TMUX_SPLIT_MID_BUF) + removeOld
      for (const [index, payload] of ['A'.repeat(525_000), 'B'.repeat(600_000)].entries()) {
        const output = captureStdout(() => kitty.sendFrame(payload));
        const ack = tmuxWrap(DA1);
        assert.ok(output.startsWith(CURSOR_HOME));
        assert.ok(output.endsWith(ack));
        const body = output.slice(CURSOR_HOME.length, -ack.length);
        const envelopes = [...body.matchAll(/\x1bPtmux;([\s\S]*?)(?<!\x1b)\x1b\\/g)];
        assert.ok(envelopes.length >= 2, `expected split envelopes, got ${envelopes.length}`);
        for (const [full] of envelopes) assert.ok(full.length < 1024 * 1024);
        const unwrapped = envelopes.map(m => m[1].replaceAll('\x1b\x1b', '\x1b')).join('');
        const chunks = [...unwrapped.matchAll(/\x1b_G(?:a=T[^;]*|m=[01]);([A-Za-z0-9+/=]*)\x1b\\/g)].map(m => m[1]);
        assert.equal(chunks.join(''), payload);
        if (index > 0) assert.ok(unwrapped.endsWith(`\x1b_Ga=d,d=i,i=${kitty.windowImageId(1)},q=2;\x1b\\`));
        kitty.frameAcknowledged();
      }
    } finally { kitty.cleanup(); }
  });
});

test('finishTransportProbe releases unused probe artifacts and cleanup clears syncTimer', async t => {
  enableTimers(t.mock, { apis: ['setTimeout'] });
  await withKitty({ TMUX: undefined, TERM_PROGRAM: 'ghostty', CASTY_TRANSPORT: 'auto' }, kitty => {
    try {
      const query = kitty.fileProbeQuery();
      const m = query.match(/\x1b_Ga=q,t=f,f=100,i=\d+;([A-Za-z0-9+/=]+)\x1b\\$/);
      assert.ok(m);
      const probeFile = Buffer.from(m[1], 'base64').toString();
      assert.ok(existsSync(probeFile));
      // Stay in inline mode: unused file probe directory is cleaned up immediately
      kitty.finishTransportProbe();
      assert.equal(kitty.transport, 'inline');
      assert.equal(existsSync(dirname(probeFile)), false);
      captureStdout(() => kitty.clearForResize());
      kitty.cleanup();
      assert.equal(captureStdout(() => t.mock.timers.tick(500)), '');
    } finally { kitty.cleanup(); }
  });
});

test('only a complete tmux XTVERSION reply enables remote passthrough over SSH', async () => {
  await withKitty({ SSH_TTY: '/dev/pts/1', CASTY_TRANSPORT: 'file' }, kitty => {
    for (const name of ['Zellij(4601)', 'libghostty', 'kitty(0.41.1)', 'not tmux 3.7']) {
      kitty.detectRemoteTmux(`\x1bP>|${name}\x1b\\`);
    }
    kitty.detectRemoteTmux('\x1bP>|tmux 3.7');
    assert.equal(kitty.tmux, false);
    kitty.detectRemoteTmux('\x1bP>|tmux 3.7c\x1b\\');
    assert.equal(kitty.tmux, true);
    assert.equal(kitty.transport, 'inline');
    kitty.setRemoteOrigin({ top: 1, left: 36 });
    assert.ok(kitty.setDisplaySize(35, 20));
    const id = kitty.windowImageId(1);
    assert.notEqual(id, 1);
    const payload = 'a'.repeat(4096);
    const image = `\x1b_Ga=T,f=100,q=2,C=1,i=${id},c=35,r=20,z=-1073741826,m=1;${payload}\x1b\\\x1b_Gm=0;bbbb\x1b\\`;
    const frame = captureStdout(() => kitty.sendFrame(payload + 'bbbb'));
    assert.equal(frame, CURSOR_HOME + tmuxWrap('\x1b[3;37H' + image) + tmuxWrap(DA1));
    kitty.frameAcknowledged();
    kitty.setRemoteOrigin({ top: 1, left: 43 });
    assert.ok(kitty.refreshFrameOrigin());
    assert.equal(kitty.kittyAt(2, 1, 'image'), tmuxWrap('\x1b[3;44Himage'));
    assert.equal(kitty.refreshFrameOrigin(), false);
    kitty.setRemoteOrigin(undefined);
    assert.ok(kitty.refreshFrameOrigin());
    assert.equal(kitty.kittyAt(2, 1, 'image'), '\x1b[2;1H' + tmuxWrap('image'));
    kitty.cleanup();
  });
});

test('tmux hides only detached windows or panes obscured by zoom', async () => {
  const { parseOrigin } = await import(moduleUrl);
  const pane = flags => parseOrigin('3 12 on top ' + flags);
  assert.deepEqual(pane('2 0 0 42 Rio 0.5.32'), {
    top: 4, left: 12, hidden: false, client: '42', terminal: 'Rio 0.5.32',
  });
  assert.equal(pane('0 0 1').hidden, true);
  assert.equal(pane('1 1 0').hidden, true);
  assert.equal(pane('1 1 1').hidden, false);
  assert.equal(pane('').hidden, false);
  assert.equal(parseOrigin(''), '');
});

test('same-size tmux reattaches repaint with the new client’s image layers', async t => {
  enableTimers(t.mock, { apis: ['setTimeout'] });
  let client = '20 xterm-256color';
  const display = (cmd, args) => {
    assert.equal(cmd, 'tmux');
    assert.match(args.at(-1), /#\{client_pid\} #\{client_termtype\}/);
    return '0 0 on bottom 1 0 1 ' + client;
  };
  const sync = t.mock.method(childProcess, 'spawnSync', (...args) => ({ stdout: client ? display(...args) : '' }));
  const poll = t.mock.method(childProcess, 'execFile', (cmd, args, opts, cb) => cb(null, display(cmd, args)));
  try {
    syncBuiltinESMExports();
    const env = { TMUX: '/tmp/tmux-test,1,0', TMUX_PANE: '%7', TERM_PROGRAM: 'tmux', SSH_TTY: '/dev/pts/1' };
    await withKitty(env, kitty => {
      kitty.setImageLayers('kitty(0.41.1)');
      kitty.setDisplaySize(80, 25);
      assert.equal(kitty.imageLayer, 'background', 'startup XTVERSION takes priority');
      const layers = [];
      const stop = kitty.watchFrameOrigin(() => {
        assert.ok(kitty.refreshFrameOrigin());
        layers.push(kitty.imageLayer);
      });
      for (client of ['21 Rio 0.5.32', '21 Rio 0.5.32', '22 Rio 0.5.32', '23', '23 kitty(0.41.1)']) {
        t.mock.timers.tick(500);
      }
      stop();
      assert.deepEqual(layers, ['normal', 'normal', 'normal', 'background']);
    });
    await withKitty(env, kitty => {
      kitty.setDisplaySize(80, 25);
      assert.equal(kitty.imageLayer, 'background', 'tmux identifies the client if XTVERSION is missing');
    });
    await withKitty(env, kitty => {
      client = '30 unknown';
      kitty.setImageLayers(undefined, true);
      kitty.setDisplaySize(80, 25);
      assert.equal(kitty.imageLayer, 'background', 'a feature reply can identify support without XTVERSION');
      client = '31 unknown';
      kitty.refreshFrameOrigin();
      assert.equal(kitty.imageLayer, 'normal', 'feature replies belong only to the original client');
    });
    await withKitty(env, kitty => {
      client = '';
      kitty.setImageLayers('kitty(0.41.1)');
      kitty.setDisplaySize(80, 25);
      client = '32 Rio 0.5.32';
      kitty.refreshFrameOrigin();
      assert.equal(kitty.imageLayer, 'normal', 'a failed first poll cannot pin the original terminal');
    });
  } finally {
    sync.mock.restore();
    poll.mock.restore();
    syncBuiltinESMExports();
  }
});

test('a grid fractional on both axes still distinguishes identical PNGs from full replacements', async () => {
  const worker = new Worker(new URL('../lib/png-patch.js', import.meta.url));
  try {
    const compare = async (data, cols, rows) => {
      worker.postMessage({ data, cols, rows });
      return (await once(worker, 'message'))[0];
    };
    for (const filter of [0, 2]) {
      const frame = bit => noisePng(42, 201, 99, pixels => {
        for (let y = 0; y < 99; y++) pixels[y * (201 * 3 + 1)] = filter;
        pixels[pixels.length - 1] ^= bit;
      });
      const seed = frame(0), edited = frame(1);
      worker.postMessage({ seed });
      assert.deepEqual(await compare(seed, 20, 10), []);
      assert.equal(await compare(edited, 20, 10), undefined);
      assert.deepEqual(await compare(edited, 20, 10), []);
      // A single fractional axis still permits a strip on the other axis.
      assert.equal((await compare(seed, 67, 10))[0].cols, 1);
      assert.equal((await compare(seed, 20, 9))[0].rows, 1);
    }
  } finally { worker.postMessage({ close: true }); }
});

test('a final Up cancellation row does not push a full-width band over its area limit', async () => {
  const worker = new Worker(new URL('../lib/png-patch.js', import.meta.url));
  try {
    const width = 201, height = 160, stride = width * 3 + 1;
    function frame(bands) {
      return noisePng(42, width, height, pixels => {
        for (let y = 0; y < height; y++) pixels[y * stride] = 2;
        for (const [start, rows] of bands) {
          for (let i = 0; i < rows; i++) pixels[(start + i) * 20 * stride + 1]++;
          pixels[(start + rows) * 20 * stride + 1] -= rows;
        }
      });
    }
    const seed = frame([]);
    for (const [local, slowFull, limit] of [[true, false, 2], [true, true, 3], [false, false, 4]]) {
      const compare = async bands => {
        worker.postMessage({ seed, data: frame(bands), cols: 20, rows: 8, local, slowFull });
        return (await once(worker, 'message'))[0];
      };
      const [strip] = await compare([[1, limit]]);
      assert.deepEqual([strip.row, strip.rows, strip.cols], [1, limit, 20]);
      assert.equal(await compare([[1, limit + 1]]), undefined);
      const separate = await compare([[0, 1], [6, 1]]);
      assert.deepEqual(separate.map(p => [p.row, p.rows]), [[0, 1], [6, 1]]);
    }
  } finally { worker.postMessage({ close: true }); }
});

test('a slow local full reply permits wider strips only on fractional grids', async () => {
  const worker = new Worker(new URL('../lib/png-patch.js', import.meta.url));
  try {
    const width = 200, height = 99;
    const seed = noisePng(42, width, height);
    const change = w => noisePng(42, width, height, pixels => {
      for (let y = 0; y < height; y++) {
        const start = y * (width * 3 + 1) + 1;
        pixels.fill(255, start, start + w * 3);
      }
    });
    for (const [rows, slowFull, w, accept] of [
      [10, false, 70, false], [9, true, 70, false], [10, true, 80, false], [10, true, 70, true],
    ]) {
      worker.postMessage({ seed, data: change(w), cols: 20, rows, local: true, slowFull });
      const [patches] = await once(worker, 'message');
      if (!accept) assert.equal(patches, undefined);
      else {
        assert.equal(patches.length, 1);
        assert.equal(patches[0].cols, 7);
        assert.equal(patches[0].rows, rows);
        const img = decodePng(Buffer.from(patches[0].data));
        assert.deepEqual(img.px(69, 98), [255, 255, 255]);
      }
    }
  } finally { worker.postMessage({ close: true }); }
});

test('frames restore the hidden IME cursor until the field loses focus', async () => {
  await withKitty({ CASTY_TRANSPORT: 'inline' }, async kitty => {
    kitty.setImeCursor(9, 25);
    assert.ok((await frameOutput(kitty, 'AAAA')).endsWith('\x1b[9;25H' + DA1));
    kitty.setImeCursor(0, 0);
    assert.ok(!(await frameOutput(kitty, 'BBBB')).includes('\x1b[9;25H'));
  });
});

test('auto layers require both matching z values and actions, not just a successful transfer', async () => {
  await withKitty({ TERM_PROGRAM: undefined, CASTY_TRANSPORT: 'inline' }, kitty => {
    const check = (name, answers) => {
      const probe = kitty.imageLayerProbe();
      const ids = [...probe.query.matchAll(/i=(\d+),e=T,z=/g)].map(m => m[1]);
      assert.equal(ids.length, 2);
      for (const [index, keys] of answers.entries()) probe.read('\x1b_Gi=' + ids[index] + keys + '\x1b\\');
      kitty.setImageLayers(name, probe.result());
      return kitty.imageLayer;
    };
    const base = ',e=T,z=-1073741826;OK', patch = ',e=T,z=-1073741825;OK';
    assert.equal(check(undefined, [base, patch]), 'background');
    assert.equal(check('unknown', [base]), 'normal');
    assert.equal(check('unknown', [patch, base]), 'normal');
    assert.equal(check('unknown', [base, patch.replace('T', 'p')]), 'normal');
    assert.equal(check('unknown', [base, patch.replace('OK', 'EINVAL')]), 'normal');
    assert.equal(check('unknown', [base.replace(',e=T', ''), patch]), 'normal');
    assert.equal(check('kitty', [base, ',e=T;OK']), 'normal');
    assert.equal(check('WezTerm', [';OK', ';OK']), 'background');
    assert.equal(check('Rio 0.6.0', [';OK', ';OK']), 'normal');
    assert.equal(check('Rio 0.5.32', [';EINVAL: dimensions required']), 'normal');
  });
});

test('auto layers check placement support when shared memory is confirmed', {
  skip: process.platform !== 'linux' || !existsSync('/dev/shm'),
}, async () => {
  await withKitty({ CASTY_TRANSPORT: 'auto' }, kitty => {
    try {
      const query = kitty.fileProbeQuery();
      const probe = kitty.imageLayerProbe();
      const replies = [...probe.query.matchAll(/a=q,(i=\d+,e=[Tp],z=-\d+)/g)].map(m => '\x1b_G' + m[1] + ';OK\x1b\\');
      assert.equal(replies.length, 4);
      probe.read(replies.slice(0, 2).join(''));
      assert.equal(probe.result(), true, 'only transmit and display is needed without shm');
      const id = query.match(/t=s,f=100,i=(\d+);/)[1];
      kitty.checkFileProbeReply('\x1b_Gi=' + id + ';OK\x1b\\');
      assert.equal(probe.result(), false);
      probe.read(replies[2]);
      assert.equal(probe.result(), false);
      probe.read(replies[3]);
      assert.equal(probe.result(), true);
    } finally { kitty.cleanup(); }
  });
});

test('verified terminals keep page layers below cell backgrounds', async () => {
  for (const TERM_PROGRAM of ['kitty', 'iTerm.app', 'ghostty', 'WezTerm']) {
    await withKitty({ TERM_PROGRAM, CASTY_TRANSPORT: 'inline' }, async kitty => {
      try {
        kitty.setDisplaySize(40, 10);
        const base = noisePng(42, 400, 200);
        const edit = noisePng(42, 400, 200, pixels => { pixels[40 * 1201 + 31] ^= 1; });
        assert.match(await frameOutput(kitty, base), /c=40,r=10,z=-1073741826,/);
        assert.match(await frameOutput(kitty, edit), /c=1,r=1,z=-1073741825;/);
      } finally { kitty.cleanup(); }
    });
  }
});

test('unknown terminals keep the original layer order and compose above the page', async () => {
  await withKitty({ TERM_PROGRAM: undefined, CASTY_TRANSPORT: 'inline' }, async kitty => {
    try {
      kitty.setDisplaySize(40, 10);
      assert.equal(kitty.imageLayer, 'normal');
      kitty.readForeground('\x1b]10;rgb:ee/dd/cc\x07');
      assert.equal(kitty.setImeCursor(7, 23), '\x1b[1;4H');
      const base = noisePng(42, 400, 200);
      const edit = noisePng(42, 400, 200, pixels => { pixels[40 * 1201 + 31] ^= 1; });
      const frame = await frameOutput(kitty, base);
      assert.match(frame, /c=40,r=10,m=1;/);
      assert.ok(frame.endsWith('\x1b[1;4H' + DA1));
      const patch = await frameOutput(kitty, edit);
      assert.match(patch, /c=1,r=1,z=1;/);
      assert.ok(patch.endsWith('\x1b[1;4H' + DA1));
      assert.equal(kitty.setImeCursor(1, 12), '\x1b[1;12H');
      assert.equal(kitty.setImeCursor(0, 0), '');
    } finally { kitty.cleanup(); }
  });
});

test('kitty restores the latest same-line IME move with the frame or at the original deadline', async t => {
  enableTimers(t.mock, { apis: ['setTimeout'] });
  await withKitty({ CASTY_TRANSPORT: 'inline' }, async kitty => {
    const move = (row, col) => kitty.setImeCursor(row, col, true);
    const tick = ms => captureStdout(() => t.mock.timers.tick(ms));
    try {
      assert.equal(move(5, 7), '\x1b[5;7H');
      assert.equal(move(5, 8), '');
      assert.equal(tick(10), '');
      assert.equal(move(5, 9), '');
      assert.equal(tick(6), '\x1b[5;9H');
      assert.equal(move(5, 10), '');
      assert.equal(move(5, 11), '');
      assert.ok((await frameOutput(kitty, 'AAAA')).endsWith('\x1b[5;11H' + DA1));
      assert.equal(tick(30), '');
      assert.equal(move(5, 12), '');
      assert.equal(move(6, 1), '\x1b[6;1H');
      assert.equal(tick(30), '');
      assert.equal(move(6, 2), '');
      assert.equal(kitty.setImeCursor(1, 4), '\x1b[1;4H');
      assert.equal(tick(30), '');
      assert.equal(move(6, 3), '\x1b[6;3H');
      assert.equal(move(6, 4), '');
      kitty.resetFrameCache();
      assert.equal(tick(30), '');
      assert.equal(move(6, 5), '\x1b[6;5H');
      assert.equal(move(6, 7), '');
      assert.equal(move(0, 0), '');
      assert.equal(tick(30), '');
      assert.equal(move(6, 5), '\x1b[6;5H');
      for (const name of ['ghostty 1.4.0', 'WezTerm', 'bcon', 'iTerm2', 'unknown']) {
        kitty.setImageLayers(name, true);
        assert.equal(move(6, 6), '');
        assert.equal(tick(16), '\x1b[6;6H');
      }
    } finally { kitty.cleanup(); }
  });
});

test('normal layers skip only redundant page moves and still restore the URL anchor', async t => {
  enableTimers(t.mock, { apis: ['setTimeout'] });
  await withKitty({ TERM_PROGRAM: 'Rio', CASTY_TRANSPORT: 'inline' }, async kitty => {
    try {
      const anchor = '\x1b[1;4H';
      assert.equal(kitty.setImeCursor(5, 8, true), anchor);
      assert.equal(kitty.setImeCursor(5, 9, true), '');
      assert.equal(captureStdout(() => t.mock.timers.tick(30)), '');
      assert.ok((await frameOutput(kitty, 'AAAA')).endsWith(anchor + DA1));
      assert.equal(kitty.setImeCursor(5, 10), anchor);
      assert.equal(kitty.setImeCursor(6, 10, true), anchor);
      kitty.setImageLayers('bcon');
      assert.equal(kitty.setImeCursor(6, 11, true), '\x1b[6;11H');
    } finally { kitty.cleanup(); }
  });
});

test('local tmux keeps the batched kitty cursor in pane coordinates outside passthrough', async t => {
  enableTimers(t.mock, { apis: ['setTimeout'] });
  await withKitty({ TMUX: '/tmp/example', TERM_PROGRAM: 'tmux', CASTY_TRANSPORT: 'inline' }, async kitty => {
    try {
      kitty.setImageLayers('kitty(0.41.1)');
      assert.equal(kitty.setImeCursor(5, 8, true), '\x1b[5;8H');
      assert.equal(kitty.setImeCursor(5, 9, true), '');
      assert.ok((await frameOutput(kitty, 'AAAA')).endsWith('\x1b\\\x1b[5;9H' + tmuxWrap(DA1)));
      assert.equal(captureStdout(() => t.mock.timers.tick(30)), '');
      kitty.setImageLayers('ghostty 1.4.0');
      assert.equal(kitty.setImeCursor(5, 10, true), '');
      assert.equal(captureStdout(() => t.mock.timers.tick(16)), '\x1b[5;10H');
    } finally { kitty.cleanup(); }
  });
});

test('outer terminal identity overrides the environment and updates a focused field', async () => {
  await withKitty({ TERM_PROGRAM: 'kitty', CASTY_TRANSPORT: 'inline' }, async kitty => {
    kitty.setImeCursor(5, 11);
    for (const name of ['Rio 0.5.32', 'other', 'kitty-like', 'ghostty2']) {
      kitty.setImageLayers(name);
      assert.equal(kitty.imageLayer, 'normal');
    }
    assert.ok((await frameOutput(kitty, 'AAAA')).endsWith('\x1b[1;4H' + DA1));
    for (const name of ['kitty(0.41.1)', 'iTerm2 3.7.10', 'WezTerm 20240203', 'ghostty 1.4.0']) {
      kitty.setImageLayers(name);
      assert.equal(kitty.imageLayer, 'background');
    }
    assert.ok((await frameOutput(kitty, 'BBBB')).endsWith('\x1b[5;11H' + DA1));
  });
});

test('normal layers apply to full frames and crops, including reused placements', {
  skip: process.platform !== 'linux' || !existsSync('/dev/shm'),
}, async t => {
  t.mock.method(Date, 'now', () => 1000);
  await withKitty({ TERM_PROGRAM: 'rio', CASTY_TRANSPORT: 'shm' }, async kitty => {
    try {
      const id = kitty.fileProbeQuery().match(/i=(\d+);/)[1];
      kitty.checkFileProbeReply('\x1b_Gi=' + id + ';OK\x1b\\');
      kitty.finishTransportProbe();
      kitty.setDisplaySize(40, 10);
      const base = noisePng(42, 400, 200);
      const edit = x => noisePng(42, 400, 200, pixels => { pixels[40 * 1201 + 1 + 3 * x] ^= 1; });
      assert.match(await frameOutput(kitty, base), /c=40,r=10;/);
      assert.match(await frameOutput(kitty, edit(10)), /c=1,r=1,z=1;/);
      await frameOutput(kitty, edit(390));
      const reused = await frameOutput(kitty, edit(10), false, () => kitty.placementAcknowledged('i=3,p=1;OK'));
      assert.match(reused, /a=p,[^;]*,z=1;/);
      kitty.resetFrameCache();
      for (const seed of [1, 2]) await frameOutput(kitty, noisePng(seed));
      assert.match(captureStdout(() => kitty.sendFrame(noisePng(1))), /a=p,[^;]*,c=40,r=10;/);
    } finally { kitty.cleanup(); }
  });
});

test('bcon keeps its native preedit colors and follows the page caret', async () => {
  await withKitty({ TERM_PROGRAM: 'bcon' }, kitty => {
    assert.equal(kitty.imeForegroundQuery, '');
    assert.equal(kitty.setImeCursor(4, 7), '\x1b[4;7H');
    assert.equal(kitty.setImeCursor(0, 0), '');
  });
  await withKitty({ TERM_PROGRAM: undefined }, kitty => {
    kitty.readForeground('\x1b]10;rgb:ee/dd/cc\x07');
    kitty.setImageLayers('bcon 1.11.0');
    assert.equal(kitty.setImeCursor(4, 7), '\x1b[4;7H');
    assert.equal(kitty.setImeCursor(0, 0), '');
  });
});

test('page preedit borrows the terminal foreground only when it can restore it', async () => {
  await withKitty({}, kitty => {
    assert.equal(kitty.imeForegroundQuery, '\x1b]10;?\x1b\\');
    const move = '\x1b[4;7H';
    const reply = '\x1b]10;rgb:eeee/dddd/cccc';
    kitty.readForeground(reply + ';extra\x07');
    kitty.readForeground(reply);
    assert.equal(kitty.setImeCursor(4, 7), move);
    kitty.readForeground(reply + '\x07');
    assert.equal(kitty.setImeCursor(4, 7), '\x1b]10;#757575\x1b\\' + move);
    assert.equal(kitty.setImeCursor(4, 8), '\x1b[4;8H');
    assert.equal(kitty.setImeCursor(1, 4), reply + '\x1b\\\x1b[1;4H');
    assert.equal(kitty.setImeCursor(0, 0), '');
    kitty.setImeCursor(4, 7);
    assert.equal(kitty.setImeCursor(0, 0), reply + '\x1b\\');
  });
});

test('page preedit restores the new foreground across terminal theme changes', async () => {
  await withKitty({}, kitty => {
    const white = '\x1b]10;rgb:ff/ff/ff\x1b\\', black = '\x1b]10;rgb:00/00/00\x1b\\';
    const tint = '\x1b]10;#757575\x1b\\';
    const refresh = () => assert.equal(captureStdout(kitty.refreshForeground), kitty.imeForegroundQuery);
    const reply = value => captureStdout(() => kitty.foregroundReply(value));
    kitty.readForeground(white);
    refresh();
    assert.equal(kitty.setImeCursor(4, 7), '\x1b[4;7H', 'delay a new tint until the reply');
    assert.equal(reply(black), tint);
    assert.equal(kitty.setImeCursor(0, 0), black);
    kitty.setImeCursor(4, 7);
    refresh();
    assert.equal(reply(white), tint);
    refresh();
    assert.equal(reply('\x1b]10;rgb:7575/7575/7575\x07'), '', 'never save our own tint');
    refresh();
    assert.equal(kitty.setImeCursor(0, 0), white, 'exit before a reply still restores the last known color');
    assert.equal(reply(black), black, 'a late reply corrects a blur during the query');
    assert.equal(reply(white), '', 'ignore unsolicited replies');
    kitty.setImeCursor(4, 7);
    assert.equal(kitty.setImeCursor(0, 0), black);
  });
});

test('automatic layers replace the full image on page caret transitions only', async () => {
  await withKitty({ CASTY_TRANSPORT: 'inline' }, async kitty => {
    try {
      kitty.followImeLayer(() => assert.fail('the last image is still cached'));
      kitty.setDisplaySize(40, 10);
      const base = noisePng(13, 400, 200);
      const edit = noisePng(13, 400, 200, pixels => { pixels[40 * 1201 + 1] ^= 1; });
      assert.match(await frameOutput(kitty, base), /c=40,r=10,m=1;/);
      assert.match(await frameOutput(kitty, edit), /c=1,r=1,z=1;/);
      const focus = captureStdout(() => kitty.setImeCursor(6, 12));
      assert.match(focus, /c=40,r=10,z=-1073741826,m=1;/);
      assert.ok(focus.indexOf('a=T') < focus.indexOf('a=d,d=i,i=3'));
      assert.ok(focus.endsWith('\x1b[6;12H' + DA1));
      kitty.frameAcknowledged();
      assert.equal(captureStdout(() => kitty.setImeCursor(7, 15)), '');
      assert.match(await frameOutput(kitty, base), /c=1,r=1,z=-1073741825;/);
      const blur = captureStdout(() => kitty.setImeCursor(0, 0));
      assert.match(blur, /c=40,r=10,m=1;/);
      assert.doesNotMatch(blur, /z=-/);
      kitty.frameAcknowledged();
    } finally { kitty.cleanup(); }
  });
});

test('automatic layers preserve the newest pending frame and request a missing base on focus', async () => {
  await withKitty({ CASTY_TRANSPORT: 'file' }, kitty => {
    let redraws = 0;
    kitty.followImeLayer(() => redraws++);
    try {
      captureStdout(() => kitty.sendFrame('AAAA'));
      assert.equal(captureStdout(() => {
        kitty.sendFrame('BBBB');
        kitty.sendFrame('CCCC');
        kitty.setImeCursor(2, 8);
      }), '');
      const next = captureStdout(() => kitty.frameAcknowledged());
      assert.match(next, /z=-1073741826/);
      const path = Buffer.from(next.match(/;([^;]+?)\x1b\\/)[1], 'base64').toString();
      assert.equal(readFileSync(path).toString('base64'), 'CCCC');
      kitty.frameAcknowledged();
      kitty.resetFrameCache();
      kitty.setImeCursor(0, 0);
      assert.equal(redraws, 0);
      kitty.setImeCursor(4, 5);
      assert.equal(redraws, 1);
    } finally { kitty.cleanup(); }
  });
});

test('explicit image layers and unsupported automatic layers stay fixed', async () => {
  for (const layer of ['background', 'normal', 'auto']) {
    await withKitty({ TERM_PROGRAM: 'rio', CASTY_TRANSPORT: 'inline' }, async kitty => {
      kitty.configureImageLayer(layer);
      kitty.followImeLayer(() => assert.fail('unexpected layer redraw'));
      const output = await frameOutput(kitty, 'AAAA');
      assert.equal(output.includes('z=-1073741826'), layer === 'background');
      assert.equal(captureStdout(() => {
        assert.equal(kitty.setImeCursor(3, 7), layer === 'background' ? '\x1b[3;7H' : '\x1b[1;4H');
        kitty.setImeCursor(0, 0);
      }), '');
      kitty.cleanup();
    });
  }
});

test('normal images stay above cell backgrounds through CJK input', async () => {
  for (const terminal of ['kitty', 'ghostty', 'bcon']) {
    await withKitty({ CASTY_TRANSPORT: 'inline' }, async kitty => {
      try {
        kitty.configureImageLayer('normal');
        kitty.setImageLayers(terminal, true);
        assert.equal(kitty.imageLayerProbe(), undefined);
        kitty.followImeLayer(() => assert.fail('unexpected redraw'), true);
        const anchor = terminal === 'bcon' ? '\x1b[3;7H' : '\x1b[1;4H';
        assert.equal(kitty.setImeCursor(3, 7), anchor);
        assert.equal(kitty.noteImeText('日本語'), false);
        const frame = await frameOutput(kitty, 'AAAA');
        assert.doesNotMatch(frame, /,z=-/);
        assert.ok(frame.endsWith(anchor + DA1));
      } finally { kitty.cleanup(); }
    });
  }
});

test('English auto layers wait for CJK text unless the locale already indicates it', async () => {
  await withKitty({ CASTY_TRANSPORT: 'inline' }, async kitty => {
    assert.equal(kitty.deferPageIme('en-US', { LANG: 'en_GB.UTF-8' }), true);
    assert.equal(kitty.deferPageIme('en', { LC_ALL: 'C', LANG: 'ja_JP.UTF-8' }), false);
    assert.equal(kitty.deferPageIme('en', { LC_CTYPE: 'zh-TW' }), false);
    assert.equal(kitty.deferPageIme('ko', {}), false);
    assert.equal(kitty.deferPageIme('ja-JP', {}), false);
    kitty.followImeLayer(() => assert.fail('cached base missing'), true);
    try {
      kitty.setDisplaySize(40, 10);
      kitty.readForeground('\x1b]10;rgb:ffff/ffff/ffff\x07');
      await frameOutput(kitty, 'AAAA');
      const focus = captureStdout(() => {
        assert.equal(kitty.setImeCursor(4, 8, true), '\x1b[1;4H');
        for (const text of ['a', '123', 'é', '😀', undefined]) assert.equal(kitty.noteImeText(text), false);
        assert.equal(kitty.setImeCursor(5, 3, true), '');
      });
      assert.equal(focus, '');
      assert.doesNotMatch(await frameOutput(kitty, 'BBBB'), /z=-/);
      const commit = captureStdout(() => {
        assert.equal(kitty.noteImeText('日本語'), true);
        assert.equal(kitty.setImeCursor(5, 3, true), '\x1b]10;#757575\x1b\\\x1b[5;3H');
      });
      assert.match(commit, /z=-1073741826/);
      assert.equal(kitty.noteImeText('かな'), false);
      kitty.frameAcknowledged();
      captureStdout(() => kitty.setImeCursor(0, 0));
      kitty.frameAcknowledged();
      assert.match(captureStdout(() => kitty.setImeCursor(2, 7)), /z=-1073741826/);
    } finally { kitty.cleanup(); }
  });
});

test('automatic layers recognize kana, Hangul and Bopomofo without a Han character', async () => {
  for (const text of ['かな', 'カナ', '한글', 'ㄅ']) {
    await withKitty({}, kitty => {
      kitty.followImeLayer(() => {}, true);
      assert.equal(kitty.noteImeText(text), true);
    });
  }
});

test('native composition tracks the field without tinting or replacing normal images', async () => {
  for (const terminal of ['bcon 1.12.0', 'ghostty 1.4.0']) {
    await withKitty({ CASTY_TRANSPORT: 'inline' }, async kitty => {
      try {
        if (terminal.startsWith('ghostty')) kitty.configureImageLayer('native');
        kitty.setImageLayers(terminal);
        kitty.followImeLayer(() => assert.fail('unexpected redraw'), true);
        kitty.readForeground('\x1b]10;rgb:ff/ff/ff\x07');
        assert.equal(kitty.imageLayer, 'native');
        kitty.setDisplaySize(40, 10);
        const base = noisePng(42, 400, 200);
        const edit = noisePng(42, 400, 200, pixels => { pixels[40 * 1201 + 31] ^= 1; });
        assert.match(await frameOutput(kitty, base), /c=40,r=10,m=1;/);
        assert.equal(captureStdout(() => {
          assert.equal(kitty.setImeCursor(3, 7), '\x1b[3;7H');
          kitty.noteImeText('日本語');
          assert.equal(kitty.setImeCursor(3, 13), '\x1b[3;13H');
        }), '');
        const patch = await frameOutput(kitty, edit);
        assert.match(patch, /c=1,r=1,z=1;/);
        assert.ok(patch.endsWith('\x1b[3;13H' + DA1));
        assert.equal(captureStdout(() => kitty.setImeCursor(0, 0)), '');
      } finally { kitty.cleanup(); }
    });
  }
});

test('a client change restores the field from a deferred English anchor', async () => {
  await withKitty({ CASTY_TRANSPORT: 'inline' }, async kitty => {
    try {
      kitty.followImeLayer(() => assert.fail('unexpected redraw'), true);
      assert.equal(kitty.setImeCursor(3, 7), '\x1b[1;4H');
      kitty.setImageLayers('bcon 1.12.0');
      assert.ok((await frameOutput(kitty, 'AAAA')).endsWith('\x1b[3;7H' + DA1));
      kitty.setImageLayers('kitty');
      const back = await frameOutput(kitty, 'BBBB');
      assert.doesNotMatch(back, /z=-/);
      assert.ok(back.endsWith('\x1b[1;4H' + DA1));
    } finally { kitty.cleanup(); }
  });
});

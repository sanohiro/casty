// Time complete stdin reads with a fake CDP connection and an active tab.
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setImmediate as turn } from 'node:timers/promises';
import assert from 'node:assert/strict';

const [root = '.', mode = 'hover', reads = '10500'] = process.argv.slice(2);
const n = Number(reads);
assert.ok(Number.isSafeInteger(n) && n > 0);
assert.ok(['hover', 'single', 'moving', 'flip', 'wheel', 'jitter', 'cross', 'side', 'turn', 'pixel', 'kitty'].includes(mode));
const stdin = Object.assign(new EventEmitter(), { setRawMode() {}, setEncoding() {}, resume() {} });
Object.defineProperty(process, 'stdin', { value: stdin, configurable: true });
let bytes = 0, events = 0, delta = 0, keys = 0;
const tty = { columns: 100, rows: 34, write(x) { bytes += Buffer.byteLength(x); return true; } };
const stdout = process.stdout;
Object.defineProperty(process, 'stdout', { value: tty, configurable: true });
const home = mkdtempSync(join(tmpdir(), 'casty-input-queue-'));
process.env.HOME = home;
process.on('exit', () => rmSync(home, { recursive: true, force: true }));
delete process.env.TMUX;
process.env.TERM_PROGRAM = ['jitter', 'cross', 'pixel'].includes(mode) ? 'ghostty' : 'kitty';
process.env.CASTY_TRACE_MOUSE = '0';
const { startInputHandling } = await import(resolve(root, 'lib/input.js'));
const { loadKeyBindings } = await import(resolve(root, 'lib/keys.js'));
const client = new EventEmitter();
client.send = async (method, params) => {
  if (method === 'Input.dispatchMouseEvent') {
    events++;
    delta += params.deltaY || params.deltaX || 0;
  }
  if (method === 'Input.dispatchKeyEvent') keys++;
  return method === 'Page.getNavigationHistory' ? { entries: [], currentIndex: -1 } : {};
};
const noop = () => {};
const bar = startInputHandling(client, 10, 20, 1, loadKeyBindings(), noop, noop, noop, {
  tabs: { row: () => 0, releaseOwners: new Map(), hasDialog: () => false },
  keyboardFlags: mode === 'kitty' ? 31 : 0, macOption: process.argv[5] === 'mac', streamingMotion: () => true,
});
bar.setFrame({ id: 'main', url: 'about:blank' });
const burst = mode === 'single' ? 1 : mode === 'kitty' ? 4 : 16;
const packets = Array.from({ length: 250 }, (_, i) => Array.from({ length: burst }, (_, j) => {
  const k = i * burst + j, code = 97 + k % 24;
  if (mode === 'jitter' || mode === 'cross') {
    const step = k % 5;
    const x = 13 + step * (mode === 'cross' ? 10 : 1);
    const y = 24 + step * (mode === 'cross' ? 20 : 1);
    return '\x1b[<65;' + x + ';' + y + 'M';
  }
  if (mode === 'side') return '\x1b[<67;13;24M';
  if (mode === 'turn') return '\x1b[<' + (66 + k % 2) + ';13;24M';
  if (mode === 'pixel') return '\x1b[<67;' + (13 + k % 5) + ';24M';
  if (mode === 'moving') return '\x1b[<65;' + (13 + k % 5) + ';24M';
  if (mode === 'flip') return '\x1b[<' + (64 + k % 2) + ';13;24M';
  if (mode === 'wheel') return '\x1b[<65;13;24M';
  if (mode === 'kitty') return '\x1b[' + code + ';1:1;' + code + 'u\x1b[' + code + ';1:3u';
  return '\x1b[<35;' + (k % 90 + 2) + ';' + (k % 29 + 2) + 'M';
}).join(''));

async function run(count) {
  for (let i = 0; i < count; i++) {
    stdin.emit('data', packets[i % packets.length]);
    if (burst < 16 || i % 32 === 0) await turn();
  }
  await turn();
}
try {
  await run(Math.min(2000, n >> 2));
  bytes = events = delta = keys = 0;
  const cpu = process.cpuUsage(), start = performance.now();
  await run(n);
  const ms = performance.now() - start, usage = process.cpuUsage(cpu);
  stdout.write(JSON.stringify({ root, node: process.version, mode, n, burst, bytes, events, delta, keys,
    ns: ms * 1e6 / n / burst, cpuNs: (usage.user + usage.system) * 1000 / n / burst }) + '\n');
} finally {
  bar.setActive(false);
}

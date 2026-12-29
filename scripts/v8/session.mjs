// Measure the actual host codec, with Socket.push() replacing network I/O.
// Keep UTF-8 conversion and receive chunking in the measured path.
import assert from 'node:assert/strict';
import { Socket } from 'node:net';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { WindowConnection } = await import(pathToFileURL(resolve(process.argv[2] || '.', 'lib/window-session.js')));
const filter = new RegExp(process.argv[3] || '');
const socket = new Socket();
const peer = new WindowConnection(socket);
await new Promise(resolve => setImmediate(resolve));
let bytes, count, last, split;
socket.write = line => {
  const chunk = Buffer.from(line);
  bytes += chunk.length;
  if (split) {
    socket.push(chunk.subarray(0, 1024));
    socket.push(chunk.subarray(1024));
  } else socket.push(chunk);
  return true;
};
peer.on('changed', info => { count++; last = info; });

const results = {};
for (const [name, title, url, n] of [
  ['short', 'Home', 'https://example.org', 40000],
  ['jp', 'ニュース速報', 'https://example.org/日本語', 25000],
  ['url', 'Image', 'data:image/png;base64,' + 'ABCD'.repeat(16384), 600],
  ['mixed', '発表', 'https://example.org/' + 'a'.repeat(4096), 5000],
  ['split', '発表', 'https://example.org/' + 'a'.repeat(4096), 5000],
  ['rare', '段落\u2028次\u2029頁', 'https://example.org/', 20000],
  ['dense', 'x\u2028\u2029'.repeat(1024), '', 400],
]) {
  if (!filter.test(name)) continue;
  split = name === 'split';
  count = bytes = 0;
  const message = { method: 'changed', params: { targetId: 'F'.repeat(32), type: 'page', title, url, attached: true } };
  function replay(count) {
    for (let i = 0; i < count; i++) peer.write(message);
  }
  replay(n / 2);
  bytes = count = 0;
  const cpu = process.cpuUsage(), start = performance.now();
  replay(n);
  const elapsed = performance.now() - start;
  const { user, system } = process.cpuUsage(cpu);
  assert.equal(count, n);
  assert.deepEqual(last, message.params);
  results[name] = { n, bytes, us: 1000 * elapsed / n, cpu: (user + system) / n };
}
socket.destroy();
console.log(JSON.stringify(results));

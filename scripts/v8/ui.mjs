// Compare the actual checked-out modules, including rendering and UTF-8 sizing.
// A redirected stdout would measure the receiving program and its pipe as well.
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { EventEmitter } from 'node:events';
import { setImmediate as turn } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const root = pathToFileURL(resolve(process.argv[2] || '.') + '/');
process.env.CASTY_TRANSPORT = 'inline';
delete process.env.TMUX;
delete process.env.CASTY_TRACE_MOUSE;
const { UrlBar } = await import(new URL('lib/urlbar.js', root));
const { TabBar, windowTitle } = await import(new URL('lib/tabbar.js', root));

const stdout = process.stdout;
let bytes, writes;
const tty = {
  columns: 80,
  rows: 25,
  write(chunk) {
    writes++;
    bytes += Buffer.byteLength(chunk);
    return true;
  },
};
// Verify in a separate process. Prefix each event with its type and byte
// length so a change in write boundaries counts even for identical text.
const verify = process.argv[4] === '--verify';
let hash;
function record(type, chunk) {
  hash?.update(type + Buffer.byteLength(chunk) + ':').update(chunk);
}
if (verify) tty.write = chunk => { record('w', chunk); return true; };
Object.defineProperty(process, 'stdout', { value: tty, configurable: true });
const results = {};
const filter = new RegExp(process.argv[3] || '');
const repeat = Number(process.env.CASTY_BENCH_REPEAT || 1);
if (!Number.isSafeInteger(repeat) || repeat < 1) throw new Error('Expected a positive repeat count');

function begin(name, n) {
  if (verify) {
    hash = createHash('sha256');
    return () => {
      results[name] = { n, digest: hash.digest('hex') };
      hash = null;
    };
  }
  bytes = writes = 0;
  const cpu = process.cpuUsage(), start = performance.now();
  return () => {
    const elapsed = performance.now() - start;
    const { user, system } = process.cpuUsage(cpu);
    results[name] = { n, bytes, writes, us: elapsed * 1000 / n, cpu: (user + system) / n };
  };
}

function measure(name, n, step) {
  if (!filter.test(name)) return;
  n *= repeat;
  const run = verify
    ? count => { for (let i = 0; i < count; i++) { hash.update('|'); step(i); } }
    : count => { for (let i = 0; i < count; i++) step(i); };
  // Include first paints and warm-up in verification only.
  let finish;
  if (verify) finish = begin(name, n);
  run(Math.ceil(n / 4) * 2);
  if (!verify) finish = begin(name, n);
  run(n);
  finish();
}

for (const [kind, title, n] of [
  ['short', 'Daily news', 64000], ['short-jp', '今日の天気', 48000],
  ['ascii', 'x'.repeat(255), 960], ['jp', '日本語'.repeat(85), 2400],
  ['mixed', 'a'.repeat(245) + 'e\u0301日本語', 960], ['emoji', '👩‍💻'.repeat(51), 5200],
]) {
  const titles = ['a' + title, 'b' + title];
  measure('title/' + kind, n, i => tty.write(windowTitle(titles[i & 1])));
}
for (const [kind, title, count, n] of [
  ['short', 'Doc', 1, 20000], ['common', 'Daily news', 4, 5200],
  ['news', '新着記事と今日のニュース', 4, 1400], ['technologist', '👩‍💻'.repeat(10), 4, 1400],
  ['spaces', '新聞 新聞 新聞 新聞 新聞', 4, 1400],
  ['japanese', '天気予報', 4, 1600], ['long', '日本語'.repeat(60), 30, 256],
  ['emoji', '👩‍💻'.repeat(24), 30, 448], ['switch', '動画ニュース', 30, 900],
  ['one-change', '日'.repeat(128), 30, 320], ['resize', 'お知らせ', 30, 640],
]) {
  const strip = new TabBar();
  const tabs = Array.from({ length: count }, (_, id) => ({ id, title: title + id }));
  const labels = tabs.map(t => ['a' + t.title, 'b' + t.title]);
  measure('tabs/' + kind, n, i => {
    if (kind === 'one-change') tabs[1].title = labels[1][i & 1];
    else if (kind !== 'switch' && kind !== 'resize') {
      for (let j = 0; j < tabs.length; j++) tabs[j].title = labels[j][i & 1];
    }
    strip.draw(tabs, tabs[kind === 'switch' ? i % count : 0], kind === 'resize' && i % 2 ? 160 : 80, 25);
  });
}
for (const [kind, text, n] of [
  ['url', 'https://example.com/page', 24000], ['short-jp', '次のページ', 5000],
  ['long-jp', '界'.repeat(1024), 128], ['uncached-jp', '字a'.repeat(2304), 16],
  ['emoji', '👩‍💻'.repeat(90), 960],
]) {
  const bar = Object.assign(new UrlBar(), { editing: true, text, cursor: kind === 'emoji' ? 45 : text.length >> 1 });
  measure('arrows/' + kind, n, i => bar.handleInput(i & 1 ? '\x1b[C' : '\x1b[D'));
}
for (const [kind, text, insert, n] of [
  ['tiny', 'a', 'x', 24000], ['url', 'https://example.com/page', 'x', 24000],
  ['long', 'x'.repeat(2048), 'y', 2400], ['paste', 'ab', 'a'.repeat(65536), 128],
  ['jp', '界'.repeat(80), 'a', 720], ['mixed', 'abc'.repeat(40), '👩‍💻', 720],
  ['end-jp', '次のページ', '次', 3200], ['combining', 'e', '\u0301', 5000],
]) {
  const bar = Object.assign(new UrlBar(), { editing: true });
  measure('insert/' + kind, n, i => {
    bar.text = text;
    bar.cursor = i % 2 ? text.length : text.length >> 1;
    bar._scrollStart = 0;
    if (kind === 'paste') bar.insertText(insert);
    else bar.handleInput(insert);
  });
}
// Alternate two pastes so that the previous edit cannot supply the result.
for (const [kind, text, n] of [
  ['url', 'https://example.org/資料/' + 'a'.repeat(200), 1600],
  ['query', 'a'.repeat(1000) + 'e\u0301👩‍💻' + 'b'.repeat(1000), 180],
  ['large', 'x'.repeat(8192) + '界', 20],
  ['large-jp', 'あア，漢字…'.repeat(1024), 16],
  ['kana-mark', 'カ\u3099'.repeat(180), 160],
  ['ascii', 'x'.repeat(2000), 4000], ['jp', '日本語'.repeat(60), 1600],
]) {
  const bar = Object.assign(new UrlBar(), { editing: true });
  const inputs = [text + '1', text + '2'];
  measure('replace/' + kind, n, i => {
    bar.selectAll = true;
    bar.insertText(inputs[i & 1]);
    if (verify) record('edit', JSON.stringify([bar.text, bar.cursor, bar._scrollStart]));
  });
}
// Keep the previous edit's geometry live while appending to a growing string.
for (const [kind, letter, n] of [['ascii', 's', 32000], ['jp', '界', 1200], ['emoji', '👩‍💻', 720]]) {
  const bar = Object.assign(new UrlBar(), { editing: true });
  measure('type/' + kind, n, i => {
    if (i % 64 === 0) bar.handleInput('\x15');
    bar.handleInput(letter);
  });
}
// Delete successive characters from the previous redraw, including a search query.
for (const [kind, key, seed, n] of [
  ['ascii', '\x7f', 'abc', 16000], ['jp', '\x7f', '日本語', 960],
  ['middle', '\x1b[3~', '👩‍💻é🇯🇵', 640], ['search', '\x7f', '日本語', 960],
]) {
  if (!filter.test('delete/' + kind)) continue;
  const bar = Object.assign(new UrlBar(), { editing: true });
  if (kind === 'search') bar.startSearch(() => {});
  const text = seed.repeat(kind === 'middle' ? 32 : 16);
  measure('delete/' + kind, n, i => {
    if (i % 48 === 0) {
      bar.selectAll = true;
      bar.insertText(text);
      if (kind === 'middle') bar.cursor = 24;
    }
    bar.handleInput(key);
    if (verify) record('edit', JSON.stringify([bar.text, bar.cursor]));
  });
}
for (const [kind, key] of [['backspace', '\x7f'], ['delete', '\x1b[3~'], ['word', '\x17']]) {
  for (const [size, text, cursor, n] of [
    ['short', 'https://a.test/foo bar', 11, 6000], ['long', 'a'.repeat(2048), 1024, 480],
    ['mixed', '👩‍💻é🇯🇵'.repeat(12), 18, 200],
  ]) {
    const bar = Object.assign(new UrlBar(), { editing: true });
    measure('erase/' + kind + '/' + size, n, () => {
      bar.text = text;
      bar.cursor = cursor;
      bar._scrollStart = 0;
      bar.handleInput(key);
    });
  }
}
for (const [kind, text, n] of [['short', 'Name', 2400], ['long', '資料'.repeat(512), 40]]) {
  const bar = new UrlBar();
  bar.setDialog('prompt', 'Name');
  measure('prompt/' + kind, n, () => bar.setDialogMessage(text));
  bar.setHidden(true);
}
for (const [kind, text, n] of [
  ['short', 'Continue?', 10000], ['ascii', 'abc '.repeat(512), 400],
  ['mixed', 'A'.repeat(1024) + '日本語' + 'B'.repeat(1024), 80], ['jp', '確認'.repeat(100), 300],
]) {
  const bar = new UrlBar();
  measure('dialog/' + kind, n, () => bar.setDialog('alert', text));
  bar.setHidden(true);
}
for (const [kind, text, n] of [
  ['prefix', '/r', 16000], ['zoom', '/zoom ', 14000], ['short', '/b 次のページ', 5200],
  ['long', '/b ' + '界'.repeat(1024), 72],
]) {
  const bar = Object.assign(new UrlBar(), { editing: true, text, cursor: text.length });
  measure('command/' + kind, n, i => bar.handleInput(i & 1 ? '\x1b[C' : '\x1b[D'));
}

// Exercise the terminal decoder, including opening and closing the paste.
const stdin = Object.assign(new EventEmitter(), { setRawMode() {}, setEncoding() {}, resume() {} });
Object.defineProperty(process, 'stdin', { value: stdin, configurable: true });
const { setInputReceiver, readClipboard } = await import(new URL('lib/terminal-input.js', root));
let pasted = 0;
const receiver = {
  destination: () => receiver, ownsKey: target => target === receiver, editing: () => false, queryingSize: () => false, flush() {},
  key(token, focus) { if (verify) record(focus ? 'held' : 'key', token); },
  paste(text) { pasted += text.length; },
};
if (verify) receiver.paste = text => { record('p', text); pasted += text.length; };
setInputReceiver(receiver, true);
for (const [kind, unit, count, n] of [
  ['short', 'abc', 8, 20000], ['16k', 'abc', 5461, 800], ['large', 'abc', 349525, 16],
  ['japanese', '日本語', 116508, 16], ['split', 'abc', 349525, 16], ['invalid', 'abc', 349525, 16],
]) {
  const name = 'clipboard/' + kind;
  if (!filter.test(name)) continue;
  const text = unit.repeat(count);
  const prefix = '\x1b]52;c';
  const packet = (kind === 'split' ? '' : prefix) + ';' + Buffer.from(text).toString('base64')
    + (kind === 'invalid' ? '_' : '') + '\x07';
  const chunks = kind === 'split' ? [prefix] : [];
  for (let i = 0; i < packet.length; i += 4096) chunks.push(packet.slice(i, i + 4096));
  let received;
  const receive = value => {
    received = value;
    if (verify) record(value === null ? 'invalid' : 'clipboard', value ?? '');
  };
  measure(name, n, () => {
    received = undefined;
    readClipboard(receiver, receive);
    for (const chunk of chunks) stdin.emit('data', chunk);
  });
  assert.equal(received, kind === 'invalid' ? null : text);
}
for (const [kind, text, n] of [['short', 'hello', 15000], ['16k', 'a'.repeat(16384), 1900]]) {
  const name = 'paste/' + kind;
  const packet = '\x1b[200~' + text + '\x1b[201~';
  pasted = 0;
  measure(name, n, () => stdin.emit('data', packet));
  if (results[name]) {
    const count = results[name].n;
    assert.equal(pasted, text.length * (count + Math.ceil(count / 4) * 2));
  }
}
const mouse = '\x1b[<35;21;5M';
for (const [name, packet, n] of [
  ['letter', 'a', 160000], ['mouse', mouse, 120000], ['burst', mouse.repeat(16), 12000],
  ['mixed', 'a' + mouse + '\x1b[97;1:1u\x1b[?1;2c界', 32000],
]) {
  measure('input/' + name, n, () => stdin.emit('data', packet));
}
measure('input/split', 24000, () => {
  stdin.emit('data', mouse.slice(0, 6));
  stdin.emit('data', mouse.slice(6));
});
setInputReceiver(receiver, false);

// Include the tab input queue and address-row redraw for a full paste.
if (filter.test('paste/edit')) {
  const { startInputHandling } = await import(new URL('lib/input.js', root));
  const client = new EventEmitter();
  client.send = async method => method === 'Page.getNavigationHistory' ? { entries: [], currentIndex: -1 } : {};
  const noop = () => {};
  const bar = startInputHandling(client, 10, 20, 1, {}, noop, noop, noop, {
    tabs: { row: () => 0, releaseOwners: new Map() },
  });
  bar.setFrame({ id: 'main', url: 'about:blank' });
  bar.startEditing();
  const text = 'a'.repeat(16384);
  const packet = '\x1b[200~' + text + '\x1b[201~';
  const n = 340 * repeat;
  async function run(count) {
    for (let i = 0; i < count; i++) {
      bar.selectAll = true;
      stdin.emit('data', packet);
      await turn();
      if (verify) record('p', bar.text);
    }
    assert.equal(bar.text, text);
  }
  let finish;
  if (verify) finish = begin('paste/edit', n);
  await run(n / 2);
  await turn();
  if (!verify) finish = begin('paste/edit', n);
  await run(n);
  finish();
  bar.cancelEditing();
  bar.setActive(false);
}
stdout.write(JSON.stringify(results) + '\n');

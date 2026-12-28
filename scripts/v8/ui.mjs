// Compare the actual checked-out modules, including rendering and UTF-8 sizing.
// A redirected stdout would measure the receiving program and its pipe as well.
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';

const root = pathToFileURL(resolve(process.argv[2] || '.') + '/');
process.env.CASTY_TRANSPORT = 'inline';
delete process.env.TMUX;
delete process.env.CASTY_TRACE_MOUSE;
const { UrlBar } = await import(new URL('lib/urlbar.js', root));
const { TabBar } = await import(new URL('lib/tabbar.js', root));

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
Object.defineProperty(process, 'stdout', { value: tty, configurable: true });
const results = {};
const filter = new RegExp(process.argv[3] || '');
const repeat = Number(process.env.CASTY_BENCH_REPEAT || 1);
if (!Number.isSafeInteger(repeat) || repeat < 1) throw new Error('Expected a positive repeat count');

function measure(name, n, step) {
  if (!filter.test(name)) return;
  n *= repeat;
  const run = n => { for (let i = 0; i < n; i++) step(i); };
  run(Math.ceil(n / 4) * 2);
  bytes = writes = 0;
  const cpu = process.cpuUsage(), start = performance.now();
  run(n);
  const elapsed = performance.now() - start;
  const { user, system } = process.cpuUsage(cpu);
  results[name] = { n, bytes, writes, us: elapsed * 1000 / n, cpu: (user + system) / n };
}

for (const [kind, title, count, n] of [
  ['short', 'Doc', 1, 20000], ['common', 'Daily news', 4, 5200],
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
  ['long-jp', '界'.repeat(1024), 128], ['emoji', '👩‍💻'.repeat(90), 960],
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
const { setInputReceiver } = await import(new URL('lib/terminal-input.js', root));
let pasted = 0;
const receiver = {
  destination: () => receiver, editing: () => false, queryingSize: () => false, flush() {},
  paste(text) { pasted += text.length; },
};
setInputReceiver(receiver, true);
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
setInputReceiver(receiver, false);
stdout.write(JSON.stringify(results) + '\n');

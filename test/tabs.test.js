import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CDPClient } from '../lib/cdp.js';
import { layoutTabs, TabBar } from '../lib/tabbar.js';
import { decodePng, waitFor } from '../scripts/e2e/harness.mjs';

test('narrow tab strips keep the selection, close and new tab in bounds', () => {
  const tabs = new Map(Array.from({ length: 12 }, (_, i) => [i, { id: i, title: '新しいタブ\x1b[2J' }]));
  const bar = new TabBar();
  for (const cols of [1, 4, 9, 24, 80]) {
    bar.layout = layoutTabs(tabs, tabs.get(10), cols);
    const { hits, plus, line } = bar.layout;
    assert.ok(plus >= 1 && plus <= cols);
    assert.doesNotMatch(line, /\x1b\[2J/);
    assert.deepEqual(bar.action(plus, false), { name: 'tab_new' });
    if (cols < 4) continue;
    assert.ok(line.includes('…'));
    const active = hits.find(tab => tab.id === 10);
    assert.deepEqual(bar.action(active.start, false), { name: 'tab_select', id: 10 });
    assert.deepEqual(bar.action(active.start, true), { name: 'tab_close', id: 10 });
    if (active.close) assert.deepEqual(bar.action(active.close, false), { name: 'tab_close', id: 10 });
    assert.ok(hits.at(-1).end < plus);
  }
});

test('overflow arrows select the nearest hidden tab and stay clear of tab and new-tab actions', () => {
  const tabs = new Map(Array.from({ length: 12 }, (_, id) => [id, { id, title: 'T' + id }]));
  const bar = new TabBar();
  for (let cols = 4; cols <= 112; cols++) {
    for (const active of tabs.values()) {
      bar.layout = layoutTabs(tabs, active, cols);
      const { hits, line, plus } = bar.layout;
      const row = line.replace(/\x1b\[[\d;]*m/g, '');
      assert.ok(row.length <= cols);
      assert.ok(hits.some(hit => hit.id === active.id));
      assert.equal(row[plus - 1], '+');
      assert.deepEqual(bar.action(plus, false), { name: 'tab_new' });
      assert.equal(bar.action(plus, true), null);
      const overflow = tabs.size > Math.max(1, Math.floor((cols - 2) / 9));
      assert.equal(hits.length < tabs.size, overflow);
      for (const [glyph, id] of [['‹', hits[0].id - 1], ['›', hits.at(-1).id + 1]]) {
        const col = row.indexOf(glyph) + 1;
        assert.equal(col > 0, tabs.has(id));
        if (col) {
          assert.deepEqual(bar.action(col, false), { name: 'tab_select', id });
          assert.equal(bar.action(col, true), null);
        }
      }
      if (overflow && hits[0].id === 0) assert.equal(bar.action(1, false), null);
      if (overflow && hits.at(-1).id === 11) assert.equal(bar.action(plus - 1, false), null);
    }
  }
});

test('favicon loading preserves tab widths and click targets', () => {
  const tabs = new Map([[1, { id: 1, title: '日本語' }], [2, { id: 2, title: 'A long title for the other tab' }]]);
  const layout = () => layoutTabs(tabs, tabs.get(1), 80);
  const before = layout();
  const icons = bar => [...bar.images.values()].filter(image => image.cells === 2);
  const { width, height, data: fallback } = icons(before)[0].art;
  assert.equal(icons(before)[1].art.data, fallback);
  const rgba = Buffer.from(fallback, 'base64');
  assert.equal(rgba.length, width * height * 4);
  assert.equal(rgba[3], 0);
  assert.ok(rgba[(height / 2 * width + width / 2) * 4 + 3] > 0);
  for (let i = 0; i < rgba.length; i += 4) {
    assert.equal(rgba[i], rgba[i + 1]);
    assert.equal(rgba[i], rgba[i + 2]);
  }
  tabs.get(2).icon = Buffer.alloc(16 * 16 * 4, 255).toString('base64');
  const after = layout();
  assert.deepEqual(after.hits, before.hits);
  assert.equal(after.plus, before.plus);
  assert.deepEqual(icons(after).map(image => image.art.data), [fallback, tabs.get(2).icon]);
  assert.equal(icons(layoutTabs(tabs, tabs.get(1), 8)).length, 0);
});

// Replay the Kitty image lifecycle, including the final chunk of each PNG.
// A deletion that leaves no image, or a white intermediate frame, is visible
// even when both screenshots taken before and after a switch look correct.
function playback(output) {
  const images = new Set(), events = [];
  let image, data;
  for (const match of output.matchAll(/\x1b\[2J|\x1b_G([^;]*);([^\x1b]*)\x1b\\/g)) {
    const fields = Object.fromEntries((match[1] || '').split(',').map(f => f.split('=')));
    if (!match[1] || fields.d === 'A') {
      images.clear();
      events.push('clear');
    } else if (fields.a === 'd') {
      if (images.delete(fields.i) && images.size === 0) events.push('clear');
    } else {
      if (fields.a === 'T') { image = fields.f === '100' ? fields.i : null; data = ''; }
      if (!image) continue;
      data += match[2];
      if (fields.m === '1') continue;
      images.add(image);
      events.push(decodePng(Buffer.from(data, 'base64')).at(.5, .5).join(','));
      image = null;
    }
  }
  return events;
}

const shell = process.env.CASTY_TEST_HEADLESS_SHELL;
test('switching Chrome tabs retains the previous frame through every replacement', { skip: !shell, timeout: 45000 }, async t => {
  const colors = { one: '32,71,84', two: '82,64,97' };
  const visits = [];
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/icon.svg') {
      res.writeHead(200, { 'content-type': 'image/svg+xml' });
      return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#008c52"/></svg>');
    }
    if (path === '/favicon.ico') return res.writeHead(404).end();
    if (path === '/answer' || path === '/loaded') {
      visits.push(req.url);
      return res.writeHead(204).end();
    }
    const page = path === '/two' ? 'two' : 'one';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<title>${page === 'one' ? 'one' : '二枚目'}</title>${page === 'one' ? '<link rel="icon" href="/icon.svg">' : ''}
      <style>html{background:rgb(${colors[page]})}body{margin:0}a,button{display:block;height:64px;width:100%}</style>
      <a href="/two">link</a><form action="/two" target="_blank"><button>new tab</button></form>
      <script>fetch('/loaded?${page}'); onkeydown = e => {
        if (e.key === 'd') fetch('/answer?' + confirm('Keep going?'));
        if (e.key === 'x') window.close();
      }</script>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const home = mkdtempSync(join(tmpdir(), 'casty-tab-'));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  mkdirSync(join(home, '.casty'));
  writeFileSync(join(home, '.casty/config.json'), JSON.stringify({ homeUrl: base + '/two' }));
  const cli = spawn(process.execPath, ['--input-type=module', '-e',
    "process.stdin.setRawMode = () => {}; process.argv.splice(1, 0, 'bin/casty.js'); await import('./bin/casty.js')",
    '--', '--headless-shell', shell, base + '/one'], {
    env: { ...process.env, HOME: home, TMUX: '', TERM_PROGRAM: 'bcon', CASTY_TRANSPORT: 'inline' }, stdio: 'pipe',
  });
  const exited = once(cli, 'exit');
  t.after(async () => { if (cli.exitCode === null) cli.kill(); await exited; });
  let output = '';
  cli.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
  cli.stderr.resume();
  let decodedBytes = -1, frames = [];
  function events() {
    if (output.length !== decodedBytes) {
      decodedBytes = output.length;
      frames = playback(output);
    }
    return frames;
  }
  await waitFor(() => events().at(-1) === colors.one, 10000, 'initial page frame');
  const start = events().length;
  for (const [key, color] of [
    ['\x14', colors.two], ['\x1b[1;3A', colors.one], ['\x1b[1;3B', colors.two],
    ['\x1b[5;5~', colors.one], ['\x1b[6;5~', colors.two], ['\x17', colors.one],
  ]) {
    const before = events().length;
    cli.stdin.write(key);
    await waitFor(() => events().length > before && events().at(-1) === color, 5000, 'frame ' + color);
  }
  const transitions = events().slice(start);
  assert.ok(transitions.every(color => Object.values(colors).includes(color)), transitions.join(' → '));
  // A real submitted form creates the target, and window.close destroys it.
  const mouse = (button, col, row) => {
    const prefix = `\x1b[<${button};${col};${row}`;
    cli.stdin.write(prefix + 'M' + prefix + 'm');
  };
  mouse(0, 6, 8);
  await waitFor(() => events().at(-1) === colors.two, 4000, 'new form tab');
  const one = { id: 1, title: 'one' }, two = { id: 2, title: 'two' };
  const tabs = new Map([[1, one], [2, two]]);
  const layout = layoutTabs(tabs, two, 80);
  const tabIcons = () => new Map(Array.from(output.matchAll(/f=32,[^;]*?i=(\d+),c=2,r=1;([A-Za-z0-9+/=]+)/g),
    match => [Number(match[1]), match[2]]));
  const [site, missing] = [...layout.images].filter(([, image]) => image.cells === 2);
  await waitFor(() => Buffer.from(tabIcons().get(site[0]) || '', 'base64')
    .subarray(0, 4).equals(Buffer.from([0, 140, 82, 255])), 4000, 'site favicon');
  assert.equal(tabIcons().get(missing[0]), missing[1].art.data);
  cli.stdin.write('d');
  await waitFor(() => output.includes('Keep going?'), 4000, 'tab confirmation');
  cli.stdin.write('\x1b[1;3A');
  await waitFor(() => events().at(-1) === colors.one, 4000, 'switch away from dialog');
  cli.stdin.write('\x1b[1;3B');
  // An open modal can hold screenshot requests until the user answers.
  cli.stdin.write('\r');
  await waitFor(() => visits.includes('/answer?true'), 4000, 'answer on the correct tab');
  cli.stdin.write('x');
  await waitFor(() => events().at(-1) === colors.one, 4000, 'self-closed tab');

  const mark = visits.length;
  mouse(16, 6, 3);
  await waitFor(() => visits.slice(mark).includes('/loaded?two'), 4000, 'background link');
  assert.equal(events().at(-1), colors.one);
  const second = layout.hits[1];
  const beforeSelect = output.length;
  mouse(0, second.start + 1, 24);
  await waitFor(() => events().at(-1) === colors.two, 4000, 'select via bottom row');
  await waitFor(() => output.slice(beforeSelect).includes('二枚目'), 4000, 'selected tab title');
  mouse(0, second.close, 24);
  await waitFor(() => events().at(-1) === colors.one, 4000, 'close via ×');

  const [port, path] = readFileSync(join(home, '.casty/profile/DevToolsActivePort'), 'utf8').trim().split('\n');
  const browser = new CDPClient();
  await browser.connect(`ws://127.0.0.1:${port}${path}`);
  try {
    const { targetId } = await browser.send('Target.createTarget', { url: base + '/two' });
    await waitFor(() => events().at(-1) === colors.two, 4000, 'Chrome target without an opener');
    await browser.send('Target.closeTarget', { targetId });
    await waitFor(() => events().at(-1) === colors.one, 4000, 'external close');
  } finally { browser.close(); }

  cli.stdin.write('\x11');
  const [code] = await exited;
  assert.equal(code, 0);
});

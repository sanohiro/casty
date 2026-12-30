import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { CDPClient } from '../lib/cdp.js';
import { layoutTabs, nextTabMetadata, TabBar, watchTabMetadata, windowTitle } from '../lib/tabbar.js';
import { decodePng, waitFor } from '../scripts/e2e/harness.mjs';

test('window titles fit the terminal byte limit and stay on one line', () => {
  assert.equal(windowTitle(''), 'casty');
  assert.equal(windowTitle('日本語\n更新'), '日本語 更新 | casty');
  const title = windowTitle('界'.repeat(88));
  assert.ok(Buffer.byteLength(title) <= 255);
  assert.match(title, /^界+ \| casty$/u);
});

test('window titles keep the last complete grapheme inside the UTF-8 budget', () => {
  const suffix = ' | casty';
  const room = 255 - Buffer.byteLength(suffix);
  assert.equal(windowTitle('a'.repeat(256)), 'a'.repeat(room) + suffix);
  for (const cluster of ['界', '🚀', 'e\u0301', '🇯🇵', '👩‍💻', '\ud800']) {
    const prefix = 'a'.repeat(room - Buffer.byteLength(cluster));
    assert.equal(windowTitle(prefix + cluster + 'z'), prefix + cluster + suffix);
    assert.equal(windowTitle(prefix + 'b' + cluster), prefix + 'b' + suffix);
  }
  assert.equal(windowTitle('\u0600'.repeat(123) + 'ab'), '\u0600'.repeat(123) + 'a' + suffix);
  assert.equal(windowTitle('a' + '\u0301'.repeat(130)), 'casty');
});

test('title updates omit repeated icon URLs but report icon removal', () => {
  const icon = 'data:image/png;base64,'.padEnd(65536, 'A');
  const document = { title: 'First', querySelector: () => ({ href: icon }) };
  const read = previous => ({ ...runInNewContext(`(${nextTabMetadata})(previous)`, { document, previous }) });
  const first = read();
  assert.deepEqual(first, { title: 'First', icon });
  document.title = '';
  assert.deepEqual(read(first), { title: '' });
  document.querySelector = () => null;
  assert.deepEqual(read({ title: '', icon }), { title: '', icon: '' });
});

test('a fitted tab title follows width, selection, dialog state and URL fallback', () => {
  const a = { id: 1, url: 'https://a.test/x', input: {} };
  const b = { id: 2, title: 'Other' };
  const tabs = [a, b];
  const row = (active = b, cols = 80) => layoutTabs(tabs, active, cols).line;
  assert.match(row(), /a\.test/);
  assert.doesNotMatch(row(), /https:/);
  a.title = a.url;
  a.url = 'https://b.test/';
  assert.match(row(), /https:\/\/a\.test\/x/);
  a.title = '確認👩‍💻';
  assert.match(row(), /確認👩‍💻/);
  a.input.hasDialog = true;
  assert.match(row(), /! 確認👩‍💻/);
  assert.doesNotMatch(row(a), /! 確認/);
  assert.match(row(b, 26), /! 確…/);
  a.input.hasDialog = false;
  assert.match(row(b, 26), /確認…/);
  assert.match(row(), /確認👩‍💻/);
});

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
      // Track base placements. The center of a focus-ring patch is not
      // the center of the page, and a patch cannot keep the base alive.
      if (fields.a === 'T') {
        image = fields.f === '100' && (fields.z === '-1073741826' || fields.z === undefined) ? fields.i : null;
        data = '';
      }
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
test('Chrome tabs preserve frames, input ownership and first-document behavior', { skip: !shell, timeout: 45000 }, async t => {
  const colors = { one: '32,71,84', two: '82,64,97' };
  const visits = [];
  let missingIcons = 0;
  let slowResponse, promptTrigger;
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/destination') visits.push(path);
    if (path === '/slow') { slowResponse = res; return; }
    if (path === '/trigger-prompt') { promptTrigger = res; return; }
    if (path === '/popup') {
      res.setHeader('content-type', 'text/html');
      visits.push(req.headers['accept-language']);
      return res.end(`<script>
        onkeydown = e => { if (e.key === 'x') window.close(); };
        fetch('/answer?popup=' + confirm('Keep the draft?') + '&lang=' + navigator.language);
      </script>`);
    }
    if (path === '/icon.svg') {
      res.writeHead(200, { 'content-type': 'image/svg+xml' });
      return setTimeout(() => res.end('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#008c52"/></svg>'), 2000);
    }
    if (path === '/favicon.ico') return res.writeHead(404).end();
    if (path === '/missing-two.ico') {
      missingIcons++;
      return res.writeHead(404, { 'cache-control': 'no-store' }).end();
    }
    if (path === '/answer' || path === '/loaded') {
      visits.push(req.url);
      return res.writeHead(204).end();
    }
    const page = path === '/two' ? 'two' : 'one';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<title>${page === 'one' ? 'one' : '二枚目'}</title><link rel="icon" href="${page === 'one' ? '/icon.svg' : '/missing-two.ico'}">
      <style>html{background:rgb(${colors[page]})}body{margin:0}a,button{display:block;height:64px;width:100%}</style>
      <a href="/two">link</a><form action="/two" target="_blank"><button>new tab</button></form>
      <script>
      if (location.pathname === '/one') {
        const field = document.createElement('input');
        document.body.append(field);
        field.focus();
        field.oninput = () => fetch('/answer?paste=' + encodeURIComponent(field.value));
        field.onkeydown = e => { if (e.key === 't') field.remove(); };
      }
      let cancelLink = false;
      onclick = onauxclick = e => {
        if (cancelLink) { e.preventDefault(); fetch('/answer?' + e.type); }
      };
      onmouseup = () => fetch('/answer?up=${page}');
      fetch('/loaded?${page}'); onkeydown = e => {
        if (e.key === 'g') fetch('/trigger-prompt').then(() =>
          fetch('/answer?delayed=' + encodeURIComponent(prompt('Delayed prompt?', 'Guest'))));
        if (e.key === 'i') document.querySelector('link').href = '/favicon.ico';
        if (e.key === 'r') location.reload();
        if (e.key === 'c') { cancelLink = !cancelLink; fetch('/answer?cancel=' + cancelLink); }
        if (e.key === 'v') fetch('/answer?key=${page}');
        if (e.key === 'p') fetch('/answer?prompt=' + encodeURIComponent(prompt('Your name?', 'Guest')));
        if (e.key === 'u') { onbeforeunload = event => event.preventDefault(); fetch('/answer?armed=${page}'); }
        if (e.key === 'b') { onbeforeunload = event => event.preventDefault(); location.href = '/leaving'; }
        if (e.key === 'o') window.open('/popup');
        if (e.key === 'm') onmousedown = () => {
          cancelLink = true;
          onmousedown = null;
          fetch('/answer?press=' + confirm('Release on another tab?'));
        };
        if (e.key === 't') document.title = '更新' + String.fromCharCode(7) + '済';
        if (e.key === 'd') fetch('/answer?' + confirm('Keep going?'));
        if (e.key === 'x') window.close();
      };
      if (location.pathname === '/leaving') fetch('/loaded?leaving');
      </script>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const home = mkdtempSync(join(tmpdir(), 'casty-tab-'));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  mkdirSync(join(home, '.casty'));
  writeFileSync(join(home, '.casty/config.json'), JSON.stringify({ homeUrl: base + '/slow', language: 'fr-FR' }));
  const cli = spawn(process.execPath, ['--input-type=module', '-e',
    "process.stdin.setRawMode = () => {}; process.argv.splice(1, 0, 'bin/casty.js'); await import('./bin/casty.js')",
    '--', '--no-mac-option', '--headless-shell', shell, base + '/one'], {
    env: { ...process.env, HOME: home, TMUX: '', TERM_PROGRAM: 'bcon', CASTY_TRANSPORT: 'inline', CASTY_IMAGE_LAYER: 'auto' },
    stdio: 'pipe',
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
  const titles = () => Array.from(output.matchAll(/\x1b\]2;([^\x1b\x07]*)\x1b\\/g), match => match[1]);
  await waitFor(() => titles().at(-1) === 'one | casty', 4000, 'single-tab window title');
  for (const wrapped of [true, false]) {
    const offset = output.length;
    cli.stdin.write('\x1bl');
    await waitFor(() => output.slice(offset).includes(' > '), 1500, 'address editing');
    const text = base + '/destination' + (wrapped ? '\r' : '\n') + 'second line';
    cli.stdin.write(wrapped ? '\x1b[200~' + text + '\x1b[201~' : text);
    await waitFor(() => output.slice(offset).includes('/destination second line'), 1500, 'one unsubmitted edit');
    cli.stdin.write('\x1b');
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.ok(!visits.some(v => v.startsWith('/answer?paste=')));
    assert.ok(!visits.includes('/destination'));
    assert.equal(titles().at(-1), 'one | casty');
  }
  const clipboardOffset = output.length;
  cli.stdin.write('\x1bl\x16');
  await waitFor(() => output.slice(clipboardOffset).includes('\x1b]52;c;?\x07'), 1500, 'clipboard query in address bar');
  cli.stdin.write('\x1b');
  await new Promise(resolve => setTimeout(resolve, 100));
  cli.stdin.write(']52;c;dGVzdA==\x07z');
  await waitFor(() => visits.includes('/answer?paste=z'), 3000, 'only the typed key reached the page');
  cli.stdin.write('g');
  await waitFor(() => promptTrigger, 3000, 'page waiting to open its prompt');
  const pasteOffset = output.length;
  cli.stdin.write('\x1bl');
  await waitFor(() => output.slice(pasteOffset).includes(' > '), 1500, 'address editing before prompt');
  cli.stdin.write('ready-to-paste\x1b[200~draft');
  await waitFor(() => output.slice(pasteOffset).includes('ready-to-paste'), 1500, 'first paste fragment delivered');
  promptTrigger.writeHead(204).end();
  await waitFor(() => output.slice(pasteOffset).includes('Delayed prompt?'), 3000, 'prompt during paste');
  cli.stdin.write(' address\x1b[201~\r');
  await waitFor(() => visits.includes('/answer?delayed=Guest'), 3000, 'prompt kept its own value');
  cli.stdin.write('t');
  await waitFor(() => titles().at(-1) === '更新 済 | casty', 4000, 'updated and sanitized window title');
  const start = events().length;
  const editAt = output.length;
  cli.stdin.write('\x14\x1bl\x1b[200~new tab draft\x1b[201~');
  await waitFor(() => output.slice(editAt).includes('new tab draft'), 4000, 'immediate paste into the new tab address bar');
  cli.stdin.write('\x03');
  await waitFor(() => slowResponse, 4000, 'pending response headers');
  await waitFor(() => events().slice(start).includes('clear'), 3000, 'stale page image hidden during the slow navigation');
  const fastSwitchStart = events().length;
  cli.stdin.write('\x1b[1;3Av');
  await waitFor(() => visits.includes('/answer?key=one'), 3000, 'input while another tab is loading');
  slowResponse.writeHead(302, { location: '/two' }).end();
  await waitFor(() => visits.includes('/loaded?two'), 4000, 'background navigation committed');
  for (const [key, color] of [
    ['\x1b[1;3B', colors.two], ['\x1b[1;3A', colors.one], ['\x1b[1;3B', colors.two],
    ['\x1b[5;5~', colors.one], ['\x1b[6;5~', colors.two], ['\x17', colors.one],
  ]) {
    const before = events().length;
    cli.stdin.write(key);
    await waitFor(() => events().length > before && events().at(-1) === color, 5000, 'frame ' + color);
  }
  const transitions = events().slice(fastSwitchStart);
  assert.equal(missingIcons, 1, 'switching tabs never repeats the failed lookup');
  assert.ok(transitions.every(color => Object.values(colors).includes(color)), transitions.join(' → '));
  slowResponse = null;
  cli.stdin.write('\x14\x1bfa');
  await waitFor(() => slowResponse, 4000, 'new tab waiting for its hint document');
  slowResponse.writeHead(200, { 'content-type': 'text/html' }).end(`<button onclick="fetch('/answer?early-hint')">Choose</button>`);
  await waitFor(() => visits.includes('/answer?early-hint'), 4000, 'early hint selection on the new document');
  cli.stdin.write('\x17');
  await waitFor(() => events().at(-1) === colors.one, 4000, 'back to the original tab');
  slowResponse = null;
  cli.stdin.write('\x14xyz');
  await waitFor(() => slowResponse, 4000, 'home page waiting for response headers');
  cli.stdin.write('\x1b[6;20;10t\x1b[4;480;800t\x1b[?62;22c123');
  slowResponse.writeHead(200, { 'content-type': 'text/html' }).end(
    `<input id="edit"><script>edit.focus(); edit.oninput = () => fetch('/answer?early=' + edit.value)</script>`);
  await waitFor(() => visits.includes('/answer?early=xyz123'), 4000, 'terminal size replies preserve typeahead for the home page');
  const handoffAt = output.length;
  cli.stdin.write('\x17\x1bl\x1b[200~opener draft\x1b[201~');
  await waitFor(() => output.slice(handoffAt).includes('opener draft'), 4000, 'typeahead after closing goes to the surviving tab');
  cli.stdin.write('\x1b');
  await waitFor(() => events().at(-1) === colors.one, 4000, 'close the home page');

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
  const favicon = tabIcons().get(site[0]);
  const night = layoutTabs(tabs, two, 80, 'dark');
  cli.stdin.write('\x1b[?997;1n');
  await waitFor(() => tabIcons().get(missing[0]) === night.images.get(missing[0]).art.data, 2000, 'dark tab strip');
  assert.equal(tabIcons().get(site[0]), favicon);
  cli.stdin.write('\x1b[?997;2n');
  await waitFor(() => tabIcons().get(missing[0]) === missing[1].art.data, 2000, 'light tab strip');
  assert.equal(missingIcons, 2, 'a reopened page tries its icon again');
  cli.stdin.write('r');
  await waitFor(() => missingIcons === 3, 4000, 'reload retries the missing icon');
  cli.stdin.write('\x1b[1;3A');
  await waitFor(() => events().at(-1) === colors.one, 4000, 'select tab with a site icon');
  // The source tab is not adjacent to the popup in the tab strip.
  cli.stdin.write('o');
  await waitFor(() => output.includes('Keep the draft?'), 4000, 'popup from the first of two tabs');
  cli.stdin.write('\r');
  await waitFor(() => visits.includes('/answer?popup=true&lang=fr-FR'), 4000, 'popup responded');
  cli.stdin.write('x');
  await waitFor(() => events().at(-1) === colors.one && titles().at(-1) === '更新 済 | casty', 4000, 'self-closing popup returns to its opener');
  cli.stdin.write('i');
  await waitFor(() => tabIcons().get(site[0]) === missing[1].art.data, 4000, 'changed icon falls back to globe');
  const beforeLostRelease = visits.filter(v => v === '/answer?up=one').length;
  cli.stdin.write('\x1b[<0;40;10M\x1b[1;3B');
  await waitFor(() => events().at(-1) === colors.two, 4000, 'select reloaded tab');
  cli.stdin.write('\x1b[<35;6;3M'); // Button released outside the terminal.
  await waitFor(() => visits.filter(v => v === '/answer?up=one').length > beforeLostRelease, 3000, 'Chrome received the lost release');
  mouse(0, layout.hits[0].start + 1, 24);
  await waitFor(() => events().at(-1) === colors.one, 4000, 'first tab click after a lost release');
  cli.stdin.write('\x1b[1;3B');
  await waitFor(() => events().at(-1) === colors.two, 4000, 'return to second tab');
  cli.stdin.write('d');
  await waitFor(() => output.includes('Keep going?'), 4000, 'tab confirmation');
  cli.stdin.write('\x1b[1;3A');
  await waitFor(() => events().at(-1) === colors.one, 4000, 'switch away from dialog');
  assert.ok(output.includes('! 二枚目'), 'the waiting dialog is marked on the background tab');
  cli.stdin.write('\x1b[1;3B');
  // An open modal can hold screenshot requests until the user answers.
  cli.stdin.write('\r');
  await waitFor(() => visits.includes('/answer?true'), 4000, 'answer on the correct tab');
  cli.stdin.write('x');
  await waitFor(() => events().at(-1) === colors.one, 4000, 'self-closed tab');

  const popupAt = output.length;
  cli.stdin.write('o');
  await waitFor(() => output.slice(popupAt).includes('Keep the draft?'), 4000, 'dialog in the first popup script');
  cli.stdin.write('\r');
  await waitFor(() => visits.filter(v => v === '/answer?popup=true&lang=fr-FR').length === 2, 4000, 'popup setup before its first script');
  assert.ok(visits.includes('fr-FR,en-US;q=0.9,en;q=0.8'));
  cli.stdin.write('\x17');
  await waitFor(() => events().at(-1) === colors.one, 4000, 'close popup');
  cli.stdin.write('c');
  const canceled = visits.length;
  for (const [button, event] of [[16, 'click'], [1, 'auxclick']]) {
    mouse(button, 6, 3);
    await waitFor(() => visits.includes('/answer?' + event), 4000, 'page canceled ' + event);
  }
  cli.stdin.write('c');
  await waitFor(() => visits.includes('/answer?cancel=false'), 4000, 'restore native links');
  cli.stdin.write('v');
  await waitFor(() => visits.slice(canceled).includes('/answer?key=one'), 4000, 'original tab retains focus');
  assert.ok(!visits.slice(canceled).includes('/loaded?two'));

  mouse(20, 6, 3);
  await waitFor(() => events().at(-1) === colors.two, 4000, 'Ctrl+Shift-click selects the new tab');
  cli.stdin.write('\x17');
  await waitFor(() => events().at(-1) === colors.one, 4000, 'return to the source link');
  const mark = visits.length;
  mouse(16, 6, 3);
  await waitFor(() => visits.slice(mark).includes('/loaded?two'), 4000, 'background link');
  assert.equal(events().at(-1), colors.one);
  assert.equal(titles().at(-1), '更新 済 | casty');
  cli.stdin.write('m\x1b[<0;6;3M');
  await waitFor(() => output.includes('Release on another tab?'), 4000, 'dialog on mousedown');
  const switchAt = output.length;
  cli.stdin.write('\x1b[1;3B');
  await waitFor(() => output.slice(switchAt).includes(base + '/two'), 4000, 'switch with button held');
  const held = visits.length;
  cli.stdin.write('\x1b[<0;6;3mv');
  const returnToDialog = output.length;
  cli.stdin.write('\x1b[1;3A');
  const hints = await waitFor(() => output.slice(returnToDialog).match(/(\[Enter\] \[Esc\])  Release on another tab\?/),
    4000, 'return to dialog');
  mouse(0, 3 + hints[1].indexOf('Esc') + 1, 1);
  await waitFor(() => visits.slice(held).includes('/answer?up=one'), 4000, 'release reaches the original page');
  assert.ok(visits.includes('/answer?press=false'));
  assert.ok(!visits.slice(held).includes('/answer?up=two'));

  const second = layout.hits[1];
  const beforeSelect = output.length;
  mouse(0, second.start + 1, 24);
  await waitFor(() => events().at(-1) === colors.two, 4000, 'select via bottom row');
  await waitFor(() => output.slice(beforeSelect).includes('二枚目'), 4000, 'selected tab title');
  assert.equal(titles().at(-1), '二枚目 | casty');
  cli.stdin.write('v');
  await waitFor(() => visits.slice(held).includes('/answer?key=two'), 4000, 'input resumes on the second tab');
  cli.stdin.write('u');
  await waitFor(() => visits.includes('/answer?armed=two'), 4000, 'tab has unsaved changes');
  cli.stdin.write('\x1b[1;3A');
  await waitFor(() => events().at(-1) === colors.one, 4000, 'select clean tab');
  const closeAt = output.length;
  mouse(1, second.start + 1, 24);
  await waitFor(() => output.slice(closeAt).includes('Leave this page?'), 4000, 'background close focuses the unsaved-changes dialog');
  cli.stdin.write('\x1b');
  await waitFor(() => output.slice(closeAt).lastIndexOf(base + '/two') > output.slice(closeAt).lastIndexOf('Leave this page?'), 4000, 'cancel close');
  const stayed = visits.length;
  cli.stdin.write('v');
  await waitFor(() => visits.slice(stayed).includes('/answer?key=two'), 4000, 'Escape keeps the edited tab');
  const retryAt = output.length;
  mouse(0, second.close, 24);
  await waitFor(() => output.slice(retryAt).includes('Leave this page?'), 4000, 'close via × asks Chrome');
  cli.stdin.write('\r');
  await waitFor(() => events().at(-1) === colors.one, 4000, 'confirmed tab closes');

  const [port, path] = readFileSync(join(home, '.casty/profile/DevToolsActivePort'), 'utf8').trim().split('\n');
  const browser = new CDPClient();
  await browser.connect(`ws://127.0.0.1:${port}${path}`);
  try {
    const { targetId } = await browser.send('Target.createTarget', { url: base + '/two' });
    await waitFor(() => events().at(-1) === colors.two, 4000, 'Chrome target without an opener');
    await browser.send('Target.closeTarget', { targetId });
    await waitFor(() => events().at(-1) === colors.one, 4000, 'external close');
  } finally { browser.close(); }

  cli.stdin.write('p');
  await waitFor(() => output.includes('Your name?'), 4000, 'editable prompt');
  cli.stdin.write('日本語\r');
  await waitFor(() => visits.includes('/answer?prompt=' + encodeURIComponent('日本語')), 4000, 'prompt response');
  let dialogOffset = output.length;
  cli.stdin.write('p');
  await waitFor(() => output.slice(dialogOffset).includes('Guest'), 4000, 'default prompt value');
  cli.stdin.write('\x1b');
  await waitFor(() => visits.includes('/answer?prompt=null'), 4000, 'prompt cancellation');
  for (const key of ['\x1b', '\r']) {
    dialogOffset = output.length;
    cli.stdin.write('b');
    await waitFor(() => output.slice(dialogOffset).includes('Leave this page?'), 4000, 'unsaved changes');
    dialogOffset = output.length;
    cli.stdin.write(key);
    if (key === '\x1b') {
      await waitFor(() => output.slice(dialogOffset).includes(base + '/one'), 4000, 'navigation canceled');
      const count = visits.length;
      cli.stdin.write('v');
      await waitFor(() => visits.slice(count).includes('/answer?key=one'), 4000, 'stay on the page');
    } else await waitFor(() => output.slice(dialogOffset).includes('/leaving'), 4000, 'leave the page');
  }

  // The URL can update before the new document installs its key handler.
  await waitFor(() => visits.includes('/loaded?leaving'), 4000, 'leaving page ready for input');
  cli.stdin.write('u');
  await waitFor(() => visits.includes('/answer?armed=one'), 3000, 'last tab has unsaved changes');
  const lastCloseAt = output.length;
  cli.stdin.write('\x17');
  await waitFor(() => output.slice(lastCloseAt).includes('Leave this page?'), 4000, 'last tab also waits for confirmation');
  cli.stdin.write('\r');
  const [code] = await exited;
  assert.equal(code, 0);
  assert.equal(output.split('\x1b[22;2t').length, 2);
  assert.equal(output.split('\x1b]2;\x1b\\\x1b[23;2t').length, 2);
});

test('dark tabs recolor the whole strip without moving targets or tinting favicons', () => {
  const tabs = new Map([1, 2, 3].map(id => [id, { id, title: 'Tab ' + id }]));
  tabs.get(2).icon = Buffer.alloc(16 * 16 * 4, 128).toString('base64');
  const layout = scheme => layoutTabs(tabs, tabs.get(1), 80, scheme);
  const light = layout('light'), dark = layout('dark');
  assert.deepEqual(layout(null), light);
  assert.deepEqual(dark.hits, light.hits);
  assert.deepEqual(dark.buttons, light.buttons);
  assert.match(light.line, /48;2;255;255;255m/);
  assert.match(dark.line, /48;2;32;33;36m/);
  assert.match(dark.line, /48;2;53;54;58m/);
  assert.match(dark.line, /38;2;232;234;237m/);
  for (const [id, { art, col, cells }] of dark.images) {
    const before = light.images.get(id);
    assert.equal(col, before.col);
    assert.equal(cells, before.cells);
    if (id === 3002) assert.equal(art.data, tabs.get(2).icon);
    else assert.notEqual(art.data, before.art.data);
  }
  assert.equal(dark.images.get(2997).art, layout('dark').images.get(2997).art);
});

test('a lost watch keeps the full previous icon when falling back after a title change', async () => {
  const replies = [{ title: 'A', icon: 'one' }, { title: 'B' }];
  const calls = [];
  const reader = watchTabMetadata({ async send(method, params) {
    calls.push([method, params]);
    if (calls.length === 1) return { result: { objectId: 'metadata' } };
    if (method === 'Runtime.callFunctionOn') {
      if (!replies.length) throw Error('Object no longer available');
      return { result: { value: replies.shift() } };
    }
    if (method === 'Runtime.evaluate') return { result: { value: { title: 'C' } } };
  } }, () => true);
  for (const title of ['A', 'B', 'C']) assert.deepEqual((await reader.next()).value, { title, icon: 'one' });
  await reader.return();
  assert.ok(calls.at(-2)[1].expression.endsWith('({"title":"B","icon":"one"})'));
  assert.deepEqual(calls.at(-1), ['Runtime.releaseObject', { objectId: 'metadata' }]);
});

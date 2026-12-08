import test from 'node:test';
import { execFileSync } from 'node:child_process';

// Each terminal owns stdin, timers and an OSC clipboard reader for its lifetime.
function terminal(run) {
  const source = `
    import assert from 'node:assert/strict';
    import { EventEmitter } from 'node:events';
    import { setImmediate as turn, setTimeout as wait } from 'node:timers/promises';
    import * as inputApi from './lib/input.js';
    const { startInputHandling, deferResizeDuringPaste } = inputApi;
    process.stdin.setRawMode = () => {};
    let output = '';
    process.stdout.write = chunk => { output += chunk; return true; };
    const input = str => process.stdin.emit('data', str);
    const bindings = { 'alt+l':'url_bar', 'alt+c':'copy', 'alt+f':'hints', 'ctrl+v':'paste', 'ctrl+q':'quit' };
    function tab(options = {}, handle = () => ({})) {
      const client = new EventEmitter(), events = [];
      client.send = async (method, params = {}) => {
        events.push({method, ...params});
        if (method === 'Page.getNavigationHistory') return { entries: [], currentIndex: -1 };
        return handle(method, params);
      };
      const bar = startInputHandling(client, 10, 20, 1, bindings, () => {}, () => {}, () => {}, { macOption:true, ...options });
      bar.setFrame({ id:'main', url:'https://home.test/' });
      const text = () => events.filter(e => e.method === 'Input.insertText' || e.type === 'char').map(e => e.text).join('');
      return { client, events, bar, text };
    }
    await (${run.toString()})();
    process.exit(0);
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', source], {
    timeout: 6000, env: { ...process.env, TERM_PROGRAM: 'kitty', TMUX: '' },
  });
}

test('a committed Escape leaves punctuation and terminal-like typing alone', () => terminal(async () => {
  const { text } = tab();
  for (const ch of ['[', ']', '_', '_Ghello', '[200~']) {
    input('\x1b'); await wait(75);
    const before = text();
    input(ch); await turn();
    assert.equal(text(), before + ch);
  }
}));

test('split arrows and pointer reports stay intact across active tabs', () => terminal(async () => {
  const first = tab(), next = tab();
  next.bar.setActive(false);
  for (const [start, end] of [['\x1b[', 'A'], ['\x1b[<0;1', '0;20M'], ['\x1bO', 'D']]) {
    input(start); first.bar.setActive(false); next.bar.setActive(true);
    input(end); await turn();
    next.bar.setActive(false); first.bar.setActive(true);
  }
  assert.equal(next.text(), '');
  assert.deepEqual(next.events.filter(e => e.type === 'rawKeyDown').map(e => e.key), ['ArrowUp', 'ArrowLeft']);
  assert.ok(next.events.some(e => e.type === 'mousePressed'));
}));

test('address pastes survive a page redirect and wait for queued keyboard or mouse focus', () => terminal(async () => {
  let unblock;
  const { bar, client, text } = tab({}, async (method, p) => {
    if (p.type === 'mouseWheel') await new Promise(resolve => { unblock = resolve; });
    return {};
  });
  for (const focus of ['\x1bl', '\x1b[<0;4;1M']) {
    input('\x1b[<65;5;6M'); await turn();
    input(focus + '\x1b[200~first part');
    unblock(); await turn();
    client.emit('Page.frameNavigated', { frame: { id:'main', url:'https://redirect.test/' } });
    input(' second part\x1b[201~'); await turn();
    assert.equal(bar.text, 'first part second part');
    input('\x16'); await turn();
    client.emit('Page.frameNavigated', { frame: { id:'main', url:'https://again.test/' } });
    input('\x1b]52;c;IQ==\x07'); await turn();
    assert.equal(bar.text, 'first part second part!');
    input('\x03'); await turn();
  }
  assert.equal(text(), '');
}));

test('macOS editor bindings, canceled beforeunload and a pending tab switch keep their owners', () => terminal(async () => {
  let finishSwitch;
  const forwarded = [];
  const { bar, client, events } = tab({ tabs: {
    row: () => 24, hasDialog: () => true, hit: () => ({name:'tab_select',id:'other'}),
    act: () => new Promise(r => { finishSwitch = r; }), forward: key => forwarded.push(key),
  } });
  input('¬'); await turn(); input('¬'); input('ƒ'); await turn();
  assert.equal(bar.text, 'https://home.test/');
  input('\x03'); await turn();
  client.emit('Page.javascriptDialogOpening', { type:'prompt', message:'Name?', defaultPrompt:'Guest' });
  input('ç'); await turn();
  assert.equal(bar.text, 'Guest');
  assert.ok(output.includes('\x1b]52;c;R3Vlc3Q=\x07'));
  input('\x1b[<0;4;24M\x1b[<0;4;24m\r');
  assert.ok(!events.some(e => e.method === 'Page.handleJavaScriptDialog'));
  finishSwitch(); await turn();
  assert.deepEqual(forwarded, ['\r']);
  client.emit('Page.javascriptDialogClosed', { result:true });
  bar.loading = true;
  client.emit('Page.javascriptDialogOpening', { type:'beforeunload', message:'' });
  client.emit('Page.javascriptDialogClosed', { result:false });
  assert.equal(bar.loading, false);
}));

test('navigation, dialog, resize and tab changes invalidate active and pending hints', () => terminal(async () => {
  let complete;
  const { bar, client, text } = tab({}, (method, p) => {
    if (p.expression?.includes('const CLICKABLE')) return new Promise(r => { complete = () => r({result:{value:'[{"id":"0","label":"a"}]'}}); });
    return {};
  });
  const changes = [
    () => client.emit('Page.frameNavigated', { frame:{ id:'main', url:'https://next.test/' } }),
    () => { client.emit('Page.javascriptDialogOpening', { type:'alert', message:'ok' }); client.emit('Page.javascriptDialogClosed'); },
    () => bar.updateCellSize(12, 24, 1),
    () => { bar.setActive(false); bar.setActive(true); },
  ];
  for (const change of changes) {
    for (const pending of [false, true]) {
      input('ƒ'); await turn();
      if (!pending) { complete(); await turn(); }
      change();
      await turn();
      const before = text(); input('g'); await turn();
      assert.equal(text(), before + 'g');
      if (pending) { complete(); await turn(); }
    }
  }
}));

test('missing pointer release, outstanding size query and pre-connect input recover in order', () => terminal(async () => {
  const { bar, events, text } = tab({ ready:false, queryingSize:() => true });
  let quits = 0;
  process.on('SIGINT', () => { quits++; });
  input('queued'); await turn();
  assert.equal(text(), '');
  bar.ready(); await turn();
  assert.equal(text(), 'queued');
  input('\x1b[<0;4;5M'); await turn();
  input('\x1b[<35;4;5M'); await turn();
  const release = events.find(e => e.type === 'mouseReleased');
  assert.ok(release && release.buttons === 0 && release.x < 0);
  input('\x1b[200~start\x1b[6;20;'); let resized = false;
  assert.equal(deferResizeDuringPaste(() => { resized = true; }), true);
  input('10t\x1b[4;480;800t\x1b[?1;2cend\x1b[201~'); await turn();
  assert.equal(resized, true);
  assert.equal(text(), 'queuedstartend');
  bar.setActive(false);
  tab({ ready:false });
  input('\x11');
  assert.equal(quits, 1);
}));

test('an abandoned paste releases its payload and a delayed tail stays out of the page', () => terminal(async () => {
  const { text } = tab();
  let expire;
  const timer = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === 30000) expire = fn;
    return timer(fn, ms, ...args);
  };
  input('\x1b[200~' + 'x'.repeat(1000000));
  expire();
  globalThis.setTimeout = timer;
  input('late tail\x1b[201~typed');
  await turn();
  assert.equal(text(), 'typed');
}));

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

test('a tab switch consumes old partial keys and clicks, and releases the original drag', () => terminal(async () => {
  const tabs = { releaseOwners: new Map(), row: () => 0, hasDialog: () => false };
  const first = tab({ tabs }), next = tab({ tabs });
  assert.equal(process.stdin.listenerCount('data'), 1);
  next.bar.setActive(false);
  for (const [start, end] of [['\x1b[', 'A'], ['\x1b[<0;1', '0;20M'], ['\x1bO', 'D']]) {
    input(start); first.bar.setActive(false); next.bar.setActive(true);
    input(end); await turn();
    next.bar.setActive(false); first.bar.setActive(true);
  }
  assert.equal(next.text(), '');
  assert.ok(!next.events.some(e => e.type === 'rawKeyDown' || e.type === 'mousePressed'));
  input('\x1b[<0;10;20M'); await turn();
  input('\x1b[<0;10;'); first.bar.setActive(false); next.bar.setActive(true);
  input('20m\x1b[A'); await turn();
  assert.ok(first.events.some(e => e.type === 'mouseReleased'));
  assert.ok(next.events.some(e => e.key === 'ArrowUp'));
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

test('keystrokes and both halves of a paste follow an explicit tab switch in order', () => terminal(async () => {
  bindings['ctrl+t'] = 'tab_new';
  let activate, active;
  const controls = {
    row: () => 24, hit: () => ({name:'tab_select', id:'next'}), hasDialog: () => false,
    act: (_action, _id, selected) => new Promise(resolve => {
      activate = () => {
        const next = active === first ? second : first;
        active.bar.setActive(false);
        active = next;
        active.bar.setActive(true);
        selected?.(active.bar);
        resolve();
      };
    }),
    forward: item => active.bar.receive(item),
  };
  const first = tab({tabs:controls}), second = tab({tabs:controls});
  active = first; second.bar.setActive(false);
  for (const [switchKey, split] of [['\x14', false], ['\x1b[<0;3;24M\x1b[<0;3;24m', true]]) {
    input(switchKey + '\x1bl\x1b[200~new address');
    if (!split) input('\x1b[201~');
    await turn(); activate(); await turn();
    if (split) input('\x1b[201~');
    input('!'); await turn();
    assert.equal(active.bar.text, 'new address!');
    assert.equal(active.text(), '');
    input('\x03'); await turn();
  }
}));

test('an ambiguous Escape cannot turn ordinary typing on the next tab into a shortcut', () => terminal(async () => {
  const first = tab(), next = tab();
  next.bar.setActive(false);
  input('\x1b');
  first.bar.setActive(false); next.bar.setActive(true);
  await wait(85); input('l'); await turn();
  assert.equal(next.bar.editing, false);
  assert.equal(next.text(), 'l');
}));

test('a failed new tab discards its typeahead before returning focus', () => terminal(async () => {
  bindings['ctrl+t'] = 'tab_new';
  let fail;
  const {bar,text,events} = tab({tabs: {
    row: () => 0, releaseOwners: new Map(), hasDialog: () => false, forward: event => bar.receive(event),
    act: () => new Promise(resolve => { fail = () => resolve(false); }),
  }});
  input('\x1b[<0;5;8M'); await turn();
  input('\x14private\x1b[<0;5;8m\x1b[200~partial'); await turn();
  fail(); await turn();
  input(' paste\x1b[201~fresh'); await turn();
  assert.equal(text(), 'fresh');
  assert.ok(events.some(e => e.type === 'mouseReleased'));
  assert.ok(output.includes('Tab switch failed'));
}));

test('a pending Escape stays with the input surface that received it', () => terminal(async () => {
  const { bar, client, events } = tab();
  const dialog = type => client.emit('Page.javascriptDialogOpening', { type, message: 'Continue?' });
  const close = () => client.emit('Page.javascriptDialogClosed', {});
  const navigate = () => client.emit('Page.frameNavigated', { frame: { id:'main', url:'https://next.test/' } });
  const answers = () => events.filter(e => e.method === 'Page.handleJavaScriptDialog');

  input('\x1b'); dialog('confirm'); await wait(80);
  assert.equal(answers().length, 0);
  input('\x1b'); await wait(80);
  assert.deepEqual(answers().map(e => e.accept), [false]);
  close();

  input('\x1b'); dialog('prompt'); input('l'); await turn();
  assert.equal(bar.text, 'l');
  close();
  input('\x1bO');
  const permission = bar.requestMedia('https://home.test', ['video']);
  input('Q'); await turn();
  assert.equal(bar.hasDialog, true);
  input('\x1b'); await wait(80);
  assert.equal(await permission, false);
  input('\x1b'); navigate(); await wait(80);
  assert.ok(!events.some(e => e.key === 'Escape'));

  input('\x1bl'); await turn(); input('\x1b'); navigate(); await wait(80);
  assert.equal(bar.editing, false);
  input('\x1b['); bar.setStatus('Loading'); input('A'); await turn();
  assert.ok(events.some(e => e.key === 'ArrowUp'));
}));

test('ordinary typing buffered after a truncated clipboard reply stays out of a new prompt', () => terminal(async () => {
  const { bar, client } = tab();
  input('\x16'); await turn();
  input('\x1b]52;c;YQ'); await wait(1100);
  input('old');
  client.emit('Page.javascriptDialogOpening', { type:'prompt', message:'Name?', defaultPrompt:'Guest' });
  await wait(80);
  assert.equal(bar.text, 'Guest');
  input('new'); await turn();
  assert.equal(bar.text, 'new');
}));

test('an Escape following a queued address-bar action belongs to the editor', () => terminal(async () => {
  let unblock;
  const { bar, events } = tab({}, (_method, p) =>
    p.type === 'mouseWheel' ? new Promise(resolve => { unblock = resolve; }) : {});
  input('\x1b[<65;3;2M'); await turn();
  input('\x1bl\x1b'); unblock({}); await turn();
  assert.equal(bar.editing, true);
  await wait(80);
  assert.equal(bar.editing, false);
  assert.ok(!events.some(e => e.key === 'Escape'));
}));

test('a timed-out Alt+[ does not consume the next key', () => terminal(async () => {
  const { events, text } = tab();
  for (const next of ['a', 'A']) {
    input('\x1b['); await wait(85);
    input(next); await turn();
  }
  assert.equal(text(), 'aA');
  assert.deepEqual(events.filter(e => e.type === 'rawKeyDown' && e.modifiers === 1).map(e => e.key), ['[', '[']);
}));

test('pointer motion cannot extend a stalled paste or keep quit from working', () => terminal(async () => {
  let now = Date.now(), quits = 0;
  Date.now = () => now;
  process.on('SIGINT', () => quits++);
  const {text} = tab();
  input('\x1b[200~draft');
  for (let i = 0; i < 5; i++) {
    now += 300;
    input('\x1b'); input('[<35;'); input('7;9M');
  }
  input('\x1b[<35;7;9M\x11\x1b[<35;7;9M');
  assert.equal(quits, 1);
  assert.equal(text(), '');
}));

test('discarding a paste immediately resumes resize and drains the remaining bytes', () => terminal(async () => {
  const {client,text} = tab();
  let resized = 0;
  input('\x1b[200~old');
  assert.equal(deferResizeDuringPaste(() => resized++), true);
  client.emit('Page.frameNavigated', {frame:{id:'main',url:'https://next.test/'}});
  await turn(); assert.equal(resized, 1);
  input('old tail\x1b[201~new'); await turn();
  assert.equal(text(), 'new');
  assert.equal(resized, 1);
}));

test('queued editor cancellation and menu dismissal route a paste to the page', () => terminal(async () => {
  let unblock;
  const {bar,text} = tab({}, async (_method, p) => {
    if (p.type === 'mouseWheel') await new Promise(resolve => { unblock = resolve; });
    return {};
  });
  for (const keys of ['\x1bl\x03', '\x1b[<2;2;1M\x1b[<0;75;1M']) {
    input('\x1b[<65;5;6M'); await turn();
    input(keys + '\x1b[200~ok\x1b[201~');
    unblock(); await turn();
    assert.equal(bar.editing, false);
  }
  assert.equal(text(), 'okok');
}));

test('coalesced address typing submits on CR or LF and preserves following keys', () => terminal(async () => {
  const {bar,events,text} = tab();
  for (const [host, ending] of [['first.test', '\rj'], ['second.test', '\n']]) {
    input('\x1bl'); await turn();
    input(host + ending); await turn();
    assert.equal(bar.editing, false);
    assert.ok(events.some(e => e.method === 'Page.navigate' && e.url.startsWith('https://' + host)));
  }
  assert.equal(text(), 'j');
}));

test('plain terminal paste with a trailing CRLF leaves the address ready to submit', () => terminal(async () => {
  const {bar,events} = tab();
  input('\x1bl'); input('https://paste.test/\r\n'); await turn();
  assert.equal(bar.editing, true);
  assert.equal(bar.text, 'https://paste.test/');
  assert.ok(!events.some(e => e.method === 'Page.navigate'));
  input('\r'); await turn();
  assert.ok(events.some(e => e.method === 'Page.navigate' && e.url === 'https://paste.test/'));
}));

test('a hidden editor cannot change the active cursor and a canceled press still releases through a menu', () => terminal(async () => {
  const {bar,client,events} = tab();
  input('\x1bl'); await turn();
  bar.setHidden(true); output = '';
  bar.cancelEditing(); await turn();
  assert.ok(!output.includes('\x1b[?25l'));
  bar.setHidden(false);
  input('\x1b[<0;2;3M'); await turn();
  client.emit('Page.javascriptDialogOpening', { type:'alert', message:'pressed' });
  bar.cancelPress(1);
  bar.setMenu(0);
  client.emit('Page.javascriptDialogClosed', {});
  await turn();
  assert.equal(events.filter(e => e.type === 'mouseReleased').length, 1);
}));

test('a delayed clipboard header from the old tab cannot become text after a switch', () => terminal(async () => {
  const first = tab(), next = tab();
  next.bar.setActive(false);
  input('\x16'); await turn(); input('\x1b');
  first.bar.setActive(false); next.bar.setActive(true);
  await wait(85); input(']52;c;b2xk\x07typed'); await turn();
  assert.equal(next.text(), 'typed');
}));

test('committed Alt keys leave following text intact and an Escape prefix has one deadline across tabs', () => terminal(async () => {
  const first = tab(), next = tab();
  next.bar.setActive(false);
  input('\x1b_'); await wait(80); input('Google'); await turn();
  input('\x1b]'); await wait(80); input('52;news'); await turn();
  assert.equal(first.text(), 'Google52;news');
  input('\x1b');
  first.bar.setActive(false); next.bar.setActive(true);
  input('['); await wait(80); input('A'); await turn();
  assert.equal(next.text(), '[A');
}));

test('a stalled paste can be abandoned during wheel, click and repeated Escape input', () => terminal(async () => {
  const {text} = tab();
  let now = Date.now(), quits = 0;
  Date.now = () => now;
  process.on('SIGINT', () => quits++);
  input('\x1bl'); await turn();
  input('\x1b[200~old');
  for (let i = 0; i < 5; i++) {
    now += 300; input('\x1b[<65;3;2M\x1b[<0;3;2M\x1b[<0;3;2m');
  }
  input('\x1b\x1b'); input('\x11'); await turn();
  assert.equal(quits, 1);
  assert.equal(text(), '');
}));

test('hint selection preserves following text and a waiting hint yields to reload', () => terminal(async () => {
  bindings['alt+r'] = 'reload';
  const {bar,events,text} = tab({}, (_method, p) => ({
    result:{value:p.expression?.includes('const CLICKABLE') ? '[{"id":"0","type":"focus","label":"a"}]' : {x:20,y:20}},
  }));
  input('ƒ'); await turn(); input('ahello'); await turn();
  assert.ok(events.some(e => e.type === 'mouseReleased'));
  assert.equal(text(), 'hello');
  bar.waitForDocument(true); input('ƒ'); await turn(); input('\x1br'); await turn();
  assert.ok(events.some(e => e.method === 'Page.reload'));
  bar.ready(false);
  input('ƒ'); input('\x1b[200~pasted\x1b[201~');
  bar.ready(); await turn();
  assert.equal(text(), 'hellopasted');
}));

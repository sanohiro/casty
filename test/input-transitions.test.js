import test from 'node:test';
import { execFileSync } from 'node:child_process';

// Each terminal owns stdin, timers and an OSC clipboard reader for its lifetime.
function terminal(run) {
  const source = `
    import assert from 'node:assert/strict';
    import { EventEmitter } from 'node:events';
    import { setImmediate as turn, setTimeout as wait } from 'node:timers/promises';
    import * as inputApi from './lib/input.js';
    import { enableTimers } from './scripts/mock-timers.mjs';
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
    timeout: 6000, env: { ...process.env, TERM_PROGRAM: 'kitty', TMUX: '', CASTY_IMAGE_LAYER: 'auto' },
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
    if (p.expression?.includes('const CLICKABLE')) return new Promise(r => { complete = () => r({result:{value:'[["a","click"]]'}}); });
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

test('long paste fragments stop at split terminal replies and the closing marker', () => terminal(async () => {
  const { bar } = tab();
  input('\x1bl'); await turn();
  const left = 'a'.repeat(16384), right = '末尾👩‍💻';
  input('\x1b[200~' + left + '\x1b');
  input('[?1;2c間\x1b[<35;5;');
  input('6M' + right);
  input('\x1b[20');
  input('1~!'); await turn();
  assert.equal(bar.text, left + '間' + right + '!');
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
    result:{value:p.expression?.includes('const CLICKABLE') ? '[["a","focus"]]' : {x:20,y:20}},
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

test('split input follows a selected tab before its viewport is ready', () => terminal(async () => {
  bindings['ctrl+t'] = 'tab_new';
  let active, select, finish;
  const tabs = {
    row: () => 0, hasDialog: () => false, forward: input => active.receive(input),
    act: (_action, _id, selected) => new Promise(resolve => {
      select = () => {
        active.setActive(false);
        active = next.bar;
        active.ready(false);
        active.setActive(true);
        selected(active);
      };
      finish = () => { active.ready(); resolve(); };
    }),
  };
  const first = tab({tabs}), next = tab({tabs});
  active = first.bar;
  for (const [head, tail, check] of [
    ['\x1bl\x1b', '', () => assert.equal(next.bar.editing, false)],
    ['\x1b', 'l', () => assert.equal(next.bar.editing, true)],
    ['\x1b', '[B', () => assert.ok(next.events.some(e => e.key === 'ArrowDown'))],
    ['\x1b[<0;', '4;3M', () => assert.ok(next.events.some(e => e.type === 'mousePressed'))],
    ['\x1b[<65;', '4;3M', () => assert.ok(next.events.some(e => e.type === 'mouseWheel'))],
  ]) {
    input('\x14'); await turn();
    input(head); select(); input(tail); await wait(75);
    finish(); await turn(); check();
    next.bar.setActive(false); active = first.bar; active.setActive(true);
  }
}));

test('queued editor Escape survives a redirect while stale page keys expire', () => terminal(async () => {
  const {bar,client,events} = tab({ ready:false });
  const redirect = () => client.emit('Page.frameNavigated', {frame:{id:'main',url:'https://redirect.test/'}});
  input('\x1bl\x1b'); redirect(); await wait(75);
  bar.ready(); await turn();
  assert.equal(bar.editing, false);
  bar.ready(false);
  input('\x1b'); redirect(); input('[B'); bar.ready(); await turn();
  assert.ok(!events.some(e => e.key === 'ArrowDown' || e.key === 'Escape'));
}));

test('Escape preserves IME text and unfinished protocol headers recover their literal suffix', () => terminal(async () => {
  const {bar,client,events,text} = tab();
  for (const value of ['😀', 'あ']) {
    input('\x1bl'); await turn();
    input('\x1b' + value); await turn();
    assert.equal(bar.editing, false);
  }
  assert.equal(text(), '😀あ');
  input('\x1b]'); input('5'); await wait(1120);
  assert.ok(events.some(e => e.key === ']' && e.modifiers === 1));
  input('\x1b[2'); await wait(1120);
  assert.ok(events.some(e => e.key === '[' && e.modifiers === 1));
  for (const head of ['\x1b[', '\x1bO']) {
    input(head); client.emit('Page.frameNavigated', {frame:{id:'main',url:'https://next.test/'}});
    input('a'); await turn();
  }
  input('\x1bl'); await turn(); input('\x1b'); await wait(75);
  input('[20'); await wait(1120);
  input('\x1bl'); await turn(); input('\x1b'); await wait(75);
  input('[20'); input('x'); await turn();
  assert.equal(text(), '😀あ52aa[20[20x');
}));

test('Backspace edits an early hint label while waiting for the document', () => terminal(async () => {
  let labels;
  const {bar,events,text} = tab({ keyboardFlags: 31 }, (_method,p) => ({
    result:{value:p.expression?.includes('const CLICKABLE') ? JSON.stringify(labels) : {x:20,y:20}},
  }));
  for (const label of ['s', 'ss', 'sa']) {
    labels = [['a','click'], [label,'click']];
    bar.waitForDocument(true);
    if (label === 'sa') {
      input('\x1b[102;3u\x1b[102;3:3u\x1b[97;;97u\x1b[97;1:3u\x1b[127u\x1b[127;1:3u');
      input('\x1b[115;;115u\x1b[115;1:3u\x1b[97;;97u\x1b[97;1:3u');
    } else {
      input('ƒ'); input('a\x7f' + label);
    }
    await turn();
    bar.waitForDocument(false); await turn();
    assert.ok(events.some(e => e.expression?.includes('targets?.[1]')));
    assert.equal(events.filter(e => e.type === 'mouseReleased').length, 1);
    assert.ok(!events.some(e => e.key === 'Backspace'));
    assert.equal(text(), '');
    events.length = 0;
  }
}));

test('Escape after a truncated clipboard reply uses a single key deadline', () => terminal(async () => {
  const {bar} = tab();
  input('\x1bl'); await turn();
  input('\x16'); await turn(); input('\x1b]52;c;YQ'); await wait(1100);
  const originalTimeout = globalThis.setTimeout;
  const scheduled = [];
  globalThis.setTimeout = (callback, ...args) => {
    const timer = originalTimeout(callback, ...args);
    scheduled.push(() => { clearTimeout(timer); callback(); });
    return timer;
  };
  input('\x1b');
  globalThis.setTimeout = originalTimeout;
  assert.equal(scheduled.length, 1);
  scheduled[0](); await turn();
  assert.equal(bar.editing, false);
}));

test('the address bar shows the pending URL until navigation commits or is canceled', () => terminal(async () => {
  const requests = [];
  const {bar,client} = tab({}, method => {
    if (method === 'Page.navigate') return new Promise(resolve => requests.push(resolve));
    return {};
  });
  const address = async url => { input('\x1bl' + url + '\r'); await turn(); };
  await address('https://slow.test/first');
  assert.equal(bar.currentUrl, 'https://slow.test/first');
  assert.equal(bar.loading, true);
  await address('https://slow.test/second');
  requests.shift()({errorText:'net::ERR_ABORTED'}); await turn();
  assert.equal(bar.currentUrl, 'https://slow.test/second');
  assert.equal(bar.loading, true);
  client.emit('Page.javascriptDialogOpening', {type:'beforeunload',message:'Leave?'});
  client.emit('Page.javascriptDialogClosed', {result:false});
  assert.equal(bar.currentUrl, 'https://home.test/');
  assert.equal(bar.loading, false);
  requests.shift()({errorText:'net::ERR_ABORTED'}); await turn();
}));

test('clipboard permission can outlive the frame timeout while normal input and tab switches stay responsive', () => terminal(async () => {
  const {bar, events, text} = tab();
  input('\x16'); await turn();
  assert.ok(bar._displayLine(80).includes('Waiting for clipboard'));
  await wait(1250);
  input('x'); await turn();
  assert.equal(text(), 'x');
  input('\x1b]52;c;cGFzdGU=\x07y'); await turn();
  assert.equal(text(), 'xpastey');
  assert.ok(!bar._displayLine(80).includes('Waiting for clipboard'));
  input('\x16'); await turn();
  input('\t'); await turn();
  assert.ok(!bar._displayLine(80).includes('Waiting for clipboard'));
  input('\x1b]52;c;b2xk\x07');
  assert.ok(events.some(e => e.key === 'Tab'));
  input('\x16'); await turn();
  bar.setActive(false);
  const other = tab();
  input('\x1b]52;c;b2xk\x07'); await turn();
  assert.equal(text(), 'xpastey\t');
  assert.equal(other.text(), '');
  other.bar.ready(false);
  const before = output;
  input('\x16\t');
  other.bar.ready(); await turn();
  assert.ok(!output.slice(before.length).includes('\x1b]52;c;?'));
  assert.equal(other.text(), '\t');
}));

test('an unbound Ctrl+C arrives as a browser shortcut', () => terminal(async () => {
  const {events,text} = tab();
  input('\x03'); await turn();
  const down = events.find(e => e.type === 'rawKeyDown');
  assert.equal(down.key, 'c');
  assert.equal(down.modifiers, 2);
  assert.equal(text(), '');
}));

test('a cell size reply split across reads during a size query is never typed', () => terminal(async () => {
  let querying = true;
  const { events, text } = tab({ queryingSize: () => querying });
  for (const [head, tail] of [['\x1b]13', '37;ReportCellSize=17.00;8.00;2.0\x1b\\'], ['\x1b]1337;ReportCellSize=17.00;8', '.00;2.0\x1b\\'], ['\x1b]1337;ReportCellSize=17.00;8.00;2.0\x1b', '\\']]) {
    input(head); await turn();
    input(tail); await turn();
  }
  assert.equal(text(), '');
  assert.ok(!events.some(e => e.type === 'rawKeyDown'));
  // After its query timed out, a reply split after its head is never typed
  querying = false;
  for (const [head, tail] of [['\x1b]1337;Report', 'CellSize=17.00;8.00;2.0\x1b\\'], ['\x1b', ']1337;ReportCellSize=17.00;8.00;2.0\x07']]) {
    input(head); await wait(75);
    input(tail); await turn();
  }
  assert.equal(text(), '');
  // Outside a query, Alt+] and a digit are typing
  input('\x1b]'); await wait(75);
  input('1'); await turn();
  assert.equal(text(), '1');
  // Alt+] alone still reaches the page
  input('\x1b]'); await wait(75);
  assert.ok(events.some(e => e.type === 'rawKeyDown' && e.key === ']'));
}));

test('Esc cancels a stalled hint start, and a swallowed press sends no release', () => terminal(async () => {
  const { events, text } = tab({}, method => method === 'Runtime.evaluate' ? new Promise(() => {}) : {});
  input('\x1bf'); await turn();
  input('\x1b'); await wait(75);
  input('a'); await turn(); await turn();
  assert.equal(text(), 'a', 'typing reaches the page again');
  // A press on the bar row is never the page's, nor is its release
  input('\x1b[<1;3;1M'); await turn();
  input('\x1b[<1;3;1m'); await turn();
  assert.ok(!events.some(e => e.type === 'mousePressed' || e.type === 'mouseReleased'));
}));

test('a download completes whether the host report comes first, last or never', () => terminal(async () => {
  const { bar, client } = tab();
  inputApi.downloadSaved({ guid: 'g1', name: 'early (1).bin' }, [bar]);
  client.emit('Browser.downloadWillBegin', { guid: 'g1', suggestedFilename: 'early.bin' });
  output = '';
  client.emit('Browser.downloadProgress', { guid: 'g1', state: 'completed' });
  assert.ok(output.includes('Download complete: early (1).bin'));
  client.emit('Browser.downloadWillBegin', { guid: 'g2', suggestedFilename: 'late.bin' });
  client.emit('Browser.downloadProgress', { guid: 'g2', state: 'completed' });
  output = '';
  inputApi.downloadSaved({ guid: 'g2', error: 'EACCES' }, [bar]);
  assert.ok(output.includes('Download kept as g2: EACCES'));
  client.emit('Browser.downloadWillBegin', { guid: 'g3', suggestedFilename: 'lost.bin' });
  client.emit('Browser.downloadProgress', { guid: 'g3', state: 'completed' });
  output = '';
  await wait(2100);
  assert.ok(output.includes('Download complete'));
  output = '';
  inputApi.downloadSaved({ guid: 'g3', name: 'lost (1).bin' }, [bar]);
  assert.ok(output.includes('Download complete: lost (1).bin'), 'a late report still shows the saved name');
}));

test('closing a page discards its pending download reports and timers', () => terminal(async () => {
  const { bar, client } = tab();
  // Duplicate notifications must not leave an older timer behind.
  for (let i = 0; i < 2; i++) {
    client.emit('Browser.downloadWillBegin', { guid: 'g', suggestedFilename: 'file.bin' });
    client.emit('Browser.downloadProgress', { guid: 'g', state: 'completed' });
  }
  client.emit('close');
  output = '';
  await wait(2100);
  assert.ok(!output.includes('Download complete'));
  assert.equal(bar.downloadSaved({ guid: 'g', name: 'file.bin' }), false);
}));

test('a delayed frame reply split twice does not type its parameters', () => terminal(async () => {
  const { text } = tab();
  input('\x1b['); await wait(75);
  input('?62;'); await turn();
  input('4;6cnext'); await turn();
  assert.equal(text(), 'next');
}));

test('Kitty and tmux extended keys preserve modifiers without typing shortcuts', () => terminal(async () => {
  const { events, text } = tab();
  input('\x1b[?1u\r\x1b[13;');
  input('2u\x1b[13;5u\x1b[27;2;13~\x1b[27;5;13~');
  input('\x1b[104;5u\x1b[105;5u\x1b[106;5u\x1b[109;5u\x1b[114;6u\x1b[27u');
  await turn();
  assert.deepEqual(events.filter(e => e.type === 'rawKeyDown').map(e => [e.key, e.modifiers]), [
    ['Enter', 0], ['Enter', 8], ['Enter', 2], ['Enter', 8], ['Enter', 2],
    ['h', 2], ['i', 2], ['j', 2], ['m', 2], ['R', 10], ['Escape', 0],
  ]);
  assert.equal(text(), '\r\r\r');
}));

test('Kitty shortcuts share bindings and cancel editing without quitting', () => terminal(async () => {
  bindings['ctrl+c'] = 'quit';
  bindings['ctrl+shift+l'] = 'url_bar';
  const { bar, text } = tab();
  let quits = 0;
  process.on('SIGINT', () => quits++);
  input('\x1b[108;3uhello'); await turn();
  assert.equal(bar.text, 'hello');
  input('\x1b[117;5uabc'); await turn();
  assert.equal(bar.text, 'abc');
  input('\x1b[99;5u'); await turn();
  assert.equal(bar.editing, false);
  input('\x1b[108;6u'); await turn();
  assert.equal(bar.editing, true);
  input('\x1b[27u'); await turn();
  assert.equal(bar.editing, false);
  assert.equal(quits, 0);
  assert.equal(text(), '');
  input('\x1b[113;5u');
  assert.equal(quits, 1);
}));

test('Kitty keypad, function keys and split sequences keep their destinations', () => terminal(async () => {
  const first = tab();
  input('\x1b[13;');
  first.bar.setActive(false);
  const { events, text } = tab();
  input('2u\x1b[1;2R\x1b[57414u\x1b[57417u\x1b[P\x1b[Q\x1b[13~\x1b[S');
  await turn();
  assert.deepEqual(events.filter(e => e.type === 'rawKeyDown').map(e => e.key),
    ['Enter', 'ArrowLeft', 'F1', 'F2', 'F3', 'F4']);
  assert.equal(text(), '\r');
  assert.equal(first.text(), '');
}));

test('extended shortcuts retain shifted punctuation and Unicode keys', () => terminal(async () => {
  const { events, text } = tab();
  input('\x1b[61;6u\x1b[49;6u\x1b[47;4u\x1b[233;5u\x1b[27;6;43~');
  input('\x1b[97;2u\x1b[57399;2u\x1b[57358u\x1b[55296u');
  await turn();
  assert.deepEqual(events.filter(e => e.type === 'rawKeyDown').map(e => [e.key, e.code, e.modifiers]), [
    ['+', 'Equal', 10], ['!', 'Digit1', 10], ['?', 'Slash', 9], ['é', '', 2],
    ['+', 'Equal', 10], ['A', 'KeyA', 8], ['0', 'Digit0', 8],
  ]);
  assert.equal(text(), 'A0');
}));

test('remote tmux cursor replies stay out of a paste started during resize', () => terminal(async () => {
  let querying = true;
  const { text } = tab({ queryingSize: () => querying });
  input('\x1b[200~abc\x1b[3;');
  input('37R\x1b[4;38Rdef\x1b[201~');
  await turn();
  assert.equal(text(), 'abcdef');
  querying = false;
  input('\x1b[200~\x1b[3;37R\x1b[201~');
  await turn();
  assert.equal(text(), 'abcdef\x1b[3;37R');
}));

test('Kitty releases survive a delayed prefix and a change of tab', () => terminal(async () => {
  const first = tab({ keyboardFlags: 31 });
  for (const prefix of ['\x1b', '\x1b[']) {
    input('\x1b[119;;119u' + prefix);
    await wait(80);
    input('\x1b[119;1:3u'.slice(prefix.length));
    await turn();
  }
  assert.equal(first.text(), 'ww');
  assert.deepEqual(first.events.filter(e => e.type === 'keyUp').map(e => e.key), ['w', 'w']);
  input('\x1b[119;;119u\x1b[');
  await turn();
  first.bar.setActive(false);
  const next = tab({ keyboardFlags: 31 });
  input('119;1:3u\x1b[119;;119u\x1b[119;1:3u');
  await turn();
  assert.equal(next.text(), 'w');
}));

test('Kitty repeats stay with the original editor or page', () => terminal(async () => {
  const { bar, text } = tab({ keyboardFlags: 31 });
  input('\x1b[119;;119u\x1b[108;3u\x1b[108;3:3u\x1b[119;;119u');
  await turn();
  input('\x1b[119;1:2;119u\x1b[119;1:3u');
  await turn();
  assert.equal(text(), 'w');
  assert.equal(bar.text, 'https://home.test/');
  input('\x1b[119;;119u\x1b[119;;119u\x1b[119;1:2;119u\x1b[119;1:3u');
  await turn();
  assert.equal(bar.text, 'www');
}));

test('holding Kitty Ctrl+C cancels editing once until physical release', () => terminal(async () => {
  bindings['ctrl+c'] = 'quit';
  let quits = 0;
  process.on('SIGINT', () => quits++);
  const { bar } = tab({ keyboardFlags: 31 });
  input('\x1b[108;3u\x1b[108;3:3u\x1b[99;5;99u');
  await turn();
  assert.equal(bar.editing, false);
  input('\x1b[99;5;99u\x1b[99;5:2;99u');
  await turn();
  assert.equal(quits, 0);
  input('\x1b[99;5:3u\x1b[99;5;99u');
  assert.equal(quits, 1);
}));

test('holding Kitty Ctrl+W closes only one tab and forwards new keys once', () => terminal(async () => {
  bindings['ctrl+w'] = 'tab_close';
  let closes = 0;
  const tabs = {
    row: () => 0, hasDialog: () => false, forward: event => next.bar.receive(event),
    act: (action, _id, selected) => {
      assert.equal(action, 'tab_close');
      if (++closes > 1) return false;
      first.bar.setActive(false);
      next.bar.setActive(true);
      selected(next.bar);
    },
  };
  const first = tab({ tabs, keyboardFlags: 31 }), next = tab({ tabs, keyboardFlags: 31 });
  input('\x1b[119;5u\x1b[100;;100u\x1b[100;1:3u');
  await turn();
  input('\x1b[119;5u\x1b[119;5:2u\x1b[119;5:3u');
  await turn();
  assert.equal(closes, 1);
  assert.equal(next.text(), 'd');
  assert.equal(next.events.filter(e => e.type === 'keyUp').length, 1);
}));

test('Kitty events preserve simultaneous presses, auto-repeat and independent releases', () => terminal(async () => {
  const { events, text } = tab({ keyboardFlags: 31 });
  input('\x1b[119;;119u\x1b[A\x1b[119;1:');
  input('2;119u\x1b[1;1:3A\x1b[119;1:3u');
  await turn();
  assert.equal(text(), 'ww');
  assert.deepEqual(events.filter(e => e.type && e.type !== 'char').map(e => [e.type, e.key, !!e.autoRepeat]), [
    ['rawKeyDown', 'w', false], ['rawKeyDown', 'ArrowUp', false],
    ['rawKeyDown', 'w', true], ['keyUp', 'ArrowUp', false], ['keyUp', 'w', false],
  ]);
}));

test('Kitty associated text, alternate layouts and releases respect editor boundaries', () => terminal(async () => {
  const { bar, events, text } = tab({ keyboardFlags: 31 });
  input('\x1b[57441;2u\x1b[49:43;2;43u\x1b[49;2:3u\x1b[57441;1:3u\x1b[0;;12354:12356u');
  await turn();
  assert.equal(text(), '+あい');
  assert.deepEqual(events.filter(e => e.type === 'rawKeyDown').map(e => [e.key, e.code]), [['Shift', 'ShiftLeft'], ['+', 'Digit1']]);
  input('\x1b[1083::108;3u\x1b[1083::108;3:3u\x1b[97:65;2;65u\x1b[97;2:3u\x1b[0;;12354u');
  await turn();
  assert.equal(bar.text, 'Aあ');
  input('\x1b[127::8;1;8u\x1b[127::8;1:3u');
  await turn();
  assert.equal(bar.text, 'A');
  input('\x1b[27u\x1b[27;1:3u');
  await turn();
  assert.equal(bar.editing, false);
  assert.equal(events.filter(e => e.type === 'keyUp').length, 2);
  assert.equal(text(), '+あい');
}));

test('Kitty held keys end on blur and deactivation and never quit from a release', () => terminal(async () => {
  const first = tab({ keyboardFlags: 31 });
  let quits = 0;
  process.on('SIGINT', () => quits++);
  input('\x1b[119;1;119u\x1b[O\x1b[119;1:3u\x1b[57442;5u');
  await turn();
  first.bar.setActive(false);
  const next = tab({ keyboardFlags: 31 });
  input('\x1b[57442;1:3u\x1b[113;5:3u\x1b[119;1:2;119u');
  await turn();
  assert.deepEqual(first.events.filter(e => e.type === 'keyUp').map(e => e.key), ['w', 'Control']);
  assert.equal(next.events.some(e => e.type), false);
  assert.equal(quits, 0);
  input('\x1b[113;5;113u');
  assert.equal(quits, 1);
}));

test('partial Kitty event support keeps text and modified Enter usable without releases', () => terminal(async () => {
  const { events, text } = tab({ keyboardFlags: 3 });
  input('a\x1b[97;1:3u\x1b[13;2u\x1b[13;2u\x1b[A');
  await turn();
  assert.equal(text(), 'a\r\r');
  assert.deepEqual(events.filter(e => e.type === 'keyUp').map(e => e.key), ['a', 'Enter', 'Enter']);
  input('\x1b[1;1:3A');
  await turn();
  assert.equal(events.at(-1).type, 'keyUp');
  assert.equal(events.at(-1).key, 'ArrowUp');
}));

test('bunterm mask 11 preserves game key lifetimes and reconstructs editor text', () => terminal(async () => {
  const { events, text, bar } = tab({ keyboardFlags: 11 });
  input('\x1b[119u\x1b[100u\x1b[100;1:2u');
  await turn();
  assert.equal(text(), 'wdd');
  assert.ok(!events.some(e => e.type === 'keyUp'));
  input('\x1b[119;1:3u\x1b[100;1:3u');
  await turn();
  assert.deepEqual(events.filter(e => e.type === 'keyUp').map(e => e.key), ['w', 'd']);
  input('\x1b[108;3u\x1b[108;3:3u');
  input('\x1b[97;65u\x1b[97;65:3u\x1b[98;66u\x1b[98;66:3u\x1b[49;2u\x1b[49;2:3u');
  input('\x1b[233;2u\x1b[233;2:3u\x1b[12354u\x1b[12354;1:3u');
  await turn();
  assert.equal(bar.text, 'Ab!Éあ');
  assert.equal(text(), 'wdd');
}));

test('all-key reporting without event types uses taps and respects layout and text priority', () => terminal(async () => {
  const { events, text } = tab({ keyboardFlags: 13 });
  input('\x1b[49:43;2u\x1b[97:65;66u\x1b[98;65u\x1b[99;5u');
  await turn();
  assert.equal(text(), '+aB');
  assert.deepEqual(events.filter(e => e.type === 'keyUp').map(e => e.key), ['+', 'a', 'B', 'c']);
}));

test('SGR bursts preserve the final hover, wheel count and following Mac Option shortcut', () => terminal(async () => {
  Date.now = () => 10000;
  const { bar, events } = tab({ ready: false });
  const wheel = '\x1b[<65;9;6M';
  input(wheel + '\x1b[<35;4;6M\x1b[<35;9;6M' + wheel + wheel + '¬');
  bar.ready();
  await turn();
  assert.deepEqual(events.filter(e => e.method === 'Input.dispatchMouseEvent').map(e => [e.type, e.x, e.deltaY]),
    [['mouseMoved', 85, undefined], ['mouseWheel', 85, 300]]);
  assert.equal(bar.editing, true);
}));

test('wheel merging respects modifiers and the age of queued reports', () => terminal(async () => {
  const { events, bar } = tab();
  let now = 10000;
  Date.now = () => now;
  input('\x1b[<65;5;6M\x1b[<65;5;6M\x1b[<81;5;6M');
  await turn();
  bar.ready(false);
  input('\x1b[<65;5;6M');
  now += 200;
  input('\x1b[<65;5;6M');
  bar.ready();
  await turn();
  assert.deepEqual(events.filter(e => e.type === 'mouseWheel').map(e => [e.deltaY, e.modifiers ?? 0]),
    [[200, 0], [100, 2], [100, 0]]);
}));

test('only fresh matching notch reports from separate reads can send a second wheel', () => terminal(async () => {
  let now = 1000, unblock;
  Date.now = () => now;
  const { client, events } = tab({}, async (_, p) => {
    if (p.type === 'mouseWheel' && !unblock) await new Promise(resolve => { unblock = resolve; });
    return {};
  });
  client.sendMousePair = (a, b) => Promise.all([a, b].map(p => client.send('Input.dispatchMouseEvent', p)));
  const down = '\x1b[<65;5;6M', right = '\x1b[<67;5;6M';
  async function burst(wheel, split, elapsed, suffix = '') {
    now += 300;
    events.length = 0;
    unblock = null;
    input(wheel);
    await turn();
    now += elapsed - 4;
    if (split) input(wheel.repeat(2));
    now += 4;
    input(wheel.repeat(split ? 3 : 5) + suffix);
    unblock();
    await turn();
    return events.filter(e => e.type === 'mouseWheel').map(e => e.deltaX || e.deltaY);
  }
  assert.deepEqual(await burst(down, true, 16), [100, 300, 200]);
  assert.deepEqual(await burst(right, true, 16), [100, 300, 200]);
  assert.deepEqual(await burst(down, false, 16), [100, 300]);
  assert.deepEqual(await burst(down, true, 151), [100, 300]);
  assert.deepEqual(await burst(down, true, 16, 'a'), [100, 300]);
  assert.deepEqual(await burst('\x1b[<69;5;6M', true, 16), [100, 300]);
}));

test('horizontal wheels merge only adjacent ticks in the same cell and phase', () => terminal(async () => {
  const { events, bar } = tab();
  let now = 10000;
  Date.now = () => now;
  const right = '\x1b[<67;5;6M';
  input(right + '\x1b[<67;05;06M\x1b[<67;5;6m' + right + '\x1b[<71;5;6M\x1b[<66;5;6M\x1b[<66;6;6M');
  await turn();
  bar.ready(false);
  input(right);
  now += 200;
  input(right);
  bar.ready();
  await turn();
  assert.deepEqual(events.filter(e => e.type === 'mouseWheel').map(e => [e.x, e.deltaX, e.modifiers ?? 0]),
    [[45, 200, 0], [45, 100, 0], [45, 100, 8], [45, -100, 0], [55, -100, 0], [45, 100, 0]]);
}));

test('a queued key skips the horizontal edge probe but preserves scroll order', () => terminal(async () => {
  const { events } = tab();
  const right = '\x1b[<67;5;6M';
  const probes = () => events.filter(e => e.expression?.includes('wheelAtBoundary'));
  input(right.repeat(4) + 'a');
  await turn();
  assert.equal(probes().length, 0);
  assert.deepEqual(events.filter(e => e.deltaX || e.type === 'rawKeyDown').map(e => e.deltaX || e.key), [300, 'a']);
  input(right + '\x1b[<35;6;6M');
  await turn();
  assert.equal(probes().length, 1);
}));

test('a completed bracketed paste interrupts a pending horizontal edge check', () => terminal(async () => {
  let finish;
  const { text } = tab({}, (_, p) => {
    if (p.expression?.includes('wheelAtBoundary')) return new Promise(resolve => { finish = resolve; });
    return {};
  });
  input('\x1b[<67;5;6M');
  await turn();
  assert.ok(finish);
  input('\x1b[200~one');
  await turn();
  assert.equal(text(), '');
  input(' two\x1b[201~');
  await turn();
  assert.equal(text(), 'one two');
  finish({ result: { value: true } });
  await turn();
  assert.equal(text(), 'one two');
}));

test('reversing a short swipe keeps both deltas without waiting for a stale edge', () => terminal(async () => {
  const probes = [];
  const { events } = tab({}, (_, p) => {
    if (p.expression?.includes('wheelAtBoundary')) return new Promise(resolve => probes.push(resolve));
    return {};
  });
  const right = '\x1b[<67;5;6M', left = '\x1b[<66;5;6M';
  const deltas = () => events.filter(e => e.type === 'mouseWheel').map(e => e.deltaX);
  input(right.repeat(3));
  await turn();
  input(left);
  await turn();
  assert.deepEqual(deltas(), [300, -100]);
  probes[0]({ result: { value: true } });
  probes[1]({ result: { value: false } });
  await turn();
  input(right + left);
  await turn();
  assert.deepEqual(deltas(), [300, -100, 100, -100]);
  assert.equal(probes.length, 3);
}));

test('wheel releases and tab strip reports do not reverse a page swipe', () => terminal(async () => {
  let finish;
  const { events } = tab({ tabs: { row: () => 20, hit: () => null } }, (_, p) => {
    if (p.expression?.includes('wheelAtBoundary')) return new Promise(resolve => { finish = resolve; });
    return {};
  });
  for (const suffix of ['\x1b[<66;5;6m', '\x1b[<66;5;20M', '', '']) {
    finish = null;
    input('\x1b[<67;5;6M' + suffix);
    await turn();
    assert.ok(finish);
    finish({ result: { value: true } });
    await turn();
  }
  assert.equal(events.filter(e => e.method === 'Page.getNavigationHistory').length, 1);
}));

test('a reversal cannot interrupt the deciding edge tick of a swipe', () => terminal(async () => {
  const probes = [];
  const { events } = tab({ tabs: { row: () => 0 } }, (_, p) => {
    if (p.expression?.includes('wheelAtBoundary')) return new Promise(resolve => probes.push(resolve));
    return {};
  });
  const right = '\x1b[<67;5;6M';
  input(right.repeat(3));
  await turn();
  probes[0]({ result: { value: true } });
  await turn();
  input(right);
  await turn();
  input('\x1b[<66;5;6M');
  await turn();
  assert.equal(probes.length, 2);
  probes[1]({ result: { value: true } });
  await turn();
  assert.equal(events.filter(e => e.method === 'Page.getNavigationHistory').length, 1);
  assert.equal(probes.length, 3);
}));

test('a held key can be released while a horizontal edge check is waiting', () => terminal(async () => {
  let finish;
  const { events } = tab({ keyboardFlags: 31 }, (_, p) => {
    if (p.expression?.includes('wheelAtBoundary')) return new Promise(resolve => { finish = resolve; });
    return {};
  });
  input('\x1b[119u' + '\x1b[<67;5;6M'.repeat(4));
  await turn();
  assert.ok(finish);
  const historyRequests = () => events.filter(e => e.method === 'Page.getNavigationHistory').length;
  const before = historyRequests();
  input('\x1b[119;1:3u');
  await turn();
  assert.deepEqual(events.filter(e => e.type).map(e => e.type), ['rawKeyDown', 'char', 'mouseWheel', 'keyUp']);
  finish({ result: { value: true } });
  await turn();
  assert.equal(historyRequests(), before);
}));

test('a swipe cannot carry edge ticks or a pending history lookup across tab changes', () => terminal(async () => {
  let finish;
  const { bar, events, client } = tab({ tabs: { row: () => 0 } }, (_, p) => {
    if (p.expression?.includes('wheelAtBoundary')) return new Promise(resolve => { finish = resolve; });
    return {};
  });
  const right = '\x1b[<67;5;6M';
  const switchBack = () => { bar.setActive(false); bar.setActive(true); };
  const history = () => events.filter(e => e.method === 'Page.getNavigationHistory').length;
  const edge = async count => {
    input(right.repeat(count));
    await turn();
    finish({ result: { value: true } });
    await turn();
  };
  await edge(3);
  switchBack();
  await edge(1);
  assert.equal(history(), 0);
  for (const reset of [switchBack, () => client.emit('Page.documentOpened', { frame: { id: 'main' } })]) {
    input(right.repeat(4));
    await turn();
    reset();
    finish({ result: { value: true } });
    await turn();
    assert.equal(history(), 0);
  }

  const send = client.send;
  let reply;
  client.send = (method, params) => method === 'Page.getNavigationHistory'
    ? new Promise(resolve => { reply = resolve; }) : send(method, params);
  const entries = [{ id: 1 }, { id: 2 }];
  await edge(4);
  switchBack();
  reply({ currentIndex: 0, entries });
  await turn();
  assert.ok(!events.some(e => e.method === 'Page.navigateToHistoryEntry'));
  await edge(4);
  reply({ currentIndex: 0, entries });
  await turn();
  assert.ok(events.some(e => e.method === 'Page.navigateToHistoryEntry' && e.entryId === 2));
}));

test('click count uses arrival intervals even when dispatch stalls', () => terminal(async () => {
  let now = 10000, unblock;
  Date.now = () => now;
  const { events } = tab({}, async (_, p) => {
    if (p.type === 'mouseWheel') await new Promise(resolve => { unblock = resolve; });
  });
  input('\x1b[<65;5;6M');
  await turn();
  for (const gap of [0, 500, 100]) {
    now += gap;
    input('\x1b[<0;5;6M\x1b[<0;5;6m');
  }
  unblock();
  await turn();
  assert.deepEqual(events.filter(e => e.type === 'mousePressed').map(e => e.clickCount), [1, 1, 2]);
}));

test('a busy left drag retains one earlier sample before the endpoint and release', () => terminal(async () => {
  let now = 10000;
  Date.now = () => now;
  const { client, events, bar } = tab();
  client.sendMousePair = (a, b) => Promise.all([a, b].map(p => client.send('Input.dispatchMouseEvent', p)));
  input('\x1b[<0;5;6M');
  await turn();
  bar.ready(false);
  input('\x1b[<32;6;7M');
  now += 4;
  input('\x1b[<32;8;8M');
  now += 4;
  // A burst at the end must not displace the earlier timestamp.
  input('\x1b[<32;10;9M\x1b[<32;11;9M\x1b[<32;9;9M\x1b[<0;9;9m');
  bar.ready();
  await turn();
  assert.deepEqual(events.filter(e => e.method === 'Input.dispatchMouseEvent').map(e => [e.type, e.x, e.y]),
    [['mousePressed', 45, 90], ['mouseMoved', 55, 110], ['mouseMoved', 85, 150], ['mouseReleased', 85, 150]]);
}));

test('a batch of left drag reports keeps a real interior point and the endpoint', () => terminal(async () => {
  Date.now = () => 10000;
  const { client, events, bar } = tab();
  client.sendMousePair = (a, b) => Promise.all([a, b].map(p => client.send('Input.dispatchMouseEvent', p)));
  for (const length of [4, 8, 16]) {
    input('\x1b[<0;5;6M');
    await turn();
    events.length = 0;
    bar.ready(false);
    for (let i = 1; i <= length; i++) input('\x1b[<32;' + (5 + i) + ';' + (i === length / 2 ? 12 : 7) + 'M');
    input('\x1b[<0;' + (5 + length) + ';7m');
    bar.ready();
    await turn();
    assert.deepEqual(events.filter(e => e.method === 'Input.dispatchMouseEvent').map(e => [e.type, e.x, e.y]),
      [['mouseMoved', 45 + length * 5, 210], ['mouseMoved', 45 + length * 10, 110],
        ['mouseReleased', 45 + length * 10, 110]]);
  }
}));

test('same-tick pairs, duplicates and stale drag samples need only one command', () => terminal(async () => {
  let now = 10000;
  Date.now = () => now;
  const { client, events, bar } = tab();
  client.sendMousePair = (a, b) => Promise.all([a, b].map(p => client.send('Input.dispatchMouseEvent', p)));
  input('\x1b[<0;5;6M');
  await turn();
  for (const [x, gap] of [[6, 0], [9, 4], [7, 151]]) {
    bar.ready(false);
    input('\x1b[<32;' + x + ';9M');
    now += gap;
    input('\x1b[<32;9;9M');
    bar.ready();
    await turn();
  }
  input('\x1b[<0;9;9m');
  await turn();
  assert.deepEqual(events.filter(e => e.type === 'mouseMoved').map(e => e.x), [85, 85, 85]);
}));

test('focus loss releases a queued drag once and ignores stale drag motion', () => terminal(async () => {
  const tabs = { releaseOwners: new Map(), row: () => 0 };
  const { events } = tab({ keyboardFlags: 11, tabs });
  input('\x1b[<0;5;6M\x1b[O');
  await turn();
  input('\x1b[I\x1b[<32;9;9M\x1b[<0;9;9m');
  await turn();
  assert.equal(tabs.releaseOwners.size, 0);
  assert.deepEqual(events.filter(e => e.method === 'Input.dispatchMouseEvent').map(e => [e.type, e.buttons]),
    [['mousePressed', 1], ['mouseReleased', 0], ['mouseMoved', 0]]);
}));

test('blur in a new tab cancels the original tab’s drag', () => terminal(async () => {
  const tabs = { releaseOwners: new Map(), row: () => 0 };
  const first = tab({ tabs, keyboardFlags: 11 });
  input('\x1b[<0;5;6M');
  await turn();
  first.bar.setActive(false);
  const next = tab({ tabs, keyboardFlags: 11 });
  input('\x1b[O\x1b[I\x1b[<0;5;6m');
  await turn();
  assert.equal(first.events.filter(e => e.type === 'mouseReleased').length, 1);
  assert.equal(next.events.filter(e => e.type === 'mouseReleased').length, 0);
  assert.equal(tabs.releaseOwners.size, 0);
}));

test('queued wheels keep separate targets and intervening pointer motion', () => terminal(async () => {
  const { events } = tab();
  input('\x1b[<65;5;6M\x1b[<35;12;6M\x1b[<65;12;6M\x1b[<65;14;6M');
  await turn();
  assert.deepEqual(events.filter(e => e.method === 'Input.dispatchMouseEvent').map(e => [e.type, e.x]),
    [['mouseWheel', 45], ['mouseMoved', 115], ['mouseWheel', 115], ['mouseWheel', 135]]);
}));

test('changing wheel targets preserves return trips but bounds a stalled burst', () => terminal(async () => {
  const { bar, events } = tab();
  const wheel = x => input('\x1b[<65;' + x + ';6M');
  bar.ready(false);
  for (const x of [5, 12, 5]) wheel(x);
  bar.ready();
  await turn();
  bar.ready(false);
  for (let x = 1; x <= 50; x++) wheel(x);
  bar.ready();
  await turn();
  assert.deepEqual(events.filter(e => e.type === 'mouseWheel').map(e => e.x), [45, 115, 45, 475, 485, 495]);
}));

test('focus reports break wheel gestures even without Kitty key events', () => terminal(async () => {
  const { events } = tab();
  input('\x1b[<65;5;6M\x1b[O\x1b[I\x1b[<67;5;6M');
  await turn();
  assert.deepEqual(events.filter(e => e.type === 'mouseWheel').map(e => [e.deltaX, e.deltaY]), [[0, 100], [100, 0]]);
}));

test('a split focus report after a tab change releases the original pane drag', () => terminal(async () => {
  const tabs = { releaseOwners: new Map(), row: () => 0 };
  const first = tab({ tabs }), next = tab({ tabs });
  next.bar.setActive(false);
  input('\x1b[<0;5;6M');
  await turn();
  input('\x1b[');
  first.bar.setActive(false);
  next.bar.setActive(true);
  input('O\x1b[I');
  await turn();
  assert.equal(next.text(), '');
  assert.equal(tabs.releaseOwners.size, 0);
  assert.equal(first.events.filter(e => e.type === 'mouseReleased').length, 1);
}));

test('a letter release can pass matching wheel ticks under pressure, but presses stay ordered', () => terminal(async () => {
  let unblock;
  const { events } = tab({ keyboardFlags: 31 }, async (_, p) => {
    if (!unblock && p.type === 'mouseWheel') await new Promise(resolve => { unblock = resolve; });
  });
  const wheel = '\x1b[<65;5;6M';
  input('\x1b[119u' + wheel);
  await turn();
  input(wheel + '\x1b[119;1:3u' + wheel + '\x1b[100u' + wheel + '\x1b[100;1:3u\x1b[<65;6;6M');
  unblock();
  await turn();
  assert.deepEqual(events.filter(e => e.type && e.type !== 'char').map(e =>
    e.type === 'mouseWheel' ? [e.x, e.deltaY] : [e.type, e.key]), [
    ['rawKeyDown', 'w'], [45, 100], ['keyUp', 'w'], [45, 200],
    ['rawKeyDown', 'd'], [45, 100], ['keyUp', 'd'], [55, 100],
  ]);
}));

test('short pointer movements get one early follow-up before steady throttling', () => terminal(async () => {
  const { mock } = await import('node:test');
  enableTimers(mock, { apis: ['Date', 'setTimeout'], now: 1000 });
  const { events } = tab();
  const move = async x => {
    input('\x1b[<35;' + x + ';6M');
    await turn();
  };
  const positions = () => events.filter(e => e.type === 'mouseMoved').map(e => e.x);
  await move(5);
  mock.timers.tick(4);
  await move(6);
  await move(7);
  mock.timers.tick(3);
  assert.deepEqual(positions(), [45]);
  mock.timers.tick(1);
  await turn();
  assert.deepEqual(positions(), [45, 65]);
  await move(8);
  mock.timers.tick(15);
  assert.deepEqual(positions(), [45, 65]);
  mock.timers.tick(1);
  await turn();
  assert.deepEqual(positions(), [45, 65, 75]);
  mock.timers.tick(200);
  await move(9);
  await move(10);
  mock.timers.tick(8);
  assert.deepEqual(positions(), [45, 65, 75, 85, 95]);
}));

test('a blocked middle-click release lets the address bar open while the link handoff finishes', () => terminal(async () => {
  const { mock } = await import('node:test');
  enableTimers(mock, { apis: ['Date', 'setTimeout'], now: 1000 });
  let release, ended = 0;
  const tabs = {
    row: () => 0, hasDialog: () => false,
    beginLink: async () => {}, endLink: async () => { ended++; },
  };
  const { bar } = tab({ tabs }, async (method, p) => {
    if (p.type === 'mouseReleased') await new Promise(resolve => { release = resolve; });
    return {};
  });
  input('\x1b[<1;5;6M\x1b[<1;5;6m');
  await turn();
  assert.ok(release);
  input('\x1bl');
  mock.timers.tick(1000);
  await turn();
  assert.ok(bar.editing);
  assert.equal(ended, 0);
  release();
  await turn();
  assert.equal(ended, 1);
}));

test('Basic authentication owns input during navigation and never echoes the password', () => terminal(async () => {
  const { client, events, bar, text } = tab();
  await bar.enableAuth();
  bar.waitForDocument(true);
  const ask = { requestId: 'same', resourceType: 'Document', frameId: 'main',
    request: { url: 'https://site.test/path' },
    authChallenge: { source: 'Server', scheme: 'Basic', origin: 'https://site.test', realm: 'untrusted' } };
  const answers = () => events.filter(e => e.authChallengeResponse).map(e => e.authChallengeResponse);
  client.emit('Fetch.authRequired', ask);
  input('not-a-user\nnot-a-password');
  input('hiro\x16\r');
  client.emit('Page.javascriptDialogOpening', { type: 'prompt', message: 'Password' });
  client.emit('Page.javascriptDialogClosed', { result: false });
  assert.deepEqual(events.filter(e => e.method === 'Page.handleJavaScriptDialog'),
    [{ method: 'Page.handleJavaScriptDialog', accept: false }]);
  input('\x1b]52;c;' + Buffer.from('stale').toString('base64') + '\x07');
  input('\x1b[200~invalid\nline\x1b[201~');
  input('\x1b[200~ fixture:secret \x1b[201~');
  input('\x1bc');
  assert.doesNotMatch(output, /fixture|secret|untrusted|\x1b\]52;c;[^?]/);
  assert.equal(bar.text, '');
  input('\r');
  assert.deepEqual(answers(), [{ response: 'ProvideCredentials', username: 'hiro', password: ' fixture:secret ' }]);
  client.emit('Fetch.authRequired', ask);
  input('name\rsecret');
  client.emit('Page.frameStoppedLoading', { frameId: 'main' });
  input('tail\r');
  assert.equal(text(), '');
  assert.equal(answers()[1].response, 'CancelAuth');
  assert.equal(bar.hasDialog, true);
  input('\x03');
  assert.equal(bar.hasDialog, false);
  assert.equal(answers().length, 2);
}));

test('Basic only prompts for the current server document and cancels on tab change', () => terminal(async () => {
  const { client, events, bar } = tab({ initiallyActive: false });
  await bar.enableAuth();
  const ask = { requestId: 'a', resourceType: 'Document', frameId: 'main',
    request: { url: 'https://site.test/path' },
    authChallenge: { source: 'Server', scheme: 'basic', origin: 'https://site.test' } };
  for (const change of [{ frameId: 'child' }, { resourceType: 'XHR' },
    { authChallenge: { ...ask.authChallenge, source: 'Proxy' } },
    { authChallenge: { ...ask.authChallenge, scheme: 'digest' } },
    { request: { url: 'https://site.test:8443' } }]) client.emit('Fetch.authRequired', { ...ask, ...change });
  assert.equal(bar.hasDialog, false);
  client.emit('Fetch.authRequired', ask);
  assert.doesNotMatch(output, /User >/);
  bar.setActive(true);
  assert.match(output, /site.test  User >/);
  input('user\rnot-printed');
  bar.setActive(false);
  assert.equal(bar.hasDialog, false);
  assert.deepEqual(events.filter(e => e.authChallengeResponse).map(e => e.authChallengeResponse.response),
    ['Default', 'Default', 'Default', 'Default', 'CancelAuth', 'CancelAuth']);
  assert.doesNotMatch(output, /not-printed/);
}));

test('Basic auth checks terminal width before accepting Enter during resize', () => terminal(async () => {
  const { client, events, bar } = tab();
  await bar.enableAuth();
  client.emit('Fetch.authRequired', {
    requestId: 'resize', resourceType: 'Document', frameId: 'main',
    request: { url: 'https://site.test/' },
    authChallenge: { source: 'Server', scheme: 'basic', origin: 'https://site.test' },
  });
  input('user\rtest');
  process.stdout.columns = 12;
  input('\r');
  assert.equal(events.some(e => e.authChallengeResponse), false);
  assert.match(output, /Resize/);
  process.stdout.columns = 80;
  bar.render();
  input('\r');
  assert.deepEqual(events.at(-1).authChallengeResponse,
    { response: 'ProvideCredentials', username: 'user', password: 'test' });
}));

test('certificate errors belong to the failed document, never to editable URLs or subframes', () => terminal(async () => {
  const { client, bar } = tab();
  const url = 'https://untrusted.test/';
  const frame = { id:'main', url:'chrome-error://chromewebdata/', unreachableUrl:url };
  const failed = { frame, certificateError:'ERR_CERT_DATE_INVALID' };
  client.emit('Page.frameNavigated', { ...failed, frame:{ ...frame, parentId:'main', id:'child' } });
  assert.doesNotMatch(bar._displayLine(80), /ERR_CERT/);
  client.emit('Page.frameNavigated', failed);
  assert.ok(bar._displayLine(80).includes('ERR_CERT_DATE_INVALID  ' + url));
  assert.doesNotMatch(bar._displayLine(80), /!/);
  client.emit('Page.frameStoppedLoading', { frameId:'main' });
  const plain = cols => bar._displayLine(cols).replace(/\x1b\[[\d;]*m/g, '');
  assert.equal(plain(10), ' ! ERR_CER');
  assert.equal(plain(2), '  ');
  bar.setStatus('Copied');
  assert.doesNotMatch(plain(80), /!/);
  bar.clearStatus();
  assert.equal(plain(3), ' ! ');
  input('\x1bl'); await turn();
  assert.equal(bar.text, url);
  input('\x03'); await turn();
  assert.match(bar._displayLine(80), /ERR_CERT_DATE_INVALID/);
  client.emit('Page.frameNavigated', { frame });
  assert.match(bar._displayLine(80), /Load failed/);
  client.emit('Page.frameNavigated', { frame:{ id:'main', url } });
  assert.doesNotMatch(bar._displayLine(80), /ERR_CERT|Load failed|!/);
}));

test('navigation errors match only the failed loader across both CDP sockets', () => terminal(async () => {
  const { client, bar, events } = tab({}, method => method === 'Page.navigate'
    ? { loaderId: 'typed', errorText: 'net::ERR_NAME_NOT_RESOLVED' } : {});
  await bar.enableAuth();
  const url = 'http://missing.invalid/';
  const commit = loaderId => client.emit('Page.frameNavigated', {
    frame: { id:'main', loaderId, url:'chrome-error://chromewebdata/', unreachableUrl:url },
  });
  const fail = (requestId, extra) => client.emit('Network.loadingFailed',
    { requestId, type:'Document', errorText:'net::ERR_CONNECTION_REFUSED', ...extra });
  const paused = frameId => client.emit('Fetch.requestPaused', { resourceType:'Document', frameId, requestId:'1' });
  paused('subframe');
  assert.ok(!events.some(e => e.method === 'Network.enable'));
  paused('main');
  assert.deepEqual(events.slice(-2).map(e => e.method), ['Network.enable','Fetch.continueRequest']);
  client.emit('Network.responseReceived', { type:'Document', frameId:'main' });
  assert.equal(events.at(-1).method, 'Network.disable');
  await bar.navigateTo(url);
  commit('typed');
  assert.match(bar._displayLine(80), /ERR_NAME_NOT_RESOLVED/);
  fail('earlier');
  commit('later');
  fail('later', { canceled:true });
  fail('later', { errorText:'net::ERR_ABORTED' });
  fail('later', { type:'Image' });
  fail('later', { errorText:'net::ERR_BAD\x1b[2J' });
  assert.match(bar._displayLine(80), /Load failed/);
  fail('later');
  assert.match(bar._displayLine(80), /ERR_CONNECTION_REFUSED/);
  fail('link');
  commit('link');
  assert.match(bar._displayLine(80), /ERR_CONNECTION_REFUSED/);
  client.emit('Page.frameNavigated', { frame:{ id:'main', url } });
  fail('link');
  assert.doesNotMatch(bar._displayLine(80), /ERR_|Load failed/);
}));

test('a late Network.enable rejection cannot stop a newer navigation', () => terminal(async () => {
  let rejectFirst;
  const { client, events, bar } = tab({}, method => {
    if (method === 'Network.enable' && !rejectFirst)
      return new Promise((_, reject) => { rejectFirst = reject; });
    return {};
  });
  await bar.enableAuth();
  const pause = requestId => client.emit('Fetch.requestPaused', { frameId:'main', resourceType:'Document', requestId });
  const count = method => events.filter(e => e.method === method).length;
  pause('first');
  assert.equal(count('Fetch.continueRequest'), 1);
  client.emit('Page.frameStoppedLoading', { frameId:'main' });
  pause('second');
  assert.equal(count('Fetch.continueRequest'), 2);
  rejectFirst(new Error('CDP timeout'));
  await turn();
  assert.equal(count('Network.disable'), 1);
  client.emit('Network.responseReceived', { type:'Document', frameId:'main' });
  assert.equal(count('Network.disable'), 2);
}));

test('only /reload! bypasses the cache', () => terminal(async () => {
  const { events } = tab();
  for (const command of ['/reload', '/reload!']) {
    input('\x1bl' + command + '\r');
    await turn();
  }
  assert.deepEqual(events.filter(e => e.method === 'Page.reload'),
    [{ method:'Page.reload' }, { method:'Page.reload', ignoreCache:true }]);
}));

test('the page IME position respects zoom, inactive tabs and address editing', () => terminal(async () => {
  const { bar } = tab();
  const background = tab().bar;
  background.setActive(false);
  bar.setPageCaret([80, 60]);
  assert.ok(output.endsWith('\x1b[5;9H'));
  output = '';
  background.setPageCaret([100, 100]);
  assert.equal(output, '');
  bar.startEditing();
  assert.ok(output.endsWith('\x1b[1;4H'));
  output = '';
  bar.updateCellSize(10, 20, 2);
  assert.equal(output, '');
  bar.cancelEditing();
  assert.ok(output.endsWith('\x1b[8;17H'));
}));

test('late split terminal foreground replies never reach page text', () => terminal(async () => {
  const { text } = tab();
  input('\x1b]10;rgb:ffff/');
  input('eeee/dddd\x1b');
  input('\\日本語');
  await turn();
  assert.equal(text(), '日本語');
}));

test('a late image layer reply after an expired introducer stays out of page text', () => terminal(async () => {
  const { text } = tab();
  for (const keys of ['z=-1073741826,e=T,', 'e=T,z=-1073741826,']) {
    input('\x1b_');
    await wait(80);
    input('G' + keys);
    input('i=510554;OK\x1b\\typed');
    await turn();
  }
  assert.equal(text(), 'typedtyped');
}));

test('vertical wheel releases do not add line ticks or erase a short reversal', () => terminal(async () => {
  const { events, bar } = tab({ lineScroll: true });
  const up = '\x1b[<64;5;6M', down = '\x1b[<65;5;6M';
  const release = '\x1b[<65;5;6m';
  input(down + release);
  await turn();
  bar.ready(false);
  input(up + release);
  bar.ready();
  await turn();
  input(release);
  await turn();
  assert.deepEqual(events.filter(e => e.type === 'mouseWheel').map(e => e.deltaY), [20, -20]);
}));

test('pending page searches cannot change a replacement document or a newer search', () => terminal(async () => {
  bindings['alt+s'] = 'search';
  const origins = [], queries = [];
  const { client, bar } = tab({}, (_, params) => {
    const source = params.expression;
    if (!source?.includes('function findInPage')) return {};
    if (source.endsWith(')(null)')) return new Promise(resolve => origins.push(resolve));
    queries.push(source.slice(source.lastIndexOf(')(') + 2, -1));
    return { result: { value: true } };
  });
  const start = async () => {
    bar.receive('\x1bs');
    await turn();
    bar.receive('x');
    await turn();
    assert.ok(bar.search);
  };
  const resolve = async () => {
    origins.shift()({ result: { value: [0, 100] } });
    await turn();
  };
  await start();
  client.emit('Page.frameNavigated', { frame: { id: 'main', url: 'https://next.test/' } });
  await resolve();
  assert.deepEqual(queries, []);
  await start();
  client.emit('Page.documentOpened', { frame: { id: 'main' } });
  await resolve();
  assert.equal(bar.search, null);
  assert.deepEqual(queries, []);
  await start();
  bar.receive('\x07');
  await turn();
  await start();
  await resolve();
  assert.deepEqual(queries, []);
  bar.receive('\r');
  await turn();
  await resolve();
  assert.deepEqual(queries, ['"x",0']);
  await start();
  bar.receive('\x07');
  await turn();
  await resolve();
  assert.deepEqual(queries, ['"x",0', 'null,0,[0,100]']);
}));

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dispatchKey, cellToPixel, imagesUseGridMargin, pixelToViewport, setImageShift } from '../lib/input.js';
import { toURL } from '../lib/urlbar.js';
import { HistorySwipe, WheelAxis } from '../lib/swipe.js';

test('one text keyDown keeps repeats, private function characters and longer commits distinct', async () => {
  const calls = [];
  const client = { send(method, params) { calls.push([params.type ?? method, params.text, !!params.autoRepeat]); } };
  const key = { key: 'a', code: 'KeyA', keyCode: 65 };
  for (const text of ['a', '\uf701', '日本語', '😀']) await dispatchKey(client, { ...key, text }, 2);
  assert.deepEqual(calls, [
    ['keyDown', 'a', true],
    ['rawKeyDown', undefined, true], ['char', '\uf701', true],
    ['rawKeyDown', undefined, true], ['Input.insertText', '日本語', false],
    ['rawKeyDown', undefined, true], ['Input.insertText', '😀', false],
  ]);
});

test('a wheel gesture keeps its main axis and drops stray off-axis reports', () => {
  const axis = new WheelAxis();
  // Vertical trackpad scroll with sideways reports interleaved (WezTerm, Ghostty)
  assert.equal(axis.accept(false, 0), true);
  assert.equal(axis.accept(true, 16), false, 'a tie keeps the axis that came first');
  assert.equal(axis.accept(false, 32), true);
  assert.equal(axis.accept(false, 48), true);
  assert.equal(axis.accept(true, 64), false);
  // A pause starts a new gesture, which may be horizontal
  assert.equal(axis.accept(true, 400), true);
  assert.equal(axis.accept(false, 416), false);
  assert.equal(axis.accept(true, 432), true);
  // Sustained movement on the other axis takes over within the gesture
  for (let t = 448; t < 600; t += 16) axis.accept(false, t);
  assert.equal(axis.accept(false, 600), true);
  assert.equal(axis.accept(true, 616), false);
  // A long scroll does not lock out a turn: recent reports decide
  let t = 1000;
  for (let i = 0; i < 300; i++) axis.accept(false, t += 4);
  const turned = [0, 1, 2, 3, 4].map(() => axis.accept(true, t += 4));
  assert.deepEqual(turned, [false, false, false, false, true]);
});

test('a horizontal gesture counts consecutive edge reports and latches through momentum', () => {
  const swipe = new HistorySwipe();
  function scroll(time, direction, count, atEdge = true, area = 'page') {
    swipe.update(time, direction, area);
    return swipe.accumulate(atEdge, count);
  }
  assert.equal(scroll(0, -1, 3), false);
  assert.equal(scroll(30, -1, 2, false), false, 'the page consumed the wheel');
  assert.equal(scroll(60, -1, 3), false);
  assert.equal(scroll(90, 1, 2), false, 'direction change');
  assert.equal(scroll(120, 1, 2, true, 'bar'), false, 'area change');
  assert.equal(scroll(150, 1, 2, true, 'bar'), true);
  swipe.navigated = true;
  assert.equal(scroll(220, -1, 8), false, 'rebound after navigation');
  swipe.update(600, 0, 'page');
  assert.equal(scroll(620, -1, 8), false, 'diagonal scroll');
  assert.equal(scroll(1000, -1, 4), true, 'new gesture');
});

test('terminal cells map to CSS coordinates before and after a font-size change', () => {
  assert.deepEqual(cellToPixel(26, 12, 10, 20, 1.25), { x: 204, y: 168 });
  assert.deepEqual(cellToPixel(26, 12, 16, 32, 2), { x: 204, y: 168 });
  assert.deepEqual(pixelToViewport(403, 354, 30, 2), { x: 201.5, y: 162 });
  assert.deepEqual(pixelToViewport(409, 354, 30, 2), { x: 204.5, y: 162 });
});

test('iTerm2 includes the grid margin when placing images from 3.7.10 onward', () => {
  for (const version of ['iTerm2 3.7.9', 'iTerm2 3.6.12', 'other 3.7.10', undefined]) {
    assert.equal(imagesUseGridMargin(version), false);
  }
  for (const version of ['iTerm2 3.7.10', 'iTerm2 3.8.0', 'iTerm2 4.0.0']) {
    assert.equal(imagesUseGridMargin(version), true);
  }
  assert.equal(cellToPixel(26, 12, 20, 44, 2.5).x, 204);
  // Older versions draw the image 10 device px left of this text grid.
  setImageShift(10);
  try { assert.deepEqual(cellToPixel(26, 12, 20, 44, 2.5), { x: 208, y: 184.8 }); }
  finally { setImageShift(0); }
});

test('local addresses use HTTP while host ports and explicit schemes are preserved', () => {
  assert.equal(toURL('localhost:3000/path'), 'http://localhost:3000/path');
  assert.equal(toURL('127.0.0.1:8080'), 'http://127.0.0.1:8080');
  assert.equal(toURL('[2001:db8::1]:8080/'), 'http://[2001:db8::1]:8080/');
  assert.equal(toURL('日本語.jp'), 'https://日本語.jp');
  assert.match(toURL('999.999.999.999'), /999\.999\.999\.999$/);
  assert.ok(!toURL('999.999.999.999').startsWith('http://999'));
  assert.equal(toURL('[::1]:9000'), 'http://[::1]:9000');
  assert.equal(toURL('example.com:8080/path'), 'https://example.com:8080/path');
  assert.equal(toURL('https://example.com'), 'https://example.com');
  assert.equal(toURL('file:///tmp/page.html'), 'file:///tmp/page.html');
});

test('hover tracking does not depend on terminal identity or tmux', () => {
  const source = `
    import assert from 'node:assert/strict';
    import { enableMouse, mouseMode } from ${JSON.stringify(new URL('../lib/input.js', import.meta.url).href)};
    let output = '';
    process.stdout.write = value => { output += value; return true; };
    enableMouse();
    assert.equal(mouseMode, 1003);
    assert.ok(output.includes('\\x1b[?1003h'));
    assert.ok(output.includes('\\x1b[?1006h'));
    assert.ok(!output.includes('\\x1b[?1000h'));
  `;
  for (const [terminal, tmux] of [['ghostty', ''], ['kitty', ''], ['bcon', ''], ['', ''], ['ghostty', 'test']]) {
    execFileSync(process.execPath, ['--input-type=module', '-e', source], {
      timeout: 5000, stdio: 'pipe', env: { ...process.env, TERM_PROGRAM: terminal, TMUX: tmux },
    });
  }
});

test('pixel reports follow the immediate terminal mode reply outside tmux', () => {
  const source = `
    import assert from 'node:assert/strict';
    import { enableMouse, disableMouse, mouseFormat } from './lib/input.js';
    import { readPixelMouseReply } from './lib/terminal-input.js';
    let output = '';
    process.stdout.write = value => { output += value; return true; };
    for (const status of [0, 1, 2, 3, 4]) {
      const reply = '\\x1b[?1016;' + status + '$y';
      const before = mouseFormat();
      readPixelMouseReply(reply.slice(0, -1));
      assert.equal(mouseFormat(), before);
      readPixelMouseReply('\\x1b[?1006;2$y' + reply + '\\x1b[?62;c');
      const pixels = !process.env.TMUX && [1, 2, 3].includes(status);
      assert.equal(mouseFormat(), pixels ? 'pixels' : 'cells');
      output = '';
      enableMouse();
      disableMouse();
      assert.equal(output.includes('\\x1b[?1016h'), pixels);
      assert.equal(output.includes('\\x1b[?1016l'), pixels);
    }
  `;
  for (const TMUX of ['', 'test']) {
    execFileSync(process.execPath, ['--input-type=module', '-e', source], {
      timeout: 5000, env: { ...process.env, TERM_PROGRAM: '', TMUX },
    });
  }
});

test('input preserves button holds, short drags, event ordering, and address-bar editing', () => {
  // Isolate process.stdin and timer state in a child, feeding real SGR/key chunks.
  const source = `
    import assert from 'node:assert/strict';
    import { EventEmitter } from 'node:events';
    import { setImmediate as turn } from 'node:timers/promises';
    import { startInputHandling } from ${JSON.stringify(new URL('../lib/input.js', import.meta.url).href)};
    process.stdout.write = () => true;
    process.stdin.setRawMode = () => {};
    const client = new EventEmitter();
    const events = [], navigations = [];
    let finishPress;
    client.send = async (method, params) => {
      if (method === 'Page.getNavigationHistory') return { entries: [], currentIndex: 0 };
      if (method === 'Page.navigate') navigations.push(params.url);
      if (method === 'Input.dispatchMouseEvent') {
        events.push(params);
        if (params.type === 'mousePressed') await new Promise(r => finishPress = r);
      }
      return {};
    };
    const paused = [];
    const bar = startInputHandling(client, 10, 20, 1.25, {'alt+l':'url_bar'}, p => paused.push(p), () => {});
    const input = str => process.stdin.emit('data', Buffer.from(str));
    input('\\x1b[<0;20;10M');
    await turn();
    assert.deepEqual(events.map(e=>e.type), ['mousePressed']);
    input('\\x1b[<32;21;10M');
    input('\\x1b[<0;21;10m');
    await turn();
    assert.equal(events.length, 1);
    finishPress();
    await turn();
    assert.deepEqual(events.map(e=>e.type), ['mousePressed','mouseMoved','mouseReleased']);
    assert.equal(events[1].x - events[0].x, 8);
    assert.equal(events[1].buttons, 1);
    assert.equal(events[2].buttons, 0);
    assert.equal(events[2].clickCount, 1);
    input('\\x1bl');
    await turn();
    assert.equal(bar.editing, true);
    input('localhost:3000');
    input('\\r');
    await turn();
    assert.equal(bar.editing, false);
    assert.deepEqual(navigations, ['http://localhost:3000']);
    assert.equal(paused.at(-1), false);
    client.emit('Page.frameNavigated', { frame: { id: 'main', url: 'http://localhost:3000/first' } });
    client.emit('Page.navigatedWithinDocument', { frameId: 'main', url: 'http://localhost:3000/docs?private=1' });
    client.emit('Page.frameNavigated', { frame: { parentId: 'main', url: 'http://localhost:3000/different' } });
    input('\\x1bl');
    await turn();
    input('localhost:3000/d');
    input('\\x1b[C');
    await turn();
    assert.equal(bar.text, 'http://localhost:3000/docs');
    assert.equal(navigations.length, 1);
    input('\\r');
    await turn();
    assert.equal(navigations.at(-1), 'http://localhost:3000/docs');
    process.exit(0);
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', source], { timeout: 5000, stdio: 'pipe' });
});

test('stop restores the committed URL and crash recovery waits for an explicit reload', () => {
  const source = `
    import assert from 'node:assert/strict';
    import { EventEmitter } from 'node:events';
    import { setImmediate as turn } from 'node:timers/promises';
    import { startInputHandling } from ${JSON.stringify(new URL('../lib/input.js', import.meta.url).href)};
    process.stdout.write = () => true;
    process.stdin.setRawMode = () => {};
    const client = new EventEmitter();
    const calls = [];
    client.send = async method => { calls.push(method); return { entries: [] }; };
    const bar = startInputHandling(client, 10, 20, 1, {'alt+l':'url_bar'}, () => {}, () => {});
    async function command(text) {
      process.stdin.emit('data', Buffer.from('\\x1bl'));
      await turn();
      process.stdin.emit('data', Buffer.from(text + '\\r'));
      await turn();
    }
    const frame = { id: 'main', url: 'https://example.org/' };
    client.emit('Page.frameNavigated', { frame });
    await command('/stop');
    assert.ok(calls.includes('Page.stopLoading'));
    assert.equal(bar.loading, false);
    assert.equal(bar.currentUrl, frame.url);
    client.emit('Inspector.targetCrashed');
    assert.match(bar._status, /crashed/);
    assert.ok(!calls.includes('Page.reload'));
    await command('/reload');
    assert.equal(calls.at(-1), 'Page.reload');
    client.emit('Page.frameNavigated', { frame });
    assert.equal(bar._status, null);
    process.exit(0);
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', source], { timeout: 5000, stdio: 'pipe' });
});

test('same-document navigation during dragOver cancels file delivery', () => {
  const source = `
    import assert from 'node:assert/strict';
    import { EventEmitter } from 'node:events';
    import { setImmediate as turn } from 'node:timers/promises';
    import { startInputHandling } from ${JSON.stringify(new URL('../lib/input.js', import.meta.url).href)};
    process.stdout.write = () => true;
    process.stdin.setRawMode = () => {};
    const client = new EventEmitter();
    const events = [];
    client.send = async (method, params) => {
      if (method === 'DOM.getNodeForLocation') return { backendNodeId: 42 };
      if (method === 'Input.dispatchDragEvent') {
        events.push(params.type);
        if (params.type === 'dragOver') client.emit('Page.navigatedWithinDocument', {
          frameId: 'main', url: 'https://example.org/other',
        });
      }
      if (method === 'Input.cancelDragging') events.push('cancel');
      return { entries: [] };
    };
    const bar = startInputHandling(client, 10, 20, 1, {'alt+l':'url_bar'}, () => {}, () => {});
    client.emit('Page.frameNavigated', { frame: { id: 'main', url: 'https://example.org/' } });
    for (const chunk of ['\\x1bl', '/drop\\r', '\\x1b[<0;20;10M', '\\x1b[<0;20;10m', 'README.md\\r']) {
      for (const token of chunk.startsWith('\\x1b') ? [chunk] : [...chunk]) bar.receive(token);
      await turn();
    }
    for (let i = 0; i < 100 && !events.includes('cancel'); i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(events, ['dragEnter', 'dragOver', 'cancel']);
    process.exit(0);
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', source], { timeout: 5000, stdio: 'pipe' });
});

test('an unavailable /drop still redraws the page after address editing', () => {
  const source = `
    import assert from 'node:assert/strict';
    import { EventEmitter } from 'node:events';
    import { setImmediate as turn } from 'node:timers/promises';
    import { startInputHandling } from ${JSON.stringify(new URL('../lib/input.js', import.meta.url).href)};
    process.stdout.write = () => true;
    process.stdin.setRawMode = () => {};
    const client = new EventEmitter();
    client.send = async () => ({ entries: [] });
    const redraws = [];
    const bar = startInputHandling(client, 10, 20, 1, {'alt+l':'url_bar'}, () => {}, options => { if (options?.redraw) redraws.push(bar._status); });
    client.emit('Page.frameNavigated', { frame: { id: 'main', url: 'https://example.org/' } });
    // The page button is still held when the command is confirmed.
    for (const token of ['\\x1b[<0;20;10M', '\\x1bl', ...'/drop', '\\r']) { bar.receive(token); await turn(); }
    await turn();
    assert.deepEqual(redraws, [null]);
    bar.receive('\\x1b[<0;20;10m'); await turn();
    for (const token of ['\\x1bl', ...'/drop', '\\r']) { bar.receive(token); await turn(); }
    await turn();
    assert.equal(redraws.length, 2);
    assert.match(redraws[1], /drop target/);
    process.exit(0);
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', source], { timeout: 5000, stdio: 'pipe' });
});

test('page dialogs can be read and answered while page input is blocked', () => {
  const source = `
    import assert from 'node:assert/strict';
    import { EventEmitter } from 'node:events';
    import { setImmediate as turn, setTimeout as delay } from 'node:timers/promises';
    import { startInputHandling } from ${JSON.stringify(new URL('../lib/input.js', import.meta.url).href)};
    let output = '';
    process.stdout.write = value => { output += value; return true; };
    process.stdin.setRawMode = () => {};
    const client = new EventEmitter();
    const answers = [], pageText = [], mouse = [];
    let releasePress;
    client.send = async (method, params) => {
      if (method === 'Page.getNavigationHistory') return { entries: [], currentIndex: 0 };
      if (method === 'Input.dispatchMouseEvent') {
        mouse.push(params);
        if (params.type === 'mousePressed') await new Promise(resolve => { releasePress = resolve; });
      }
      if (method === 'Input.insertText') pageText.push(params.text);
      if (method === 'Page.handleJavaScriptDialog') {
        answers.push(params.accept);
        client.emit('Page.javascriptDialogClosed');
        releasePress();
      }
      return {};
    };
    const bar = startInputHandling(client, 10, 20, 1, {}, () => {}, () => {});
    bar.setUrl('https://example.com/');
    const input = str => process.stdin.emit('data', Buffer.from(str));
    for (const [key, accept] of [['\\x1b', false], ['\\r', true]]) {
      releasePress = undefined;
      mouse.length = 0;
      const up = '\\x1b[<0;12;6m';
      // One release is already queued, the other arrives while the dialog is visible.
      input('\\x1b[<0;10;5M' + (accept ? '' : up));
      await turn();
      assert.equal(typeof releasePress, 'function');
      if (accept) releasePress(); // Also cover dialogs with no blocked CDP command.
      output = '';
      client.emit('Page.javascriptDialogOpening', {
        type: 'confirm', message: 'Continue?\\n\\tCheck this \\x1b[2J',
      });
      assert.match(output, /\\[Enter\\] \\[Esc\\]  Continue\\? Check this/);
      assert.ok(!output.includes('\\x1b[2J'), 'terminal escape must be stripped');
      if (accept) input(up);
      input('\\x1b[<2;4;3M\\x1b[<2;4;3m\\x1b[<0;4;3M\\x1b[<0;4;3m');
      await turn();
      assert.deepEqual(mouse.map(e => e.type), ['mousePressed']);
      input('ignored');
      input(key);
      await delay(80);
      assert.equal(answers.at(-1), accept);
      assert.deepEqual(mouse.map(e => [e.type, e.button, e.buttons]), [
        ['mousePressed', 'left', 1], ['mouseReleased', 'left', 0],
      ]);
      assert.ok(mouse[1].x > mouse[0].x && mouse[1].y > mouse[0].y);
      assert.match(output, /https:\\/\\/example\\.com\\//);
    }
    assert.deepEqual(answers, [false, true]);
    for (const key of ['\\r', '\\x1b']) {
      input('\\x1b[<0;10;5M');
      await turn();
      output = '';
      client.emit('Page.javascriptDialogOpening', { type: 'alert', message: 'はじめ' + '本文'.repeat(42) + 'おわり' });
      assert.match(output, /\\[Enter\\/Esc\\]  1\\/\\d+ → +はじめ/);
      assert.ok(!output.includes('おわり'));
      input('\\x1b[<0;5;1M\\x1b[<0;5;1m');
      output = '';
      input('\\x1b[C');
      assert.match(output, /\\[Enter\\/Esc\\]/);
      assert.ok(!output.includes('はじめ'));
      output = '';
      input('\\x1b[4~');
      assert.match(output, /おわり/);
      input(key);
      await delay(80);
      assert.match(output, /https:\\/\\/example\\.com\\//);
    }
    assert.deepEqual(answers, [false, true, true, true]);
    const report = (col, edge, button = 0) => '\\x1b[<' + button + ';' + col + ';1' + edge;
    for (const [type, col, accept] of [['alert', 5, true], ['confirm', 6, true], ['confirm', 13, false]]) {
      mouse.length = 0;
      const before = answers.length;
      input('\\x1b[<0;10;5M');
      await turn();
      client.emit('Page.javascriptDialogOpening', { type, message: 'Continue?' });
      input(report(col, 'm')); // Release the opening page press over the label.
      input(report(col, 'M', 2) + report(col, 'm', 2));
      input(report(col, 'M') + report(40, 'm')); // Drag off the button.
      assert.equal(answers.length, before);
      input(report(col, 'M') + report(col, 'm'));
      await turn();
      assert.deepEqual(answers.slice(before), [accept]);
      assert.deepEqual(mouse.map(e => e.type), ['mousePressed', 'mouseReleased']);
    }
    assert.deepEqual(pageText, []);
    input('allowed');
    await turn();
    assert.deepEqual(pageText, ['allowed']);
    process.exit(0);
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', source], { timeout: 5000, stdio: 'pipe' });
});

for (const terminal of ['ghostty', 'kitty']) {
  test(`address editing preserves URLs and searches with split keys and scrolled clicks (${terminal})`, () => {
    const source = `
      import assert from 'node:assert/strict';
      import { EventEmitter } from 'node:events';
      import { setImmediate as turn } from 'node:timers/promises';
      import { startInputHandling } from ${JSON.stringify(new URL('../lib/input.js', import.meta.url).href)};
      import { loadConfig } from ${JSON.stringify(new URL('../lib/config.js', import.meta.url).href)};
      process.stdout.write = () => true;
      process.stdout.columns = 24;
      process.stdin.setRawMode = () => {};
      const client = new EventEmitter(), events = [];
      client.send = async (method, params) => {
        if (method === 'Page.getNavigationHistory') return { entries: [], currentIndex: 0 };
        events.push({ method, ...params });
        return {};
      };
      const bar = startInputHandling(client, 10, 20, 1, {'alt+l':'url_bar'}, () => {}, () => {});
      const url = 'https://example.com/abcdefghijklmnopqrstuvwxyz0123456789';
      bar.setUrl(url);
      const input = str => process.stdin.emit('data', Buffer.from(str));
      input('\\x1bl');
      await turn();
      assert.equal(bar.editing, true);
      const keys = [
        ['\\x1b[H', '\\x1b[F'], ['\\x1bOH', '\\x1bOF'],
        ['\\x1b[1~', '\\x1b[4~'], ['\\x1b[7~', '\\x1b[8~'],
      ];
      for (const [home, end] of keys) {
        for (const [key, cursor] of [[home, 0], [end, url.length]]) {
          input(key.slice(0, -1));
          await turn();
          input(key.slice(-1));
          await turn();
          assert.equal(bar.cursor, cursor);
          assert.equal(bar.text, url);
        }
      }
      const pixels = process.env.TERM_PROGRAM === 'ghostty';
      for (const [width, height] of [[10, 20], [16, 32]]) {
        bar.updateCellSize(width, height, 2);
        input('\\x1b[F');
        await turn();
        const x = pixels ? 6 * width : 6;
        const y = pixels ? height - 1 : 1;
        input('\\x1b[<0;' + x + ';' + y + 'M\\x1b[<0;' + x + ';' + y + 'm');
        await turn();
        assert.equal(bar.cursor, url.length - 18);
        assert.equal(bar.selectAll, false);
        assert.deepEqual(events, [], 'address clicks must not reach the page');
      }
      input('X');
      input('\\r');
      await turn();
      assert.equal(bar.editing, false);
      assert.deepEqual(events, [{ method: 'Page.navigate', url: url.slice(0, -18) + 'X' + url.slice(-18) }]);

      loadConfig().searchUrl = 'https://search.example/?q=';
      input('\\x1bl');
      await turn();
      const query = '東京の喫茶店 静かで仕事ができるお店';
      bar.insertText(query);
      input('\\x1b[H');
      input('おすすめ ');
      input('\\x1b[C');
      input('\\x1b[C');
      input('駅周辺');
      input('\\x1b[F');
      input(' & 営業中？');
      input('\\r');
      await turn();
      const edited = 'おすすめ 東京駅周辺の喫茶店 静かで仕事ができるお店 & 営業中？';
      assert.equal(bar.editing, false);
      assert.equal(bar.text, edited);
      assert.deepEqual(events.at(-1), {
        method: 'Page.navigate', url: 'https://search.example/?q=' + encodeURIComponent(edited),
      });
      process.exit(0);
    `;
    execFileSync(process.execPath, ['--input-type=module', '-e', source], {
      timeout: 5000, stdio: 'pipe', env: { ...process.env, TERM_PROGRAM: terminal, TMUX: '' },
    });
  });
}

test('hover capture follows mouse dispatch after a font-size change', () => {
  const source = `
    import assert from 'node:assert/strict';
    import { EventEmitter } from 'node:events';
    import { setTimeout as delay } from 'node:timers/promises';
    import { enableMouse, startInputHandling } from ${JSON.stringify(new URL('../lib/input.js', import.meta.url).href)};
    let output = '';
    process.stdout.write = value => { output += value; return true; };
    process.stdin.setRawMode = () => {};
    enableMouse();
    assert.ok(output.includes('\\x1b[?1003h'));
    assert.ok(output.includes('\\x1b[?1006h'));
    assert.ok(output.includes('\\x1b[?1016h'));
    assert.ok(!output.includes('\\x1b[?1000h'));
    const client = new EventEmitter();
    const events = [];
    let releaseMotion;
    client.send = async (method, params) => {
      if (method === 'Page.getNavigationHistory') return { entries: [], currentIndex: 0 };
      if (method === 'Input.dispatchMouseEvent') {
        events.push(params);
        if (params.type === 'mouseMoved') await new Promise(resolve => { releaseMotion = resolve; });
      }
      return {};
    };
    const bar = startInputHandling(client, 10, 20, 1.25, {}, () => {}, () => events.push({ type: 'capture' }));
    const input = str => process.stdin.emit('data', Buffer.from(str));
    input('\\x1b[<35;250;230M');
    for (let i = 0; i < 100 && events.length === 0; i++) await delay(5);
    assert.deepEqual([events[0].x, events[0].y], [200, 168]);
    bar.updateCellSize(16, 30, 2);
    releaseMotion();
    await delay(100);
    assert.deepEqual(events.map(e => e.type), ['mouseMoved']);
    input('\\x1b[<39;403;354M');
    for (let i = 0; i < 100 && events.length < 2; i++) await delay(5);
    assert.deepEqual(events.map(e => e.type), ['mouseMoved', 'mouseMoved']);
    assert.deepEqual([events[1].x, events[1].y], [201.5, 162]);
    releaseMotion();
    for (let i = 0; i < 100 && events.length < 3; i++) await delay(5);
    assert.deepEqual(events.map(e => e.type), ['mouseMoved', 'mouseMoved', 'capture']);
    input('\\x1b[<0;403;15M');
    for (let i = 0; i < 100 && !bar.editing; i++) await delay(5);
    assert.equal(bar.editing, true);
    process.exit(0);
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', source], {
    timeout: 5000, stdio: 'pipe', env: { ...process.env, TERM_PROGRAM: 'ghostty', TMUX: '' },
  });
});

test('short pixel motion coalesces captures and refreshes the final position', () => {
  const source = `
    import assert from 'node:assert/strict';
    import { EventEmitter } from 'node:events';
    import { setImmediate as turn } from 'node:timers/promises';
    import { mock } from 'node:test';
    import { enableTimers } from ${JSON.stringify(new URL('../scripts/mock-timers.mjs', import.meta.url).href)};
    enableTimers(mock, { apis: ['Date', 'setTimeout'], now: 1000 });
    import { startInputHandling } from ${JSON.stringify(new URL('../lib/input.js', import.meta.url).href)};
    process.stdout.write = () => true;
    process.stdin.setRawMode = () => {};
    const client = new EventEmitter();
    const moves = [];
    client.send = async (method, params) => {
      if (method === 'Page.getNavigationHistory') return { entries: [], currentIndex: 0 };
      if (method === 'Input.dispatchMouseEvent') moves.push(params);
      return {};
    };
    let captures = 0;
    startInputHandling(client, 16, 30, 2, {}, () => {}, () => { captures++; });
    for (let x = 400; x < 410; x++) {
      process.stdin.emit('data', Buffer.from('\\x1b[<35;' + x + ';354M'));
      await turn();
      mock.timers.tick(5);
    }
    mock.timers.tick(20);
    await turn();
    mock.timers.tick(200);
    assert.ok(captures > 0 && captures <= 2);
    assert.equal(moves.at(-1).x, 204.5);
    process.exit(0);
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', source], {
    timeout: 5000, stdio: 'pipe', env: { ...process.env, TERM_PROGRAM: 'ghostty', TMUX: '' },
  });
});

test('continuous pixel motion refreshes hover before the pointer stops', () => {
  const source = `
    import assert from 'node:assert/strict';
    import { EventEmitter } from 'node:events';
    import { setTimeout as delay } from 'node:timers/promises';
    import { startInputHandling } from ${JSON.stringify(new URL('../lib/input.js', import.meta.url).href)};
    process.stdout.write = () => true;
    process.stdin.setRawMode = () => {};
    const client = new EventEmitter();
    let lastPosition;
    client.send = async (method, params) => {
      if (method === 'Page.getNavigationHistory') return { entries: [], currentIndex: 0 };
      if (method === 'Input.dispatchMouseEvent') lastPosition = params.x;
      return {};
    };
    const captures = [];
    startInputHandling(client, 16, 30, 2, {}, () => {}, () => captures.push(lastPosition));
    for (let x = 400; x < 424; x++) {
      process.stdin.emit('data', Buffer.from('\\x1b[<35;' + x + ';354M'));
      await delay(20);
      if (x === 415) assert.ok(captures.length > 0, 'hover must refresh during movement');
    }
    await delay(140);
    assert.equal(captures.at(-1), 211.5);
    assert.ok(captures.length < 12, 'pixel reports must not each request a capture');
    process.exit(0);
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', source], {
    timeout: 5000, stdio: 'pipe', env: { ...process.env, TERM_PROGRAM: 'ghostty', TMUX: '' },
  });
});

test('a split final pixel report still sets the resting hover position', () => {
  const source = `
    import assert from 'node:assert/strict';
    import { EventEmitter } from 'node:events';
    import { setTimeout as delay } from 'node:timers/promises';
    import { startInputHandling } from ${JSON.stringify(new URL('../lib/input.js', import.meta.url).href)};
    process.stdout.write = () => true;
    process.stdin.setRawMode = () => {};
    const client = new EventEmitter();
    const moves = [];
    client.send = async (method, params) => {
      if (method === 'Page.getNavigationHistory') return { entries: [], currentIndex: 0 };
      if (method === 'Input.dispatchMouseEvent') moves.push(params);
      return {};
    };
    let captures = 0;
    startInputHandling(client, 16, 30, 2, {}, () => {}, () => { captures++; });
    process.stdin.emit('data', Buffer.from('\\x1b[<35;400;354M'));
    process.stdin.emit('data', Buffer.from('\\x1b[<35;408;'));
    process.stdin.emit('data', Buffer.from('354M'));
    await delay(200);
    assert.equal(moves.at(-1).x, 204);
    assert.ok(captures > 0 && captures <= 2);
    process.exit(0);
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', source], {
    timeout: 5000, stdio: 'pipe', env: { ...process.env, TERM_PROGRAM: 'ghostty', TMUX: '' },
  });
});

test('native motion reports update hover without inventing button presses', () => {
  const source = `
    import assert from 'node:assert/strict';
    import { EventEmitter } from 'node:events';
    import { setTimeout as delay } from 'node:timers/promises';
    import { startInputHandling } from ${JSON.stringify(new URL('../lib/input.js', import.meta.url).href)};
    process.stdout.write = () => true;
    process.stdin.setRawMode = () => {};
    const client = new EventEmitter();
    const events = [];
    client.send = async (method, params) => {
      if (method === 'Page.getNavigationHistory') return { entries: [], currentIndex: 0 };
      if (method === 'Input.dispatchMouseEvent') events.push(params);
      return {};
    };
    let captures = 0;
    const bar = startInputHandling(client, 19, 42, 2.375, {}, () => {}, () => { captures++; });
    const input = str => process.stdin.emit('data', Buffer.from(str));
    const waitFor = async length => {
      for (let i = 0; i < 100 && events.length < length; i++) await delay(5);
      assert.equal(events.length, length);
    };
    // These are the first two motion reports in the native Ghostty trace.
    input('\\x1b[<34;550;848M\\x1b[<34;546;848M');
    await waitFor(1);
    assert.deepEqual(events[0], { type: 'mouseMoved', x: 546 / 2.375, y: 806 / 2.375, button: 'none', clickCount: 0, buttons: 0 });
    await delay(200);
    assert.ok(captures > 0, 'native motion must refresh without keyboard input');
    for (const code of [32, 33, 35, 38, 42, 50]) {
      const length = events.length + 1;
      input('\\x1b[<' + code + ';310;495M');
      await waitFor(length);
      assert.equal(events.at(-1).button, 'none');
      assert.equal(events.at(-1).buttons, 0);
    }
    for (const [code, button, buttons] of [[0, 'left', 1], [1, 'middle', 4], [2, 'right', 2]]) {
      const start = events.length;
      input('\\x1b[<' + code + ';285;943M');
      input('\\x1b[<' + (code + 32) + ';310;943M');
      input('\\x1b[<' + code + ';310;943m');
      await waitFor(start + 3);
      assert.deepEqual(events.slice(start).map(e => [e.type, e.button, e.buttons]), [
        ['mousePressed', button, buttons], ['mouseMoved', button, buttons], ['mouseReleased', button, 0],
      ]);
      input('\\x1b[<34;310;495M');
      await waitFor(start + 4);
      assert.equal(events.at(-1).button, 'none');
      assert.equal(events.at(-1).buttons, 0);
    }
    bar.updateCellSize(12, 24, 1.5);
    const length = events.length + 1;
    input('\\x1b[<34;300;399M');
    await waitFor(length);
    assert.deepEqual([events.at(-1).x, events.at(-1).y], [200, 250]);
    process.exit(0);
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', source], {
    timeout: 5000, stdio: 'pipe', env: { ...process.env, TERM_PROGRAM: 'ghostty', TMUX: '' },
  });
});

for (const terminal of ['ghostty', 'kitty']) {
  test(`trackpad bursts stay bounded and preserve keys and button releases (${terminal})`, () => {
    const source = `
      import assert from 'node:assert/strict';
      import { EventEmitter } from 'node:events';
      import { setImmediate as turn, setTimeout as delay } from 'node:timers/promises';
      import { startInputHandling } from ${JSON.stringify(new URL('../lib/input.js', import.meta.url).href)};
      process.stdout.write = () => true;
      process.stdin.setRawMode = () => {};
      const client = new EventEmitter(), events = [];
      let blockedType = 'mouseWheel', release;
      client.send = async (method, params) => {
        if (method === 'Page.getNavigationHistory') return { entries: [], currentIndex: 0 };
        events.push({ method, ...params });
        if (params?.type === blockedType) {
          blockedType = null;
          await new Promise(r => release = r);
        }
        return {};
      };
      startInputHandling(client, 10, 20, 1.25, {'ctrl+q': 'quit'}, () => {}, () => {});
      const input = str => process.stdin.emit('data', Buffer.from(str));
      const down = '\\x1b[<65;30;30M', up = '\\x1b[<64;30;30M';
      input(down);
      await turn();
      for (let i = 0; i < 1000; i++) input(down + '\\x1b[<35;31;31M');
      input(up + 'hello' + '\\x1b[<0;30;30M\\x1b[<32;31;30M\\x1b[<0;31;30m');
      release();
      await turn();
      const wheels = events.filter(e => e.type === 'mouseWheel');
      assert.equal(wheels.length, 2, 'a blocked wheel must retain only one pending wheel');
      assert.equal(wheels.at(-1).deltaY, -100, 'reversing direction must replace pending forward scroll');
      assert.deepEqual(events.filter(e => e.type === 'mousePressed' || e.type === 'mouseReleased').map(e => e.type), ['mousePressed', 'mouseReleased']);
      assert.deepEqual(events.filter(e => e.method === 'Input.insertText').map(e => e.text), ['hello']);
      const textIndex = events.findIndex(e => e.method === 'Input.insertText');
      assert.ok(textIndex < events.findIndex(e => e.type === 'mousePressed'));

      // Reports that age behind a stalled press are discarded, but release survives.
      blockedType = 'mousePressed';
      input('\\x1b[<0;30;30M');
      await turn();
      input(down.repeat(100));
      input('\\x1b[<0;30;30m');
      await delay(180);
      release();
      await turn();
      assert.equal(events.filter(e => e.type === 'mouseWheel').length, 2);
      assert.equal(events.at(-1).type, 'mouseReleased');

      // Merge equal numeric coordinates and pixels in one cell, stopping at the next cell.
      const begin = events.length;
      input('\\x1b[<065;029;029M\\x1b[<65;29;29M' + down + '\\x1b[<65;31;30M');
      await turn();
      assert.deepEqual(events.slice(begin).filter(e => e.type === 'mouseWheel').map(e => e.deltaY),
        process.env.TERM_PROGRAM === 'ghostty' ? [300, 100] : [200, 100, 100]);

      // A quit key batched with a trackpad burst bypasses the blocked CDP command.
      blockedType = 'mouseWheel';
      input(down);
      await turn();
      let quit = false;
      process.on('SIGINT', () => quit = true);
      input(down.repeat(1000) + '\\x11');
      assert.equal(quit, true, 'quit must not wait for Chrome');
      release();
      process.exit(0);
    `;
    execFileSync(process.execPath, ['--input-type=module', '-e', source], {
      timeout: 5000, stdio: 'pipe', env: { ...process.env, TERM_PROGRAM: terminal, TMUX: '' },
    });
  });
}

for (const terminal of ['ghostty', 'kitty']) {
  test(`outside-grid clicks cannot trap input in address editing (${terminal})`, () => {
    const source = `
      import assert from 'node:assert/strict';
      import { EventEmitter } from 'node:events';
      import { setImmediate as turn, setTimeout as delay } from 'node:timers/promises';
      import { startInputHandling } from ${JSON.stringify(new URL('../lib/input.js', import.meta.url).href)};
      process.stdout.write = () => true;
      process.stdin.setRawMode = () => {};
      const client = new EventEmitter(), events = [], pauses = [];
      client.send = async (method, params) => {
        if (method === 'Page.getNavigationHistory') return { entries: [], currentIndex: 0 };
        events.push({ method, ...params });
        return {};
      };
      let captures = 0;
      const bar = startInputHandling(client, 16, 34, 2, {'alt+l':'url_bar'}, p => pauses.push(p), () => captures++);
      const input = str => process.stdin.emit('data', Buffer.from(str));
      // Replay the click that entered editing in the real Ghostty freeze trace.
      input('\\x1b[<35;525;-2M\\x1b[<35;525;-1M\\x1b[<0;525;-1M\\x1b[<0;525;-1m');
      await turn();
      assert.equal(bar.editing, false, 'a click above the terminal must not open its address bar');
      input('\\x1b[<0;-1;1M\\x1b[<0;-1;1m');
      await turn();
      assert.equal(bar.editing, false, 'a click left of the terminal must not open its address bar');
      assert.deepEqual(pauses, []);
      input('\\x1b[<0;525;254M\\x1b[<0;525;254m');
      await turn();
      assert.equal(events.at(-1).type, 'mouseReleased');

      // A legitimate address-bar click can be dismissed by clicking the page.
      input('\\x1b[<0;25;1M\\x1b[<0;25;1m');
      await turn();
      assert.equal(bar.editing, true);
      const presses = events.filter(e => e.type === 'mousePressed').length;
      input('\\x1b[<0;25;100M\\x1b[<0;25;100m');
      await turn();
      assert.equal(bar.editing, false);
      assert.equal(pauses.at(-1), false);
      assert.equal(events.filter(e => e.type === 'mousePressed').length, presses + 1);
      assert.equal(events.at(-1).type, 'mouseReleased');
      assert.equal(events.filter(e => e.method === 'Page.navigate').length, 0);

      // Escape also resumes rendering, even if the page itself has not changed.
      input('\\x1bl');
      await turn();
      assert.equal(bar.editing, true);
      const previousCaptures = captures;
      input('\\x1b');
      await delay(70);
      assert.equal(bar.editing, false);
      assert.equal(pauses.at(-1), false);
      assert.ok(captures > previousCaptures);
      process.exit(0);
    `;
    execFileSync(process.execPath, ['--input-type=module', '-e', source], {
      timeout: 5000, stdio: 'pipe', env: { ...process.env, TERM_PROGRAM: terminal, TMUX: '' },
    });
  });
}

test('address bar recognizes LAN hosts and keeps prose as a search', () => {
  assert.equal(toURL('192.168.1.1:8080'), 'http://192.168.1.1:8080');
  assert.equal(toURL('10.0.0.5'), 'http://10.0.0.5');
  assert.equal(toURL('nas:5000/admin'), 'http://nas:5000/admin');
  assert.equal(toURL('about:blank'), 'about:blank');
  assert.equal(toURL('file:///tmp/My Docs/a.html'), 'file:///tmp/My Docs/a.html');
  assert.match(toURL('note: something'), /^https:\/\/www\.google\.com\/search\?q=note%3A/);
});

test('OSC 52 validates the whole payload across reads and preserves following keys', () => {
  const source = String.raw`
    import assert from 'node:assert/strict';
    import { readClipboard, setInputReceiver } from ${JSON.stringify(new URL('../lib/terminal-input.js', import.meta.url).href)};
    process.stdout.write = () => true;
    process.stdin.setRawMode = () => {};
    const keys = [];
    const target = { editing: () => false, key: key => keys.push(key), flush() {} };
    setInputReceiver(target, true);
    function check(chunks, expected) {
      const values = [];
      readClipboard(target, value => values.push(value));
      for (const chunk of chunks) process.stdin.emit('data', chunk);
      assert.deepEqual(values, [expected]);
    }
    check(['\x1b]52;c;5pel', '5pys', '6Kqe\x1b', '\\k'], '日本語');
    check(['\x1b]52;c', ';YQ==\x07'], 'a');
    check(['\x1b]52;;', '\x07'], '');
    check(['\x1b]52;c;YQ', '_', '==\x07m'], null);
    check(['\x1b]52;c;YQ==', ';Yg==\x07'], null);
    check(['\x1b]52;C;YQ==\x07'], null);
    assert.deepEqual(keys, ['k', 'm']);
    process.stdin.pause();
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', source]);
});

test('keys, clipboard replies, Ctrl+C, and wheel bursts are routed correctly', () => {
  const source = `
    import assert from 'node:assert/strict';
    import { EventEmitter } from 'node:events';
    import { setImmediate as turn } from 'node:timers/promises';
    import { startInputHandling } from ${JSON.stringify(new URL('../lib/input.js', import.meta.url).href)};
    process.stdout.write = () => true;
    process.stdin.setRawMode = () => {};
    let quits = 0;
    process.on('SIGINT', () => quits++);
    const client = new EventEmitter(), events = [];
    let releaseWheel;
    client.send = async (method, params) => {
      if (method === 'Page.getNavigationHistory') return { entries: [], currentIndex: 0 };
      events.push({ method, ...params });
      if (params.type === 'mouseWheel' && !releaseWheel) await new Promise(r => releaseWheel = r);
      return {};
    };
    const bindings = { 'alt+l': 'url_bar', 'ctrl+v': 'paste', 'alt+c': 'copy', 'ctrl+q': 'quit', 'ctrl+c': 'quit' };
    const bar = startInputHandling(client, 10, 20, 1, bindings, () => {}, () => {});
    const input = str => process.stdin.emit('data', Buffer.from(str));
    // Typed text: inserted, or a key press carrying text (printable ASCII)
    const texts = () => events.filter(e => e.method === 'Input.insertText' || e.type === 'char' || e.type === 'keyDown').map(e => e.text);
    const settle = async () => { for (let i = 0; i < 5; i++) await turn(); };

    // A lone Alt+] is a key, and input after it is not swallowed
    input('\\x1b]');
    await new Promise(r => setTimeout(r, 80));
    input('a');
    await settle();
    assert.deepEqual(texts(), ['a']);
    assert.ok(events.some(e => e.type === 'keyDown' && e.key === 'a' && e.code === 'KeyA'), 'ASCII is a real key press');
    assert.ok(events.some(e => e.type === 'rawKeyDown' && e.key === ']' && e.modifiers === 1));

    // Option-layer characters that are not bound are typed as text
    input('ß');
    await settle();
    assert.equal(texts().at(-1), 'ß');

    // A clipboard reply split across chunks is pasted once, never typed as base64
    input('\\x16');
    await settle();
    input('\\x1b]52');
    await new Promise(r => setTimeout(r, 90));
    input(';c;aGVsbG8gd29y');
    await settle();
    input('bGQ=\\x07');
    await settle();
    assert.equal(texts().at(-1), 'hello world');
    assert.ok(!texts().some(t => t.includes('aGVs') || t.includes('bGQ')));

    const beforeLate = texts().length;
    input('\\x1b]52;c;YW');
    input('Jj\\x07');
    await settle();
    assert.equal(texts().length, beforeLate, 'a split unsolicited or late reply is terminal traffic');

    input('\\x16');
    await settle();
    input('\\x1b]52;c;YW');
    await new Promise(r => setTimeout(r, 1100));
    input('typing');
    await new Promise(r => setTimeout(r, 90));
    await settle();
    assert.equal(texts().slice(beforeLate).join(''), 'typing');

    const beforeTail = texts().length;
    input('\\x16');
    await settle();
    input('\\x1b]52;c;YW');
    await new Promise(r => setTimeout(r, 1100));
    input('J');
    input('j\\x1b');
    input('\\\\ok');
    await settle();
    assert.equal(texts().slice(beforeTail).join(''), 'ok');

    client.emit('Page.javascriptDialogOpening', { type: 'prompt', message: 'Value?', defaultPrompt: '' });
    input('\\x16\\x16');
    await settle();
    input('\\x1b]52;c;YQ==\\x07');
    await settle();
    assert.equal(bar.text, 'a');
    input('\\x1b]52;;Yg==\\x07');
    await settle();
    assert.equal(bar.text, 'ab');
    client.emit('Page.javascriptDialogClosed', {});

    // Ctrl+C cancels the address bar instead of quitting
    input('\\x1bl');
    await settle();
    assert.equal(bar.editing, true);
    input('\\x03');
    await settle();
    assert.equal(bar.editing, false);
    assert.equal(quits, 0);

    // Same-direction wheel reports merge, bounded so a stall cannot cause a huge jump
    input('\\x1b[<65;5;5M');
    await settle();
    for (let i = 0; i < 6; i++) input('\\x1b[<65;5;5M');
    releaseWheel();
    await settle();
    const wheels = events.filter(e => e.type === 'mouseWheel').map(e => e.deltaY);
    assert.deepEqual(wheels, [100, 300]);

    // A split DCS response can start and end in the middle of ordinary typing.
    const prior = texts().length;
    input('a\\x1bP>|ki');
    input('tty\\x1b');
    input('\\\\b');
    await settle();
    assert.deepEqual(texts().slice(prior), ['a', 'b']);

    // A terminal reply (DA1) split across chunks is never typed
    const before = texts().length;
    input('\\x1b[?62');
    input(';22c');
    await settle();
    assert.equal(texts().length, before);
    // Split right after ESC [: that part is taken for a key, the rest is not typed
    input('\\x1b[');
    await new Promise(r => setTimeout(r, 80));
    input('?62;22c');
    await settle();
    assert.equal(texts().length, before);

    // A late Kitty graphics reply (file transfer probe) is never typed
    input('\\x1b_Gi=510551;OK\\x1b\\\\');
    await settle();
    input('\\x1b_Gi=510551;O');
    input('K\\x1b');
    input('\\\\');
    await new Promise(r => setTimeout(r, 80));
    assert.equal(texts().length, before);

    input('\\x1b_');
    input('Gi=510551;OK\\x1b\\\\');
    await settle();
    assert.equal(texts().length, before);
    for (const [seq, code, modifiers] of [
      ['\\x1b1', 'Digit1', 1], ['\\x1b.', 'Period', 1], ['\\x1bOA', 'ArrowUp', 0],
      ['\\x1b[1;9C', 'ArrowRight', 4], ['\\x00', 'Space', 2], ['\\x1c', 'Backslash', 2],
    ]) {
      input(seq); await settle();
      const key = events.filter(e => e.type === 'rawKeyDown').at(-1);
      assert.equal(key.code, code);
      assert.equal(key.modifiers, modifiers);
    }

    input('\\x1bl'); await settle();
    input('\\x16'); await settle();
    input('\\x1b'); await new Promise(r => setTimeout(r, 150));
    assert.equal(bar.editing, false, 'Escape cancels an unanswered clipboard read');
    input('\\x16'); await settle();
    input('\\x1b]52;c;b2xk\\x07'); await settle();
    assert.notEqual(texts().at(-1), 'old', 'a late reply belongs to the canceled query');
    input('\\x1b]52;c;bmV3\\x07'); await settle();
    assert.equal(texts().at(-1), 'new');

    // Escape must also cancel a new read queued behind a canceled wire query.
    for (let i = 0; i < 2; i++) {
      input('\\x1bl'); await settle();
      input('\\x16'); await settle();
      input('\\x1b'); await new Promise(r => setTimeout(r, 100));
      assert.equal(bar.editing, false);
    }
    const lastText = texts().length;
    input(']'); input('52;c;dGVzdA==\\x07');
    input('\\x1b_'); await new Promise(r => setTimeout(r, 90));
    input('Gi=12;'); await new Promise(r => setTimeout(r, 90));
    input('OK\\x1b'); input('\\\\');
    await settle();
    assert.equal(texts().length, lastText, 'late reply tails never enter the page');
    input('typed'); await settle();
    assert.equal(texts().at(-1), 'typed');

    input('\\x1b[20'); input('0~one\\r\\ntwo\\x11\\x1b[20'); input('1~');
    await settle();
    assert.equal(texts().at(-1), 'one\\r\\ntwo\\x11');
    assert.equal(quits, 0);

    input('\\x1b[<0;3;4M'); await settle();
    input('\\x1bl'); await settle();
    input('\\x1b[<0;3;4m'); await settle();
    assert.equal(bar.editing, true);
    assert.equal(events.filter(e => e.method === 'Input.dispatchMouseEvent').at(-1).type, 'mouseReleased');
    input('\\x03');
    client.emit('Page.javascriptDialogOpening', { type: 'confirm', message: 'Continue?' });
    input('\\x03'); await settle();
    assert.equal(events.filter(e => e.method === 'Page.handleJavaScriptDialog').at(-1).accept, false);
    assert.equal(quits, 0);
    client.emit('Page.javascriptDialogClosed');

    // Ctrl+C outside the address bar still quits.
    input('\\x03');
    assert.equal(quits, 1);
    process.exit(0);
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', source], { timeout: 5000, stdio: 'pipe' });
});

test('split paste markers retain their destination and stalled pastes release the keyboard', () => {
  const source = `
    import assert from 'node:assert/strict';
    import { EventEmitter } from 'node:events';
    import { setImmediate as settle, setTimeout as wait } from 'node:timers/promises';
    import { startInputHandling } from ${JSON.stringify(new URL('../lib/input.js', import.meta.url).href)};
    process.stdout.write = () => true;
    process.stdin.setRawMode = () => {};
    let quits = 0;
    process.on('SIGINT', () => quits++);
    const client = new EventEmitter(), text = [];
    client.send = async (method, params) => {
      if (method === 'Page.getNavigationHistory') return { entries: [], currentIndex: 0 };
      if (method === 'Input.insertText' || params?.type === 'char' || params?.type === 'keyDown') text.push(params.text);
      return {};
    };
    const bar = startInputHandling(client, 10, 20, 1, { 'alt+l': 'url_bar', 'ctrl+q': 'quit' }, () => {}, () => {});
    const input = str => process.stdin.emit('data', str);

    input('\\x1bl\\x1b[20'); await wait(90);
    input('0~hello\\x1b[201~'); await settle();
    assert.equal(bar.text, 'hello');

    input('\\x1b'); await wait(90);
    assert.equal(bar.editing, false);
    input('[20'); await wait(90);
    input('0~discard\\x1b[201~'); await settle();
    assert.deepEqual(text, []);

    input('\\x1b[20');
    client.emit('Page.javascriptDialogOpening', { type: 'prompt', message: 'Name?', defaultPrompt: 'Guest' });
    input('0~other context\\x1b[201~'); await settle();
    assert.equal(bar.text, 'Guest');
    client.emit('Page.javascriptDialogClosed');

    // A navigation or a tab switch invalidates the document that began a paste.
    input('\\x1b[200~old');
    client.emit('Page.frameNavigated', { frame: { id: 'frame', url: 'https://example.test/next' } });
    input(' page\\x1b[201~');
    input('\\x1b[200~old'); bar.setActive(false); bar.setActive(true); input(' tab\\x1b[201~');
    await settle();
    assert.deepEqual(text, []);

    input('\\x1b[200~split end\\x1b[');
    await wait(90);
    input('201~'); await settle();
    assert.equal(text.at(-1), 'split end');

    // Recover from a missing paste terminator without submitting its contents.
    const clock = Date.now;
    let now = clock();
    Date.now = () => now;
    input('\\x1bl'); await settle();
    input('\\x1b[200~unfinished'); now += 1500;
    input('\\x1b'); await wait(90);
    assert.equal(bar.editing, false);
    input('\\x1b[200~discard'); now += 1500;
    input('\\x1b[20'); input('0~replacement\\x1b[201~'); await settle();
    assert.equal(text.at(-1), 'replacement');
    input('\\x1b[200~slow'); now += 1500;
    input('\\x1b'); input('[201~'); await settle();
    assert.equal(text.at(-1), 'slow');
    Date.now = clock;

    // Ctrl+Q is literal during a paste, and can quit after the stream stalls.
    input('\\x1b[200~unfinished');
    Date.now = () => clock() + 1500;
    input('\\x11');
    Date.now = clock;
    assert.equal(quits, 1);
    process.exit(0);
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', source], { timeout: 4000, stdio: 'pipe' });
});

test('key names normalize; an unknown modifier never binds the plain key', async () => {
  const { normalizeKeyName } = await import('../lib/keys.js');
  assert.equal(normalizeKeyName('Shift+Ctrl+R'), 'ctrl+shift+r');
  assert.equal(normalizeKeyName('alt+left'), 'alt+left');
  assert.equal(normalizeKeyName('alt++'), 'alt+shift++');
  assert.equal(normalizeKeyName('ctrl+'), null);
  assert.equal(normalizeKeyName('cmd+left'), null);
  assert.equal(normalizeKeyName('super+left'), null);
});

test('extended keys keep composed text, lock states and editor keys usable', () => {
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', String.raw`
    import assert from 'node:assert/strict';
    import { EventEmitter } from 'node:events';
    import { setTimeout as delay } from 'node:timers/promises';
    import { startInputHandling } from './lib/input.js';
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = () => true;
    process.stdin.setRawMode = () => {};
    const client = new EventEmitter();
    let calls = [];
    client.send = async (method, p) => { calls.push([method, p]); return { result: {} }; };
    const bindings = { 'alt+l': 'url_bar', 'alt+5': 'search' };
    const bar = startInputHandling(client, 10, 20, 1, bindings, () => {}, () => {}, () => {}, { keyboardFlags: 31, macOption: true });
    const input = async s => { process.stdin.emit('data', s); await delay(5); };
    const typed = () => calls.splice(0).map(([m, p]) => m === 'Input.insertText' || m === 'Input.dispatchKeyEvent' ? p.text : '').join('');

    await input('[53;3;91u[53;3:3u');
    assert.equal(typed(), '[');
    await input('[108;3;64u[108;3:3u');
    assert.equal(typed(), '@');
    assert.equal(bar.editing, false);
    await input('[103;3;169u[103;3:3u');
    assert.equal(typed(), '©');
    // A plain letter reported with Alt stays a shortcut.
    await input('[103;3;103u[103;3:3u');
    assert.equal(typed(), '');
    // An Alt binding wins over a symbol nobody needs for typing.
    await input('[53;3;8734u[53;3:3u');
    assert.ok(bar.search);
    await input('[27u[27;1:3u');
    // Late terminal version and mouse mode replies are not input.
    calls = [];
    await input('\x1b[?1016;2$y');
    await input('P>|kitty(0.42)\\');
    assert.equal(calls.length, 0);

    await input('[108;3u[108;3:3u');
    assert.ok(bar.editing);
    for (const lock of [129, 65]) {
      await input('abc[1;' + lock + 'D[1;' + lock + ':3D[3;' + lock + '~[3;' + lock + ':3~');
      assert.equal(bar.text, 'ab');
    }
    await input('[127;2u');
    assert.equal(bar.text, 'a');
    await input('[27u[27;1:3u');

    client.emit('Page.frameNavigated', { frame: { id: 'main', url: 'https://a.example/' } });
    client.emit('Page.frameStoppedLoading', { frameId: 'child' });
    assert.equal(bar.loading, true);
    client.emit('Page.frameStoppedLoading', { frameId: 'main' });
    assert.equal(bar.loading, false);
    client.emit('Page.frameNavigated', { frame: { id: 'main', url: 'chrome-error://chromewebdata/', unreachableUrl: 'http://down.example/x?y=1' } });
    assert.equal(bar.currentUrl, 'http://down.example/x?y=1');
    write('ok');
    process.exit();
  `], { encoding: 'utf8', timeout: 10000 });
  assert.equal(output, 'ok');
});

test('a blocked or crashed page does not hold up browser commands', () => {
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', String.raw`
    import assert from 'node:assert/strict';
    import { EventEmitter } from 'node:events';
    import { setTimeout as delay } from 'node:timers/promises';
    import { startInputHandling } from './lib/input.js';
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = () => true;
    process.stdin.setRawMode = () => {};
    const client = new EventEmitter();
    let calls = [], blocked = true, answerPicker;
    client.send = (method, p) => {
      calls.push(p?.type ?? method);
      return blocked && method.startsWith('Input.') ? new Promise(() => {}) : Promise.resolve({ result: {} });
    };
    client.nativePickerOpen = () => new Promise(resolve => { answerPicker = resolve; });
    const bar = startInputHandling(client, 10, 20, 1, { 'alt+l': 'url_bar', 'alt+c': 'copy' }, () => {}, () => {});
    const input = s => process.stdin.emit('data', s);

    input('a'); input('b'); input('l');
    await delay(700);
    assert.equal(bar.editing, false, 'a slow page keeps its input order');
    await delay(500);
    assert.equal(bar.editing, true);
    assert.equal(calls.filter(c => c === 'keyDown').length, 1, 'input for the blocked page is dropped');
    blocked = false;
    input('xyz');
    await delay(10);
    assert.match(bar.text, /xyz$/);
    input('');
    await delay(80);

    // An abandoned click must not press the button once the page recovers.
    calls = [];
    input('[<0;5;5M[<0;5;5ml');
    await delay(1150);
    assert.equal(bar.editing, true);
    answerPicker(false);
    await delay(10);
    assert.ok(!calls.includes('mousePressed'));
    input('');
    await delay(80);

    client.emit('Inspector.targetCrashed');
    calls = [];
    input('[<0;5;5M[<0;5;5m'); input('a'); input('c');
    await delay(10);
    assert.deepEqual(calls, []);
    input('l');
    await delay(10);
    assert.equal(bar.editing, true);
    write('ok');
    process.exit();
  `], { encoding: 'utf8', timeout: 10000 });
  assert.equal(output, 'ok');
});

test('interrupting a blocked page keeps split commands, held keys and the clipboard right', () => {
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', String.raw`
    import assert from 'node:assert/strict';
    import { EventEmitter } from 'node:events';
    import { setTimeout as delay } from 'node:timers/promises';
    import { startInputHandling } from './lib/input.js';
    const write = process.stdout.write.bind(process.stdout);
    let screen = '';
    process.stdout.write = s => { screen += s; return true; };
    process.stdin.setRawMode = () => {};
    const client = new EventEmitter();
    const calls = [];
    let blocked = true, answer;
    client.send = (method, p) => {
      calls.push(p?.type ?? method);
      if (method === 'Page.getNavigationHistory') return Promise.resolve({ currentIndex: 0, entries: [{ id: 1, url: 'https://a.example/' }] });
      return blocked && (p?.type === 'keyDown' || p?.expression?.includes('getSelection')) ?
        new Promise(resolve => { answer = resolve; }) : Promise.resolve({ result: {} });
    };
    const bar = startInputHandling(client, 10, 20, 1, { 'alt+l': 'url_bar', 'alt+c': 'copy', 'alt+left': 'back' },
      () => {}, () => {}, () => {}, { keyboardFlags: 2 });
    const input = s => process.stdin.emit('data', s);

    // The two bytes of Alt+L can arrive in separate reads.
    input('a'); input('b'); input(''); input('l');
    await delay(1150);
    assert.equal(bar.editing, true);
    input('');
    await delay(80);

    calls.length = 0;
    input('[120;1:1u'); input('[120;1:3u'); input('[1;3D');
    await delay(1150);
    assert.equal(calls.filter(c => c === 'keyUp').length, 1, 'the dropped release still lifts the key');

    input('c'); input('l');
    await delay(1150);
    assert.equal(bar.editing, true);
    screen = '';
    answer({ result: { value: 'late' } });
    await delay(10);
    assert.ok(!screen.includes(']52;'), 'a late selection leaves the clipboard alone');
    write('ok');
    process.exit();
  `], { encoding: 'utf8', timeout: 10000 });
  assert.equal(output, 'ok');
});

test('Kitty accepts every independent flag and only requests associated text with all keys', async () => {
  const { selectKeyboardFlags, keyboardReport } = await import('../lib/kitty-keyboard.js');
  for (let mask = 0; mask < 32; mask++) {
    const expected = mask >= 16 && mask < 24 ? mask - 16 : mask;
    assert.equal(selectKeyboardFlags(mask), expected);
    assert.equal(selectKeyboardFlags(mask | 32), expected);
  }
  assert.equal(keyboardReport('\x1b[97;1;13u').text, undefined);
  assert.equal(keyboardReport('\x1b[0;;1114112u').text, undefined);
  assert.equal(keyboardReport('\x1b[1;1:4A'), undefined);
  assert.equal(keyboardReport('\x1b[1;2R'), undefined);
});

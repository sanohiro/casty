// Run with CASTY_TEST_HEADLESS_SHELL=/path/to/chrome-headless-shell npm test.
// The browser uses a disposable profile and an HTTP server bound to loopback.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { launchChrome } from '../lib/chrome.js';
import { setupPage, startScreencast, stopScreencast } from '../lib/browser.js';
import { CDPClient } from '../lib/cdp.js';
import { trackDownloads } from '../lib/downloads.js';
import { dispatchClick } from '../lib/click.js';
import { HintMode } from '../lib/hints.js';
import { printableKey, dispatchKey, startInputHandling } from '../lib/input.js';
import { observeHorizontalWheel } from '../lib/swipe.js';
import { nextCaret, watchCaret } from '../lib/ime.js';
import { nextTabMetadata, pageIcon, watchTabMetadata } from '../lib/tabbar.js';
import { saveMhtml, savePdf, saveShot } from '../lib/save-page.js';

const headlessShellPath = process.env.CASTY_TEST_HEADLESS_SHELL;
test('headless browser regressions', { skip: !headlessShellPath, timeout: 60000 }, async t => {
  const listenerWarnings = [];
  function onWarning(warning) {
    if (warning.name === 'MaxListenersExceededWarning' && warning.emitter instanceof CDPClient)
      listenerWarnings.push(warning.message);
  }
  process.on('warning', onWarning);
  t.after(() => process.off('warning', onWarning));

  let finishSlowDownload;
  const server = createServer((req, res) => {
    if (req.url === '/stalled-icon') return;
    if (req.url === '/slow-download') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="slow.bin"', 'Content-Length': 200003 });
      res.write(Buffer.alloc(200000));
      finishSlowDownload = () => res.end('end');
      return;
    }
    if (req.url.startsWith('/download/')) {
      res.writeHead(200, { 'Content-Disposition': 'attachment; filename="' + req.url.slice(10) + '"' });
      return res.end('download');
    }
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><style>body{margin:0}</style><button id="target" style="position:absolute;left:190px;top:140px;width:20px;height:20px">X</button><a id="next" href="/next" style="position:absolute;left:60px;top:200px;width:100px;height:20px">Next page</a><script>window.clicks=[];document.addEventListener("click",e=>clicks.push({x:e.clientX,y:e.clientY,id:e.target.id,trusted:e.isTrusted}));</script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  const profile = await mkdtemp(join(tmpdir(), 'casty-headless-test-'));
  let browser;
  let client;
  t.after(async () => {
    if (browser) {
      const exited = browser.proc.exitCode === null ? once(browser.proc, 'exit') : Promise.resolve();
      if (client) {
        await client.send('Browser.close').catch(() => {});
        client.close();
      }
      browser.proc.kill();
      await exited;
    }
    await rm(profile, { recursive: true, force: true });
  });
  browser = await launchChrome({ userDataDir: profile, headlessShellPath, args: ['--force-device-scale-factor=1.25'] });
  ({ client } = await setupPage(browser, { width: 1000, height: 750, zoom: 1.25 }));
  function pageTools(client) {
    const evaluate = async expression => {
      const { result, exceptionDetails } = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      assert.equal(exceptionDetails, undefined);
      return result?.value;
    };
    const navigate = async () => {
      const loaded = once(client, 'Page.loadEventFired');
      await client.send('Page.navigate', { url });
      await loaded;
    };
    return { evaluate, navigate };
  }
  const { evaluate, navigate } = pageTools(client);

  // Input handlers live for the lifetime of a tab. Deactivation keeps their
  // listeners for background events, so give each input test its own tab.
  async function inputPage(t) {
    const { client, targetId } = await setupPage(browser, {
      width: 2000, height: 1500, zoom: 2.5, nativeScale: 1.25,
    });
    t.after(async () => {
      try { await client.send('Target.closeTarget', { targetId }); }
      finally { client.close(); }
    });
    return { client, ...pageTools(client) };
  }

  const within = async (promise, ms) => {
    let timer;
    try {
      return await Promise.race([promise, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`No updated frame within ${ms}ms`)), ms);
      })]);
    } finally { clearTimeout(timer); }
  };
  await navigate();
  await t.test('terminal IME follows a search field through focus, composition commits, selection and blur', async () => {
    await evaluate(`document.body.innerHTML = '<input type="search" style="position:absolute;left:120px;top:80px;height:40px;border:0;padding:0">'`);
    let active = true, receive;
    const next = () => within(new Promise(resolve => { receive = resolve; }), 1500);
    const focus = next();
    const watching = watchCaret(client, () => active, point => receive(point));
    try {
      await evaluate('document.querySelector("input").focus()');
      const start = await focus;
      assert.deepEqual(start, [120, 100]);
      const typed = next();
      await client.send('Input.insertText', { text: '日本語' });
      const end = await typed;
      assert.ok(end[0] > start[0]);
      const selected = next();
      await evaluate('document.activeElement.select()');
      assert.deepEqual(await selected, start);
      const blur = next();
      await evaluate('document.activeElement.blur()');
      assert.equal(await blur, null);
    } finally { active = false; }
    await watching;
  });

  await t.test('a pending IME watch measures the current font after scrolling', async () => {
    try {
      const [start, moved, fresh] = await within(evaluate(`(async () => {
        document.body.innerHTML = '<input value="hello" style="width:400px;height:60px;font:12px monospace">';
        const field = document.querySelector('input');
        field.focus();
        field.setSelectionRange(5, 5);
        const read = (${nextCaret});
        const initial = read(null);
        const pending = read(initial);
        window.dispatchEvent(new Event('scroll'));
        await new Promise(r => setTimeout(r, 20));
        field.style.font = '24px monospace';
        window.dispatchEvent(new Event('scroll'));
        return [initial, await pending, read(null)];
      })()`), 1500);
      assert.ok(moved[0] > start[0]);
      assert.deepEqual(moved, fresh);
    } finally { await navigate(); }
  });

  await t.test('native IME anchors include letter and word spacing and reset to normal', async () => {
    try {
      const points = await within(evaluate(`(async () => {
        const read = (${nextCaret});
        const points = [];
        for (const tag of ['input', 'textarea']) {
          const field = document.createElement(tag);
          document.body.replaceChildren(field);
          field.style.cssText = 'position:fixed;left:40px;top:50px;width:700px;border:0;padding:0;font:20px monospace';
          field.value = 'abc 日本語 def';
          field.focus();
          field.setSelectionRange(field.value.length, field.value.length);
          const start = read(null);
          field.style.letterSpacing = '4px';
          field.style.wordSpacing = '10px';
          const spaced = read(null);
          const pending = read(spaced);
          field.style.letterSpacing = field.style.wordSpacing = 'normal';
          window.dispatchEvent(new Event('scroll'));
          points.push({ start, spaced, reset: await pending });
        }
        return points;
      })()`), 1500);
      for (const { start, spaced, reset } of points) {
        assert.equal(spaced[0] - start[0], 64);
        assert.deepEqual(reset, start);
      }
    } finally { await navigate(); }
  });

  await t.test('the IME follows a one-pixel editor textarea after a delayed layout', async () => {
    try {
      const points = await within(evaluate(`(async () => {
        document.body.innerHTML = '<textarea style="position:absolute;left:80px;top:24px;width:1px;height:1px;padding:0;border:0;resize:none"></textarea>';
        const field = document.querySelector('textarea');
        field.value = '日本語';
        field.focus();
        field.setSelectionRange(3, 3);
        const read = (${nextCaret});
        const initial = read(null);
        const moved = read(initial);
        await new Promise(r => setTimeout(r, 50));
        field.style.left = '134px';
        const second = await moved;
        const hidden = read(second);
        field.style.left = '-100px';
        const outside = await hidden;
        const restored = read(outside);
        await new Promise(r => setTimeout(r, 50));
        field.style.left = '160px';
        const visible = await restored;
        const movedByClass = read(visible);
        document.head.appendChild(document.createElement('style')).textContent = '.shifted { transform: translateX(30px) }';
        await new Promise(r => setTimeout(r, 50));
        field.className = 'shifted';
        return [initial, second, outside, visible, await movedByClass];
      })()`), 1500);
      assert.deepEqual(points, [[80, 24], [134, 24], [-1, -1], [160, 24], [190, 24]]);
    } finally { await navigate(); }
  });

  await t.test('the IME follows a focused input across read-only transitions', async () => {
    try {
      const points = await within(evaluate(`(async () => {
        document.body.innerHTML = '<input style="position:fixed;left:60px;top:90px;height:20px;padding:0;border:0">';
        const field = document.querySelector('input');
        field.focus();
        await new Promise(r => setTimeout(r, 50));
        const read = (${nextCaret});
        const start = read(null);
        const hidden = read(start);
        field.readOnly = true;
        const locked = await hidden;
        const restored = read(locked);
        field.readOnly = false;
        const unlocked = await restored;
        const nonText = read(unlocked);
        field.type = 'button';
        const button = await nonText;
        const text = read(button);
        field.type = 'text';
        return [start, locked, unlocked, button, await text];
      })()`), 1500);
      assert.deepEqual(points, [[60, 100], null, [60, 100], null, [60, 100]]);
    } finally { await navigate(); }
  });

  await t.test('the IME follows focus and scrolling inside an open shadow root', async () => {
    try {
      const points = await within(evaluate(`(async () => {
        const root = document.body.appendChild(document.createElement('div')).attachShadow({ mode: 'open' });
        root.innerHTML = '<style>section{position:fixed;left:60px;top:90px;height:100px;overflow:auto}input{display:block;height:20px;padding:0;border:0}</style>' +
          '<section><input><input><div style="height:400px"></div></section>';
        const [first, second] = root.querySelectorAll('input');
        first.focus();
        await new Promise(r => setTimeout(r, 50));
        const read = (${nextCaret});
        const start = read(null);
        const moved = read(start);
        second.focus();
        const focused = await moved;
        const scrolled = read(focused);
        await new Promise(r => setTimeout(r, 50));
        second.parentNode.scrollTop = 10;
        const afterScroll = await scrolled;
        second.value = 'abc';
        second.setSelectionRange(0, 0);
        await new Promise(r => setTimeout(r, 50));
        const selected = read(afterScroll);
        second.setSelectionRange(3, 3);
        return [start, focused, afterScroll, await selected];
      })()`), 1500);
      assert.deepEqual(points.slice(0, 3), [[60, 100], [60, 120], [60, 110]]);
      assert.ok(points[3][0] > 60);
      assert.equal(points[3][1], 110);
    } finally { await navigate(); }
  });

  await t.test('scrolling a focused input back into view restores the IME anchor', async () => {
    try {
      const points = await within(evaluate(`(async () => {
        document.body.innerHTML = '<input style="position:absolute;left:120px;top:1080px;height:40px;border:0;padding:0"><div style="height:2000px"></div>';
        document.querySelector('input').focus({ preventScroll: true });
        const read = (${nextCaret});
        const hidden = read(null);
        const visible = read(hidden);
        window.scrollTo(0, 1000);
        return [hidden, await visible];
      })()`), 1500);
      assert.deepEqual(points, [[-1, -1], [120, 100]]);
    } finally { await navigate(); }
  });

  await t.test('a retained tab watch follows title, icon, document replacement and pagehide', async () => {
    const calls = [];
    const watch = watchTabMetadata({
      send(method, params, timeout) {
        calls.push([method, params]);
        return client.send(method, params, timeout);
      },
    }, () => true);
    const icon = 'data:image/png;base64,'.padEnd(65536, 'A');
    try {
      await evaluate(`document.head.innerHTML = '<title>One</title><link rel="icon" href="${icon}">'`);
      assert.deepEqual((await within(watch.next(), 1500)).value, { title: 'One', icon });
      const change = async expression => {
        const next = watch.next();
        await evaluate(expression);
        return (await within(next, 1500)).value;
      };
      assert.deepEqual(await change("document.title = 'Two'"), { title: 'Two', icon });
      assert.deepEqual(await change("document.querySelector('link').href = '/new.ico'"),
        { title: 'Two', icon: url + '/new.ico' });
      assert.deepEqual(await change("document.querySelector('link').remove()"), { title: 'Two', icon: '' });
      assert.deepEqual(await change("document.open(); document.write('<title>New</title>'); document.close()"),
        { title: 'New', icon: '' });
      assert.equal(await change("window.dispatchEvent(new Event('pagehide'))"), null);
      assert.equal(calls[0][0], 'Runtime.evaluate');
      for (const [method, params] of calls.slice(1)) {
        assert.equal(method, 'Runtime.callFunctionOn');
        assert.ok(JSON.stringify(params).length < 512);
      }
    } finally {
      await navigate();
      await watch.return();
    }
    assert.equal(calls.at(-1)[0], 'Runtime.releaseObject');
  });

  await t.test('pending caret and metadata watches survive repeated document.open() and settle on pagehide', async () => {
    const watch = () => Promise.all([
      evaluate(`(${nextCaret})(null)`),
      evaluate(`(${nextTabMetadata})({title:'',icon:''})`),
    ]);
    async function replace() {
      await evaluate(`document.open(); document.open();
        document.write('<input style="position:absolute;left:100px;top:40px;height:20px;border:0;padding:0">');
        document.close()`);
      // Let any check scheduled by the replacement run before changing focus.
      await evaluate('new Promise(resolve => setTimeout(resolve, 0))');
    }
    try {
      const changes = watch();
      await replace();
      await replace();
      await evaluate('document.querySelector("input").focus(); document.title = "Changed"');
      assert.deepEqual(await within(changes, 1500), [[100, 50], { title: 'Changed', icon: '' }]);
      await replace();
      const leaving = watch();
      await replace();
      await evaluate('window.dispatchEvent(new Event("pagehide"))');
      assert.deepEqual(await within(leaving, 1500), [false, null]);
    } finally { await navigate(); }
  });

  await t.test('single selects stay in the page and native pickers are recognized before clicking', async () => {
    await evaluate(`document.body.innerHTML = '<details open><summary>Info</summary></details><select id="choice"><option>A</option><option>A longer choice</option></select><input id="day" type="date"><button onclick="day.showPicker()">Show</button>';
      window.rect = el => {const r=el.getBoundingClientRect(); return [r.x+r.width/2,r.y+r.height/2]};
      choice.onchange = e => window.changed = e.isTrusted; true`);
    const width = await evaluate('choice.offsetWidth');
    await dispatchClick(client, ...await evaluate('rect(choice)'));
    await delay(80);
    assert.equal(await client.nativePickerOpen(), false);
    assert.equal(await evaluate('choice.offsetWidth'), width);
    await dispatchClick(client, ...await evaluate('rect(choice.options[1])'));
    await delay(80);
    assert.deepEqual(await evaluate('[choice.selectedIndex, window.changed, choice.hasAttribute("data-casty-picker")]'), [1, true, false]);
    const until = async (condition, message) => {
      for (let i = 0; i < 50; i++) {
        if (await condition()) return;
        await delay(20);
      }
      assert.fail(message);
    };
    await evaluate('choice.focus()');
    await dispatchKey(client, { key: ' ', code: 'Space', keyCode: 32, text: ' ' });
    await until(() => evaluate('choice.matches(":open")'), 'Space opens a select');
    assert.equal(await client.nativePickerOpen(), false);
    await dispatchKey(client, { key: 'Escape', code: 'Escape', keyCode: 27 });
    await until(() => evaluate('!choice.hasAttribute("data-casty-picker")'), 'picker style is restored');
    // Chrome can paint between the CDP keydown and character commands.
    const space = { key: ' ', code: 'Space', keyCode: 32 };
    await dispatchKey(client, space, 1);
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    await client.send('Input.dispatchKeyEvent', { type: 'char', key: ' ', code: 'Space', text: ' ' });
    await dispatchKey(client, space, 3);
    await until(() => evaluate('choice.matches(":open")'), 'delayed Space opens a select');
    assert.equal(await client.nativePickerOpen(), false);
    await dispatchKey(client, { key: 'Escape', code: 'Escape', keyCode: 27 });
    await until(() => evaluate('!choice.hasAttribute("data-casty-picker")'), 'delayed picker style is restored');
    await dispatchClick(client, ...await evaluate('rect(document.querySelector("button"))'));
    await delay(80);
    assert.equal(await client.nativePickerOpen(), true);
    await dispatchKey(client, { key: 'Escape', code: 'Escape', keyCode: 27 });
    await navigate();
  });


  await t.test('each page connection receives only its own download events', async () => {
    const other = await setupPage(browser, { width: 800, height: 600 });
    const clients = [client, other.client];
    const downloads = new Map(clients.map(page => [page, []]));
    const completed = new Map(clients.map(page => [page, []]));
    const subscriptions = [];
    try {
      for (const page of clients) {
        await page.send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: profile, eventsEnabled: true });
        const begin = event => downloads.get(page).push([event.suggestedFilename, event.guid]);
        const progress = event => { if (event.state === 'completed') completed.get(page).push(event.guid); };
        page.on('Browser.downloadWillBegin', begin);
        page.on('Browser.downloadProgress', progress);
        subscriptions.push(() => { page.off('Browser.downloadWillBegin', begin); page.off('Browser.downloadProgress', progress); });
      }
      for (const [i, page] of clients.entries()) {
        const done = new Promise(resolve => {
          const check = event => { if (event.state === 'completed') { page.off('Browser.downloadProgress', check); resolve(); } };
          page.on('Browser.downloadProgress', check);
          subscriptions.push(() => page.off('Browser.downloadProgress', check));
        });
        await page.send('Page.navigate', { url: url + '/download/' + i + '.txt' });
        await within(done, 3000);
      }
      for (const [i, page] of clients.entries()) {
        const events = downloads.get(page);
        assert.deepEqual(events.map(([name]) => name), [i + '.txt']);
        assert.deepEqual(completed.get(page), [events[0][1]]);
      }
    } finally {
      for (const unsubscribe of subscriptions) unsubscribe();
      await other.client.send('Target.closeTarget', { targetId: other.targetId }).catch(() => {});
      other.client.close();
    }
  });

  await t.test('the browser connection names a download that finishes after its tab closed', async () => {
    const dir = join(profile, 'downloads');
    await mkdir(dir);
    await writeFile(join(dir, 'slow.bin'), 'existing');
    const control = new CDPClient();
    await control.connect(browser.wsUrl);
    const page = await setupPage(browser, { width: 800, height: 600 });
    try {
      const saved = [];
      await control.send('Target.setDiscoverTargets', { discover: true, filter: [{ type: 'page' }] });
      const tracking = await trackDownloads(control, { dir, saved: result => saved.push(result) });
      await page.client.send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: dir, eventsEnabled: true });
      const begun = once(control, 'Browser.downloadWillBegin');
      void page.client.send('Page.navigate', { url: url + '/slow-download' }).catch(() => {});
      await within(begun, 3000);
      const closed = new Promise(resolve => control.on('Target.targetDestroyed', e => {
        if (e.targetId === page.targetId) resolve();
      }));
      await control.send('Target.closeTarget', { targetId: page.targetId });
      await within(closed, 3000);
      const done = new Promise(resolve => control.on('Browser.downloadProgress', e => { if (e.state === 'completed') resolve(); }));
      await within((async () => { while (!finishSlowDownload) await delay(20); })(), 3000);
      finishSlowDownload();
      await within(done, 3000);
      // The destination exists as an empty placeholder before the rename.
      await within(tracking.settle(), 3000);
      assert.deepEqual((await readdir(dir)).sort(), ['slow (1).bin', 'slow.bin']);
      assert.equal((await readFile(join(dir, 'slow (1).bin'))).length, 200003);
      assert.deepEqual(saved.map(({ name }) => name), ['slow (1).bin']);
      assert.equal(await readFile(join(dir, 'slow.bin'), 'utf8'), 'existing');

      // Closing the other tab must not disable downloads in the surviving one.
      const next = new Promise(resolve => control.on('Browser.downloadProgress', e => {
        if (e.state === 'completed' || e.state === 'canceled') resolve(e.state);
      }));
      await client.send('Page.navigate', { url: url + '/download/next.txt' });
      assert.equal(await within(next, 3000), 'completed');
      await tracking.settle();
      assert.equal(await readFile(join(dir, 'next.txt'), 'utf8'), 'download');
    } finally {
      page.client.close();
      control.close();
    }
  });

  await t.test('an unresponsive favicon falls back before the CDP request timeout', async () => {
    try {
      const icon = await evaluate("const icon = document.createElement('link'); icon.rel = 'icon'; icon.href = '/stalled-icon'; document.head.append(icon); icon.href");
      const value = await within(evaluate('(' + pageIcon + ')(' + JSON.stringify(icon) + ')'), 5900);
      assert.equal(value, '');
    } finally { await navigate(); }
  });

  await t.test('horizontal wheels respect nested scroll areas, CSS boundaries and canceled events', async () => {
    await evaluate(`document.body.innerHTML = '<div id="scroller" style="width:120px;height:80px;overflow:auto"><div style="width:800px;height:60px"></div></div>'`);
    const wheel = async direction => {
      const boundary = observeHorizontalWheel(client, 40, 30, direction);
      await client.send('Input.dispatchMouseEvent', {
        type: 'mouseWheel', x: 40, y: 30, deltaX: direction * 40, deltaY: 0,
      });
      return boundary;
    };
    assert.equal(await wheel(-1), true);
    assert.equal(await wheel(1), false);
    await delay(100);
    assert.ok(await evaluate('scroller.scrollLeft > 0'));
    await evaluate('scroller.scrollLeft = scroller.scrollWidth');
    assert.equal(await wheel(1), true);
    await evaluate('scroller.style.overscrollBehaviorX = "contain"');
    assert.equal(await wheel(1), false);
    await evaluate('scroller.style.overscrollBehaviorX = "auto"; scroller.style.direction = "rtl"; scroller.scrollLeft = 0');
    assert.equal(await wheel(1), true);
    assert.equal(await wheel(-1), false);
    await evaluate('scroller.addEventListener("wheel", e => e.preventDefault(), { passive: false }); scroller.scrollLeft = 0');
    assert.equal(await wheel(1), false);
    await evaluate(`document.body.innerHTML = '<iframe src="about:blank"></iframe>'`);
    assert.equal(await wheel(1), false);
    await navigate();
  });

  await t.test('paired wheels require two uncanceled edge events before navigating', async () => {
    try {
      await evaluate(`window.ticks = [];
        window.addEventListener('wheel', e => {
          ticks.push(e.deltaX);
          if (ticks.length === window.cancelTick) e.preventDefault();
        }, { passive: false })`);
      const wheel = { type: 'mouseWheel', x: 40, y: 30, deltaX: -300, deltaY: 0 };
      for (const cancel of [0, 1, 2]) {
        await evaluate('ticks.length = 0; window.cancelTick = ' + cancel);
        const boundary = observeHorizontalWheel(client, 40, 30, -1, true);
        await client.sendMousePair(wheel, { ...wheel, deltaX: -100 });
        assert.equal(await boundary, !cancel);
        assert.deepEqual(await evaluate('ticks'), [-300, -100]);
      }
    } finally { await navigate(); }
  });

  await t.test('a stopped wheel ends the edge check without waiting for its timeout', async () => {
    try {
      await evaluate(`window.expired = false;
        const schedule = window.setTimeout;
        window.setTimeout = (fn, ms, ...args) => ms === 200
          ? schedule(() => { expired = true; fn(...args); }, ms)
          : schedule(fn, ms, ...args);
        window.addEventListener('wheel', e => e.stopImmediatePropagation(), { capture: true, once: true })`);
      for (const expected of [false, true]) {
        const boundary = observeHorizontalWheel(client, 40, 30, -1);
        await client.send('Input.dispatchMouseEvent', {
          type: 'mouseWheel', x: 40, y: 30, deltaX: -40, deltaY: 0,
        });
        assert.equal(await boundary, expected);
        assert.equal(await evaluate('expired'), false);
      }
    } finally { await navigate(); }
  });

  await t.test('captures retain DPR resolution and clicks hit after zoom changes', async () => {
    for (const zoom of [1.25, 2, 0.75]) {
      await client.setViewport({ width: 800, height: 600, zoom, nativeScale: 1.25 });
      await evaluate('clicks=[]');
      for (let i = 0; i < 10; i++) {
        const [{ data }] = await Promise.all([
          client.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, captureBeyondViewport: false }),
          dispatchClick(client, 200, 150),
        ]);
        const png = Buffer.from(data, 'base64');
        assert.equal(png.readUInt32BE(16), Math.round(800 * zoom));
        assert.equal(png.readUInt32BE(20), Math.round(600 * zoom));
      }
      const clicks = await evaluate('clicks');
      assert.equal(clicks.length, 10);
      assert.ok(clicks.every(c => c.id === 'target' && c.x === 200 && c.y === 150 && c.trusted), JSON.stringify(clicks));
    }
    await client.setViewport({ width: 800, height: 600, zoom: 1.25 });
  });

  await t.test('screenshot capture keeps hover on the element under the pointer', async () => {
    await navigate();
    await evaluate("document.head.insertAdjacentHTML('beforeend', '<style>#target{background:red}#target:hover{background:lime}</style>')");
    for (const zoom of [1.25, 2, 0.75]) {
      await client.setViewport({ width: 800, height: 600, zoom, nativeScale: 1.25 });
      for (let i = 0; i < 3; i++) {
        await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 200, y: 150, button: 'none', buttons: 0 });
        assert.equal(await evaluate("getComputedStyle(document.getElementById('target')).backgroundColor"), 'rgb(0, 255, 0)');
        await client.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, captureBeyondViewport: false });
        assert.equal(await evaluate("getComputedStyle(document.getElementById('target')).backgroundColor"), 'rgb(0, 255, 0)');
      }
    }
  });

  await t.test('fullscreen entry and exit preserve the screencast surface', async () => {
    await navigate();
    await client.setViewport({ width: 960, height: 720, zoom: 1.25 });
    const widths = [];
    const stream = await startScreencast(client, {
      width: 960, height: 720, zoom: 1.25, motion: true,
      onFrame: data => widths.push(Buffer.from(data.slice(0, 32), 'base64').readUInt32BE(16)),
    });
    try {
      for (const expression of ['document.documentElement.requestFullscreen()', 'document.exitFullscreen()']) {
        const result = await client.send('Runtime.evaluate', { expression, userGesture: true, awaitPromise: true });
        assert.equal(result.exceptionDetails, undefined);
        await delay(100);
        widths.length = 0;
        for (let i = 0; i < 30 && widths.at(-1) !== 1200; i++) {
          await evaluate(`document.body.textContent = ${i}`);
          await delay(40);
        }
        assert.equal(widths.at(-1), 1200);
      }
    } finally { await stopScreencast(client, stream.cleanup); }
  });

  await t.test('idle capture picks up a one-pixel edit and settles', async () => {
    await navigate();
    await client.setViewport({ width: 800, height: 600, zoom: 1, nativeScale: 1.25 });
    await evaluate(`document.body.innerHTML = '<div id="dot" style="position:absolute;left:473px;top:129px;width:1px;height:1px"></div>'`);
    const frames = [];
    const stream = await startScreencast(client, { width: 800, height: 600, onFrame: data => frames.push(data) });
    try {
      await delay(400);
      const initial = frames.at(-1);
      assert.ok(initial);
      await evaluate('dot.style.background = "black"');
      await delay(400);
      assert.notEqual(frames.at(-1), initial);
      const count = frames.length;
      await delay(300);
      assert.equal(frames.length, count);
      const actual = await client.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, captureBeyondViewport: false });
      assert.ok(frames.at(-1) === actual.data);
    } finally { await stopScreencast(client, stream.cleanup); }
  });

  await t.test('scrolling past the top settles without capture feedback or stuck input', async () => {
    await navigate();
    await evaluate('document.body.style.height="3000px"');
    for (const zoom of [1.25, 2, 0.75]) {
      await client.setViewport({ width: 800, height: 601, zoom, nativeScale: 1.25 });
      let frames = [];
      const capture = await startScreencast(client, {
        width: 800, height: 601, onFrame: data => frames.push(data),
      });
      try {
        await evaluate('scrollTo(0,200)');
        for (let i = 0; i < 12; i++) {
          await within(client.send('Input.dispatchMouseEvent', {
            type: 'mouseWheel', x: 400, y: 300, deltaX: 0, deltaY: -100,
          }), 1000);
          capture.forceCapture();
        }
        await delay(500);
        assert.equal(await evaluate('scrollY'), 0);
        // Forced screenshots resume after the burst of wheel paints settles.
        for (let i = 0; capture.motion && i < 60; i++) await delay(50);
        assert.equal(capture.motion, false, 'scrolling must return to idle capture');
        frames = [];
        for (let i = 0; i < 4; i++) {
          await capture.forceCapture();
          await delay(80);
          assert.equal(await evaluate('scrollY'), 0);
        }
        assert.ok(frames.length > 0);
        assert.equal(new Set(frames).size, 1, `resting top frame must not oscillate at zoom ${zoom}`);
        const count = frames.length;
        await delay(250);
        assert.equal(frames.length, count, 'capture must settle after input stops');
        await within(dispatchClick(client, 200, 150), 1000);
        assert.equal((await evaluate('clicks.at(-1)')).id, 'target');
      } finally { await stopScreencast(client, capture.cleanup); }
    }
  });

  await t.test('hints follow open shadow roots and moved same-origin frames', async () => {
    await navigate();
    await evaluate(`document.body.innerHTML='<div id="host"></div><iframe id="nested" style="margin:20px;border:5px solid"></iframe>';
      const root = host.attachShadow({mode:"open"});
      root.innerHTML='<button>Shadow</button>';
      root.firstChild.onclick=e=>window.shadowClick=e.isTrusted;
      nested.contentDocument.body.innerHTML='<button>Inner</button>';
      nested.contentDocument.querySelector('button').onclick=e=>window.frameClick=e.isTrusted;
      true`);
    const hints = new HintMode();
    await hints.start(client);
    await hints.handleInput('a');
    assert.equal(await evaluate('window.shadowClick'), true);
    await hints.start(client);
    await evaluate('nested.style.marginLeft="80px"');
    await hints.handleInput('s');
    assert.equal(await evaluate('window.frameClick'), true);
    assert.equal(await evaluate('!!document.getElementById("__casty_hints")'), false);
  });

  await t.test('hints stop walking roots at the 300th actionable target', async () => {
    await navigate();
    await evaluate(`document.body.innerHTML = '<button hidden>Skip</button><div id="grid"></div><div id="host"></div>';
      grid.style.cssText = 'display:grid;grid-template-columns:repeat(20,25px)';
      grid.innerHTML = '<button style="height:20px"></button>'.repeat(300);
      grid.lastChild.id = 'last';
      host.attachShadow({mode:'open'}).innerHTML = '<button id="shadow">Extra</button>';
      window.walks = 0;
      document.createTreeWalker = (...args) => {
        window.walks++;
        return Document.prototype.createTreeWalker.call(document, ...args);
      };
      true`);
    const hints = new HintMode();
    const state = () => evaluate(`[walks, document.getElementById('__casty_hints').targets.at(-1).id]`);
    await hints.start(client);
    assert.equal(hints._hints.length, 300);
    assert.deepEqual(await state(), [0, 'last']);
    await hints.cancel();
    await evaluate('grid.lastChild.hidden = true');
    await hints.start(client);
    assert.equal(hints._hints.length, 300);
    assert.deepEqual(await state(), [1, 'shadow']);
    await hints.cancel();
  });

  await t.test('hints resolve a target that moved after labels were displayed', async () => {
    await navigate();
    const hints = new HintMode();
    await hints.start(client);
    assert.equal(hints.active, true);
    await evaluate("document.getElementById('target').style.left='390px'");
    await hints.handleInput('a');
    const clicks = await evaluate('clicks');
    assert.equal(clicks.length, 1);
    assert.equal(clicks[0].id, 'target');
    assert.equal(clicks[0].x, 400);
    assert.equal(clicks[0].trusted, true);
    assert.equal(hints.active, false);
  });

  await t.test('hints click a visible line when the first line of a wrapped link is covered', async () => {
    await navigate();
    await evaluate(`document.body.innerHTML='<div style="width:170px;font:20px monospace"><a id="wrapped" href="#done">one two three four five six seven eight nine ten</a></div>';
      const r=document.getElementById('wrapped').getClientRects()[0];
      const cover=document.createElement('div');
      cover.style.cssText='position:fixed;background:black;z-index:10;left:'+r.left+'px;top:'+r.top+'px;width:'+r.width+'px;height:'+r.height+'px';
      document.body.append(cover); clicks=[];`);
    const hints = new HintMode();
    await hints.start(client);
    assert.equal(hints.active, true);
    await hints.handleInput('a');
    const clicks = await evaluate('clicks');
    assert.equal(clicks.length, 1);
    assert.equal(clicks[0].id, 'wrapped');
    assert.equal(await evaluate("document.querySelectorAll('[data-casty-hint-id]').length"), 0);
  });

  await t.test('hints use a child rectangle when a link has no box', async () => {
    await navigate();
    await evaluate(`document.body.innerHTML='<a href="#done" style="display:contents"><span id="child">Open</span></a>'; clicks=[];`);
    const hints = new HintMode();
    await hints.start(client);
    assert.deepEqual(hints._hints, [{ id: '0', label: 'a', type: 'click' }]);
    assert.equal(await evaluate("document.getElementById('__casty_hints').shadowRoot.firstChild.dataset.label"), 'a');
    await hints.handleInput('a');
    assert.deepEqual(await evaluate('clicks.map(e => [e.id, e.trusted])'), [['child', true]]);
  });

  await t.test('hint labels are drawn above a modal dialog', async () => {
    await navigate();
    await evaluate(`document.body.innerHTML='<dialog id="modal" style="width:400px;height:200px"><button style="width:200px;height:60px">Inside</button></dialog><style>'
      + '[popover]{opacity:0;transform:translate(50px,30px)!important} [popover]:not(.open){display:none} [popover]::backdrop{background:#000!important}</style>'; modal.showModal();`);
    const hints = new HintMode();
    await hints.start(client);
    assert.deepEqual(hints._hints, [{ id: '0', label: 'a', type: 'click' }]);
    const { data } = await client.send('Page.captureScreenshot', { format: 'png' });
    const painted = await evaluate(`(async () => {
      const box = document.querySelector('#__casty_hints').shadowRoot.querySelector('span').getBoundingClientRect();
      const image = await createImageBitmap(await (await fetch('data:image/png;base64,${data}')).blob());
      const canvas = new OffscreenCanvas(1, 1).getContext('2d');
      canvas.drawImage(image, -Math.round((box.x + 2) * devicePixelRatio), -Math.round((box.y + 2) * devicePixelRatio));
      const label = [...canvas.getImageData(0, 0, 1, 1).data];
      const button = modal.firstChild.getBoundingClientRect();
      canvas.drawImage(image, -Math.round((button.x + 100) * devicePixelRatio), -Math.round((button.y + 8) * devicePixelRatio));
      return { label, inside: canvas.getImageData(0, 0, 1, 1).data[0], offset: [box.x - button.x, box.y - button.y].map(Math.round) };
    })()`);
    assert.deepEqual(painted.label, [255, 238, 0, 255]);
    assert.deepEqual(painted.offset, [0, 0]);
    assert.ok(painted.inside > 200, 'the page is not dimmed');
    await hints.cancel();
    assert.equal(await evaluate('modal.open && !document.getElementById("__casty_hints") && document.adoptedStyleSheets.every(s => !s.cssRules[0].cssText.includes("casty"))'), true);
  });

  await t.test('hints label every visible link when there are more than 49', async () => {
    await navigate();
    await evaluate(`document.body.innerHTML=Array.from({length:60},(_,i)=>'<a id="L'+i+'" href="#" style="display:inline-block;width:90px;margin:2px">'+i+'</a>').join('')
      + '<a id="below" href="#" style="position:absolute;top:5000px">below</a>'; clicks=[];`);
    const hints = new HintMode();
    await hints.start(client);
    assert.equal(hints._hints.length, 60);
    const labels = hints._hints.map(h => h.label);
    // Prefix-free, and mostly two letters (47 of 60)
    assert.ok(labels.every(a => labels.every(b => a === b || !b.startsWith(a))));
    assert.equal(labels.filter(l => l.length === 2).length, 47);
    const spans = "document.getElementById('__casty_hints').shadowRoot.children";
    const opacity = () => evaluate(`Array.from(${spans}, span => getComputedStyle(span).opacity)`);
    const prefix = labels.at(-1)[0];
    await hints.handleInput(prefix);
    assert.deepEqual(await opacity(), labels.map(label => label.startsWith(prefix) ? '1' : '0.2'));
    // An outside edit must not survive the next prefix change.
    await evaluate(`${spans}[59].style.opacity = '0.4'`);
    await hints.handleInput('\x7f');
    assert.deepEqual(await opacity(), labels.map(() => '1'));
    for (const c of hints._hints.at(-1).label) await hints.handleInput(c);
    const clicks = await evaluate('clicks');
    assert.equal(clicks.length, 1);
    assert.equal(clicks[0].id, 'L59');
  });

  await t.test('printable ASCII is typed as key presses: exact text, keydown events, "." is not Delete', async () => {
    await navigate();
    await evaluate(`document.body.innerHTML='<input id="field" value="ab">';
      window.keys=[]; field.addEventListener('keydown', e => keys.push(e.key));
      field.focus(); field.setSelectionRange(1, 1);`);
    let ascii = '';
    for (let c = 0x21; c <= 0x7e; c++) ascii += String.fromCharCode(c);
    for (const ch of ascii) await dispatchKey(client, printableKey(ch));
    assert.equal(await evaluate('field.value'), 'a' + ascii + 'b');
    assert.equal((await evaluate('keys')).join(''), ascii);
  });

  await t.test('text keyDown respects cancellation and follows focus through keypress', async () => {
    await navigate();
    await evaluate(`document.body.innerHTML = '<input id="first"><input id="second">';
      window.phases = [];
      for (const type of ['keydown', 'keypress', 'beforeinput', 'input', 'keyup']) {
        document.addEventListener(type, e => {
          phases.push(type + ':' + e.target.id);
          if (type === window.cancelPhase) e.preventDefault();
          if (type === 'keydown' && !window.cancelPhase) second.focus();
        });
      }
      first.focus();`);
    const key = printableKey('a');
    const order = ['keydown:first', 'keypress:first', 'beforeinput:first', 'input:first'];
    for (const [i, phase] of ['keydown', 'keypress', 'beforeinput'].entries()) {
      await evaluate(`phases.length = 0; window.cancelPhase = '${phase}'`);
      await dispatchKey(client, key);
      assert.deepEqual(await evaluate('[first.value, second.value, phases]'),
        ['', '', [...order.slice(0, i + 1), 'keyup:first']]);
    }
    await evaluate('phases.length = 0; window.cancelPhase = null');
    await dispatchKey(client, key);
    assert.deepEqual(await evaluate('[first.value, second.value, phases]'),
      ['', 'a', ['keydown:first', 'keypress:second', 'beforeinput:second', 'input:second', 'keyup:second']]);
  });

  await t.test('fast local navigation delivers a new frame without waiting for an abandoned capture', async () => {
    for (let i = 0; i < 5; i++) {
      let loaded = false, frameReady;
      const frame = new Promise(resolve => { frameReady = resolve; });
      const capture = await startScreencast(client, {
        width: 800, height: 600, onFrame: () => { if (loaded) frameReady(); },
      });
      client.once('Page.loadEventFired', () => { loaded = true; capture.forceCapture(); });
      try {
        await client.send('Page.navigate', { url: `${url}/?${i}` });
        await within(frame, 1000);
      } finally { await stopScreencast(client, capture.cleanup); }
    }
  });

  await t.test('link clicks followed immediately by capture update promptly at changed zoom', async () => {
    await navigate();
    await client.setViewport({ width: 800, height: 600, zoom: 2.5, nativeScale: 1.25 });
    let loaded = false, frameReady;
    const frame = new Promise(resolve => { frameReady = resolve; });
    const capture = await startScreencast(client, {
      width: 800, height: 600, onFrame: () => { if (loaded) frameReady(); },
    });
    client.once('Page.loadEventFired', () => { loaded = true; capture.forceCapture(); });
    try {
      await dispatchClick(client, 100, 210);
      capture.forceCapture();
      await within(frame, 1000);
      assert.equal(await evaluate('location.pathname'), '/next');
      await evaluate('clicks=[]');
      await Promise.all([capture.forceCapture(), dispatchClick(client, 200, 150)]);
      assert.equal((await evaluate('clicks'))[0].id, 'target');
    } finally { await stopScreencast(client, capture.cleanup); }
  });

  await t.test('page copy buttons transfer text once per trusted click to the active terminal', async t => {
    const { client, evaluate, navigate } = await inputPage(t);
    await navigate();
    process.stdin.setRawMode ??= () => {};
    const write = process.stdout.write;
    const copies = [];
    process.stdout.write = (chunk, ...rest) => {
      const match = String(chunk).match(/\x1b\]52;c;([a-zA-Z0-9+/=]+)\x07/);
      if (match) copies.push(Buffer.from(match[1], 'base64').toString());
      return !!match || String(chunk).startsWith('\x1b') || write.call(process.stdout, chunk, ...rest);
    };
    const bar = startInputHandling(client, 10, 20, 1, {}, () => {}, () => {}, undefined, { initiallyActive: true });
    const click = () => {
      bar.receive('\x1b[<0;20;9M');
      bar.receive('\x1b[<0;20;9m');
    };
    const expectCopy = async text => {
      for (let i = 0; i < 100 && !copies.length; i++) await delay(10);
      assert.deepEqual(copies.splice(0), [text]);
    };
    try {
      await evaluate(`target.onclick = () => navigator.clipboard.writeText('日本語').catch(() => {});
        target.click(); true`);
      assert.equal(await client.takePageCopy(), undefined);
      click();
      await expectCopy('日本語');
      assert.equal(await client.takePageCopy(), undefined);
      await evaluate('target.focus()');
      for (const key of ['\r', ' ']) {
        bar.receive(key);
        await expectCopy('日本語');
      }
      await evaluate(`target.onclick = () => {
        const field = document.createElement('textarea');
        field.value = 'legacy'; document.body.append(field); field.select();
        document.execCommand('copy'); field.remove();
      }; true`);
      click();
      await expectCopy('legacy');
      await evaluate(`document.oncopy = e => {e.preventDefault(); e.clipboardData.setData('text/plain', 'custom')}; true`);
      click();
      await expectCopy('custom');
      await evaluate(`target.onclick = () => setTimeout(() => navigator.clipboard.writeText('later'), 80); true`);
      click();
      await expectCopy('later');
      await evaluate('clicks = []');
      click();
      for (let i = 0; i < 100 && !await evaluate('clicks.length'); i++) await delay(5);
      bar.setActive(false);
      await delay(150);
      assert.deepEqual(copies, []);
    } finally {
      bar.setActive(false);
      process.stdin.pause();
      process.stdout.write = write;
    }
  });

  await t.test('clicks see the final hover and canceled pointer capture releases without clicking', async t => {
    const { client, evaluate, navigate } = await inputPage(t);
    await navigate();
    await evaluate('window.points=[]; onmousemove=e=>points.push(["move",e.clientX]); onmousedown=e=>points.push(["down",e.clientX]); onmouseup=()=>points.push(["up"])');
    process.stdin.setRawMode ??= () => {};
    const write = process.stdout.write;
    process.stdout.write = (chunk, ...rest) => String(chunk).startsWith('\x1b[1;1H') || write.call(process.stdout, chunk, ...rest);
    const bar = startInputHandling(client, 10, 20, 1, {}, () => {}, () => {}, undefined, { initiallyActive: true });
    try {
      bar.receive('\x1b[<35;5;5M');
      bar.receive('\x1b[<35;15;5M');
      bar.receive('\x1b[<0;15;5M');
      bar.receive('\x1b[<0;15;5m');
      for (let i = 0; i < 100 && !await evaluate('points.some(p=>p[0]==="up")'); i++) await delay(10);
      const points = await evaluate('points');
      const down = points.findIndex(([type]) => type === 'down');
      assert.ok(down > 0);
      assert.deepEqual(points[down + 1], ['up']);
      assert.deepEqual(points[down - 1], ['move', points[down][1]]);

      // A game can hold pointer capture outside the visible page.
      await evaluate(`points=[];
        onpointerdown=e=>e.target.setPointerCapture(e.pointerId);
        onclick=()=>points.push(["click"]);
        ondblclick=()=>points.push(["double"])`);
      bar.receive('\x1b[<0;15;5M');
      bar.receive('\x1b[O');
      for (let i = 0; i < 100 && !await evaluate('points.some(p=>p[0]==="up")'); i++) await delay(10);
      assert.deepEqual(await evaluate('points.map(p=>p[0])'), ['down', 'up']);
      bar.receive('\x1b[<0;15;5M');
      bar.receive('\x1b[<0;15;5m');
      for (let i = 0; i < 100 && !await evaluate('points.length >= 5'); i++) await delay(10);
      assert.deepEqual(await evaluate('points.map(p=>p[0])'), ['down', 'up', 'down', 'up', 'click']);
    } finally {
      bar.setActive(false);
      process.stdin.pause();
      process.stdout.write = write;
    }
  });

  await t.test('Shift+Enter inserts a newline and Ctrl+Enter reaches the page as a shortcut', async t => {
    const { client, evaluate } = await inputPage(t);
    await evaluate(`document.body.innerHTML = '<textarea></textarea>';
      window.enters = [];
      const area = document.querySelector('textarea');
      area.onkeydown = e => { if (e.key === 'Enter') enters.push([e.shiftKey, e.ctrlKey]); };
      area.focus()`);
    process.stdin.setRawMode ??= () => {};
    const write = process.stdout.write;
    process.stdout.write = (chunk, ...rest) => String(chunk).startsWith('\x1b[1;1H') || write.call(process.stdout, chunk, ...rest);
    const bar = startInputHandling(client, 10, 20, 1, {}, () => {}, () => {}, undefined, { initiallyActive: true });
    try {
      bar.receive('\x1b[13;2u');
      bar.receive('\x1b[13;5u');
      for (let i = 0; i < 100 && await evaluate('enters.length') < 2; i++) await delay(10);
      assert.deepEqual(await evaluate('[enters, document.querySelector("textarea").value]'),
        [[[true, false], [false, true]], '\n']);
    } finally {
      bar.setActive(false);
      process.stdin.pause();
      process.stdout.write = write;
    }
  });

  await t.test('Kitty holds two keys, repeats text and releases the remaining key on blur', async t => {
    const { client, evaluate } = await inputPage(t);
    await evaluate(`document.body.innerHTML = '<textarea></textarea>';
      window.keys = [];
      const field = document.querySelector('textarea');
      for (const type of ['keydown', 'keyup']) field.addEventListener(type, e => keys.push([type, e.key, e.repeat]));
      field.focus()`);
    process.stdin.setRawMode ??= () => {};
    const write = process.stdout.write;
    process.stdout.write = (chunk, ...rest) => String(chunk).startsWith('\x1b[1;1H') || write.call(process.stdout, chunk, ...rest);
    const bar = startInputHandling(client, 10, 20, 1, {}, () => {}, () => {}, undefined,
      { initiallyActive: true, keyboardFlags: 31 });
    try {
      for (const seq of ['119;;119u', '100;1;100u', '100;1:2;100u', '100;1;100u', '119;1:3u', 'O']) {
        bar.receive('\x1b[' + seq);
      }
      for (let i = 0; i < 100 && await evaluate('keys.length') < 6; i++) await delay(10);
      assert.deepEqual(await evaluate('keys'), [
        ['keydown', 'w', false], ['keydown', 'd', false], ['keydown', 'd', true],
        ['keydown', 'd', true], ['keyup', 'w', false], ['keyup', 'd', false],
      ]);
      bar.receive('\x1b[97;1;97:98:99:100:101u');
      bar.receive('\x1b[97;1:3u');
      for (let i = 0; i < 100 && await evaluate('keys.length') < 8; i++) await delay(10);
      assert.deepEqual(await evaluate('keys.slice(6)'), [['keydown', 'a', false], ['keyup', 'a', false]]);
      assert.equal(await evaluate('document.querySelector("textarea").value'), 'wdddabcde');

      // No waits between repeats, overlapping presses and the next chord.
      const expected = [];
      for (let i = 0; i < 32; i++) {
        for (const key of ['97u', '98u', '97;1:2u', '98;1:3u', '97;1:3u']) bar.receive('\x1b[' + key);
        expected.push(['keydown', 'a', false], ['keydown', 'b', false], ['keydown', 'a', true],
          ['keyup', 'b', false], ['keyup', 'a', false]);
      }
      for (let i = 0; i < 200 && await evaluate('keys.length') < 8 + expected.length; i++) await delay(10);
      assert.deepEqual(await evaluate('keys.slice(8)'), expected);
      assert.equal(await evaluate('document.querySelector("textarea").value'), 'wdddabcde' + 'aba'.repeat(32));
    } finally {
      bar.setActive(false);
      process.stdin.pause();
      process.stdout.write = write;
    }
  });

  await t.test('Alt+S searches the page incrementally and Ctrl+G returns to the start', async t => {
    const { client, evaluate } = await inputPage(t);
    const loaded = once(client, 'Page.loadEventFired');
    await client.send('Page.navigate', { url: 'data:text/html,<p>alpha</p><div style="height:3000px"></div><p>Beta one</p><p>beta two</p>' });
    await loaded;
    process.stdin.setRawMode ??= () => {};
    const write = process.stdout.write;
    process.stdout.write = (chunk, ...rest) => String(chunk).startsWith('\x1b[1;1H') || write.call(process.stdout, chunk, ...rest);
    const bar = startInputHandling(client, 10, 20, 1.25, { 'alt+s': 'search' }, () => {}, () => {}, undefined, { initiallyActive: true });
    const match = () => evaluate('[String(getSelection()), getSelection().anchorNode?.parentNode.textContent, scrollY > 0]');
    const until = async (expected, failed = false) => {
      let actual;
      for (let i = 0; i < 100; i++) {
        actual = await match();
        if (actual.join() === expected.join() && !!bar.search?.failed === failed) return;
        await delay(10);
      }
      assert.deepEqual(actual, expected);
      assert.equal(!!bar.search?.failed, failed);
    };
    try {
      bar.receive('\x1bs');
      for (const ch of 'beta') bar.receive(ch);
      await until(['Beta', 'Beta one', true]);
      bar.receive('\x13');
      await until(['beta', 'beta two', true]);
      bar.receive('\x12');
      await until(['Beta', 'Beta one', true]);
      bar.receive(' ');
      bar.receive('t');
      await until(['beta t', 'beta two', true]);
      bar.receive('x');
      await until(['beta t', 'beta two', true], true);
      bar.receive('\x07');
      await until(['', undefined, false]);
      assert.equal(bar.editing, false);

      // A capital letter makes the search case-sensitive; Enter keeps the match
      bar.receive('\x1bs');
      bar.receive('B');
      await until(['B', 'Beta one', true]);
      bar.receive('\r');
      await delay(50);
      assert.deepEqual(await match(), ['B', 'Beta one', true]);
      // Ctrl+S on an empty search recalls the last one
      bar.receive('\x1bs');
      bar.receive('\x1bs');
      await delay(50);
      assert.equal(bar.text, 'B');
      bar.receive('\x1b');
    } finally {
      bar.setActive(false);
      process.stdin.pause();
      process.stdout.write = write;
    }
  });

  await t.test('/pdf, /mhtml and /shot save the whole page under a safe name', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'casty-save-test-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const loaded = once(client, 'Page.loadEventFired');
    await client.send('Page.navigate', { url: 'data:text/html,<title>a/b: c?</title><body style="margin:0"><div style="height:3000px">' + '<p>line</p>'.repeat(200) });
    await loaded;
    const archive = await saveMhtml(client, { dir });
    assert.equal(archive.name, 'a_b_ c_.mhtml');
    assert.match(await readFile(join(dir, archive.name), 'utf8'), /Content-Type: multipart\/related/i);
    assert.equal((await saveMhtml(client, { dir })).name, 'a_b_ c_ (1).mhtml');
    const pdf = await savePdf(client, { dir });
    assert.equal(pdf.name, 'a_b_ c_.pdf');
    assert.ok(pdf.pages > 1);
    const bytes = await readFile(join(dir, pdf.name));
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
    assert.equal((await savePdf(client, { dir })).name, 'a_b_ c_ (1).pdf');
    const shot = await saveShot(client, { dir, zoom: 2.5 });
    assert.equal(shot.name, 'a_b_ c_.png');
    assert.ok(shot.height > 3000 && shot.width >= 800, `${shot.width}x${shot.height}`);
    await assert.rejects(saveShot(client, { dir, zoom: 1e4 }), /too large/);
    // Frames and clicks still use the committed viewport afterwards
    assert.deepEqual(await evaluate('[innerWidth, innerHeight]'), [800, 600]);
  });

  await t.test('paste handlers can distribute codes or leave normal insertion to Chrome', async () => {
    const { pasteText } = await import('../lib/page-events.js');
    await navigate();
    const { frameTree } = await client.send('Page.getFrameTree');
    const paste = text => pasteText(client, frameTree.frame.id, text, () => true);
    await evaluate(`document.body.innerHTML='<input id=one maxlength=1><input id=two><input id=three>';
      one.onpaste = e => {
        e.preventDefault();
        const code = e.clipboardData.getData('text/plain');
        one.value = code[0]; two.value = code.slice(1);
      };
      one.focus()`);
    await paste('123456');
    assert.deepEqual(await evaluate('[one.value, two.value]'), ['1', '23456']);
    await evaluate('three.focus()');
    await paste('a b 日本語');
    assert.equal(await evaluate('three.value'), 'a b 日本語');
    await evaluate('three.onpaste = () => two.focus()');
    await paste('do not redirect');
    assert.equal(await evaluate('two.value'), '23456');
    await evaluate('three.focus(); three.onpaste = () => queueMicrotask(() => two.focus())');
    await paste('deferred focus change');
    assert.deepEqual(await evaluate('[three.value, two.value]'), ['a b 日本語', '23456']);
    await evaluate(`three.focus(); three.onpaste = () => {
        window.moved = new Promise(resolve => setTimeout(() => { two.focus(); resolve(); }, 0));
      };
      three.onbeforeinput = e => { window.trusted = e.isTrusted; }`);
    await paste('!');
    assert.ok(await evaluate('moved.then(() => document.activeElement === two)'));
    assert.deepEqual(await evaluate('[three.value, two.value, trusted]'), ['a b 日本語!', '23456', true]);
    await evaluate(`window.pastes = 0; three.onpaste = () => pastes++;
      three.onbeforeinput = e => e.preventDefault(); three.focus()`);
    await paste('blocked');
    assert.deepEqual(await evaluate('[three.value, pastes]'), ['a b 日本語!', 1]);
    await evaluate(`three.type = "password"; three.onbeforeinput = null; three.value = "";
      three.parentElement.contentEditable = "true"; three.focus()`);
    await paste('password');
    assert.deepEqual(await evaluate('[three.value, pastes]'), ['password', 1]);
    await evaluate('three.parentElement.contentEditable = "false"; three.type = "text"; three.focus()');
    let checks = 0;
    await pasteText(client, frameTree.frame.id, 'canceled', () => ++checks === 1);
    await client.send('Input.insertText', { text: 'x' });
    assert.equal(await evaluate('pastes'), 1);
  });

  await t.test('a file chooser asks for a path in the address bar and uploads it', async t => {
    const { client, evaluate } = await inputPage(t);
    const dir = await mkdtemp(join(tmpdir(), 'casty-upload-test-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    await writeFile(join(dir, 'one file.txt'), 'hello');
    await writeFile(join(dir, 'two.txt'), 'hi');
    const loaded = once(client, 'Page.loadEventFired');
    await client.send('Page.navigate', { url: 'data:text/html,<body style="margin:0"><input id=f type=file multiple style="position:absolute;left:0;top:0;width:300px;height:60px" onchange="got=[...files].map(f=>f.name+f.size)">' });
    await loaded;
    await evaluate('got = null');
    process.stdin.setRawMode ??= () => {};
    const write = process.stdout.write;
    process.stdout.write = (chunk, ...rest) => String(chunk).startsWith('\x1b[') || write.call(process.stdout, chunk, ...rest);
    const bar = startInputHandling(client, 10, 20, 2.5, {}, () => {}, () => {}, undefined, { initiallyActive: true });
    const until = async (condition, what) => {
      for (let i = 0; i < 100 && !await condition(); i++) await delay(10);
      assert.ok(await condition(), what);
    };
    const choose = async () => {
      await dispatchClick(client, 40, 20);
      await until(() => bar.hasDialog, 'upload dialog');
    };
    try {
      await choose();
      for (const ch of join(dir, 'missing')) bar.receive(ch);
      bar.receive('\r');
      await delay(50);
      assert.ok(bar.hasDialog, 'a missing file keeps the dialog open');
      bar.receive('\x15');
      for (const ch of join(dir, 'on')) bar.receive(ch);
      bar.receive('\t');
      await until(() => bar.text === join(dir, 'one file.txt'), 'Tab completes the name');
      bar.receive('\r');
      await until(async () => (await evaluate('got'))?.join() === 'one file.txt5', 'the page receives the file');
      assert.equal(bar.hasDialog, false);

      await choose();
      for (const ch of join(dir, '*.txt')) bar.receive(ch);
      bar.receive('\r');
      await delay(50);
      assert.ok(bar.hasDialog, 'several files need a second Enter');
      assert.equal(await evaluate('got.length'), 1);
      bar.receive('\r');
      await until(async () => (await evaluate('got'))?.join() === 'one file.txt5,two.txt2', 'a wildcard selects several files');

      await evaluate('window.cancelCount = 0; f.oncancel = () => cancelCount++');
      await choose();
      bar.receive('\x1b');
      await until(() => !bar.hasDialog, 'Esc cancels');
      await until(async () => await evaluate('cancelCount') === 1, 'page receives cancel');
      assert.equal(await evaluate('f.files.length'), 2);
    } finally {
      bar.setActive(false);
      process.stdin.pause();
      process.stdout.write = write;
    }
  });

  await t.test('touch and file drops use page coordinates and cancel across tab or document changes', async t => {
    const { client, evaluate, navigate } = await inputPage(t);
    await navigate();
    await client.setViewport({ width: 800, height: 600, zoom: 2.5, nativeScale: 1.25 });
    await evaluate(`window.events = [];
      for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
        document.addEventListener(type, e => {
          e.preventDefault();
          const p = e.changedTouches[0];
          events.push([type, Math.round(p.clientX), Math.round(p.clientY)]);
        }, { passive: false });
      }`);
    process.stdin.setRawMode ??= () => {};
    const write = process.stdout.write;
    process.stdout.write = (chunk, ...rest) => String(chunk).startsWith('\x1b[') || write.call(process.stdout, chunk, ...rest);
    const bar = startInputHandling(client, 10, 20, 2.5, { 'alt+l': 'url_bar' }, () => {}, () => {}, undefined, { initiallyActive: true });
    const until = async condition => {
      for (let i = 0; i < 150 && !await condition(); i++) await delay(10);
      assert.ok(await condition());
    };
    const command = async text => {
      bar.receive('\x1bl');
      await until(() => bar.editing);
      for (const ch of text + '\r') bar.receive(ch);
    };
    try {
      await command('/touch');
      await until(() => bar._status === 'Touch on');
      bar.receive('\x1b[<0;26;12M');
      bar.receive('\x1b[<32;46;12M');
      bar.receive('\x1b[<0;46;12m');
      await until(async () => await evaluate('events.length') >= 3);
      assert.deepEqual(await evaluate('events.slice(0,2)'), [['touchstart', 102, 84], ['touchmove', 182, 84]]);
      assert.equal(await evaluate('events[2][0]'), 'touchend');
      bar.receive('\x1b[<0;26;12M');
      await until(async () => await evaluate('events.length') === 4);
      bar.setActive(false);
      await until(async () => await evaluate('events.at(-1)[0]') === 'touchcancel');
      bar.setActive(true);
      await command('/touch');
      await until(() => bar._status === 'Touch off');

      await evaluate(`window.dropped = null;
        document.ondragover = e => e.preventDefault();
        document.ondrop = e => {
          e.preventDefault();
          dropped = [e.clientX, e.clientY, e.dataTransfer.files[0].name];
        }`);
      const file = join(profile, 'drop.txt');
      await writeFile(file, 'test');
      const chooseDrop = async () => {
        await command('/drop');
        await until(() => bar._status?.includes('drop target'));
        bar.receive('\x1b[<0;26;12M');
        bar.receive('\x1b[<0;26;12m');
        await until(() => bar.hasDialog);
        for (const ch of file) bar.receive(ch);
      };
      await chooseDrop();
      bar.receive('\r');
      await until(async () => await evaluate('!!dropped'));
      assert.deepEqual(await evaluate('dropped'), [102, 84, 'drop.txt']);
      await chooseDrop();
      await evaluate(`window.dropped = null;
        const overlay = document.createElement('div');
        overlay.style = 'position:fixed;inset:0';
        document.body.append(overlay); true`);
      bar.receive('\r');
      await until(() => bar._status?.includes('Drop target changed'));
      assert.equal(await evaluate('dropped'), null);
      await chooseDrop();
      await navigate();
      assert.equal(bar.hasDialog, false);
    } finally {
      bar.setActive(false);
      process.stdin.pause();
      process.stdout.write = write;
    }
  });
  assert.deepEqual(listenerWarnings, []);
});

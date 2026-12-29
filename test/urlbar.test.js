import test from 'node:test';
import assert from 'node:assert/strict';
import { AddressHistory, UrlBar, characters, charWidth, textWidth, padEndByWidth, toURL } from '../lib/urlbar.js';

const LONG_URL = 'https://example.com/abcdefghijklmnopqrstuvwxyz0123456789';

function withBar(cols, url, run) {
  const originalWrite = process.stdout.write;
  const originalColumns = process.stdout.columns;
  const bar = new UrlBar();
  let output = '';
  process.stdout.columns = cols;
  process.stdout.write = chunk => { output += chunk; return true; };
  const draw = action => {
    output = '';
    action();
    const positions = [...output.matchAll(/\x1b\[1;(\d+)H/g)];
    return {
      text: output.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''),
      col: Number(positions.at(-1)?.[1]),
    };
  };
  try {
    bar.currentUrl = url;
    let done;
    const initial = draw(() => { done = bar.startEditing(); });
    run({ bar, draw, initial, done });
  } finally {
    bar.setHidden(true);
    bar.cancelEditing();
    process.stdout.write = originalWrite;
    if (originalColumns === undefined) delete process.stdout.columns;
    else process.stdout.columns = originalColumns;
  }
}

test('page search appends to the query, reports each change and recalls the last search', async () => {
  await new Promise(resolve => withBar(40, LONG_URL, ({ bar, draw }) => {
    const runs = [];
    const done = bar.startSearch((text, step) => runs.push([text, step]));
    for (const key of ['a', 'b', '\x1b[D', '\x7f', '\x13', '\x12']) bar.handleInput(key);
    assert.deepEqual(runs, [['a', 0], ['ab', 0], ['a', 0], ['a', 1], ['a', -1]]);
    assert.equal(draw(() => bar.setSearchFailed(true)).text.trimEnd(), ' Failing I-search: a');
    bar.handleInput('\r');
    assert.equal(bar.editing, false);
    const canceled = bar.startSearch((text, step) => runs.push([text, step]));
    bar.handleInput('\x13');
    assert.deepEqual(runs.at(-1), ['a', 1]);
    bar.handleInput('\x07');
    Promise.all([done, canceled]).then(results => { assert.deepEqual(results, [false, true]); resolve(); });
  }));
});

test('pastes sanitize before trimming, preserve prompt spaces and update search once', () => {
  withBar(40, LONG_URL, ({ bar }) => {
    bar.insertText('\x1b  界\u202eX  \r');
    assert.equal(bar.text, '界 X');
    bar.handleInput(' ');
    assert.equal(bar.text, '界 X ');
    bar.cancelEditing();
    bar.setDialog('prompt', 'Name');
    bar.insertText('\t e\u0301 \n');
    assert.equal(bar.text, '  e\u0301  ');
    assert.equal(bar.cursor, 5);
    bar.setDialog(null);
    const runs = [];
    bar.startSearch((text, step) => runs.push([text, step]));
    bar.insertText(' 👩‍💻界 ');
    assert.deepEqual(runs, [['👩‍💻界', 0]]);
    assert.equal(bar.cursor, 2);
  });
});

test('address menu hit targets follow its one-row layout and Escape restores the draft', () => {
  withBar(40, LONG_URL, ({ bar, draw }) => {
    bar.insertText('draft');
    const full = draw(() => bar.setMenu(0)).text;
    assert.equal(full.trim(), 'Back  Forward  Reload  Home');
    assert.deepEqual([3, 10, 18, 26, 30].map(col => bar.menuAt(col)),
      ['back', 'forward', 'reload', 'home', undefined]);
    process.stdout.columns = 12;
    assert.equal(draw(() => bar.render()).text, ' ←  →  ↻  ⌂ ');
    assert.equal(bar.menuAt(11), 'home');
    bar.menuKey('\x1b[D');
    assert.equal(bar.menuKey('\r'), 'home');
    assert.match(draw(() => bar.menuKey('\x1b')).text, /draft/);
    assert.equal(bar.editing, true);
  });
});

test('dialog paging preserves wide text, fits the row, and resets for the next dialog', () => {
  withBar(58, LONG_URL, ({ bar, draw }) => {
    bar.cancelEditing();
    const message = '最初です。次の画面で設定を確認します。要件を読み終えました。最後です。';
    const label = ' ! [Enter] [Esc]  ';
    const first = draw(() => bar.setDialog('confirm', message)).text;
    const middle = draw(() => bar.scrollDialog('\x1bOC')).text;
    const last = draw(() => bar.scrollDialog('\x1bOC')).text;
    const lines = [first, middle, last];
    const indicators = ['1/3 →', '← 2/3 →', '← 3/3'];
    const pages = lines.map((line, i) => {
      assert.equal([...line].reduce((width, ch) => width + charWidth(ch.codePointAt(0)), 0), 58);
      assert.ok(line.startsWith(label + indicators[i]));
      return line.slice(label.length + indicators[i].length).trim();
    });
    assert.equal(pages.join(''), message);
    assert.equal(draw(() => bar.scrollDialog('\x1b[C')).text, '');
    assert.equal(draw(() => bar.scrollDialog('\x1bOD')).text, middle);
    assert.equal(draw(() => bar.scrollDialog('\x1b[1~')).text, first);
    assert.equal(draw(() => bar.scrollDialog('\x1bOF')).text, last);
    process.stdout.columns = 110;
    assert.equal(draw(() => bar.render()).text.trimEnd(), label + message);
    process.stdout.columns = 8;
    const narrow = draw(() => bar.setDialog('alert', 'あいうえお')).text;
    assert.equal(narrow, '!1/5 あ ');
    assert.equal(draw(() => bar.scrollDialog('\x1b[F')).text.trimEnd(), '!5/5 お');
    assert.equal(draw(() => bar.setDialog('alert', 'あいう')).text, '!あいう ');
    process.stdout.columns = 3;
    assert.equal(draw(() => bar.render()).text, '!あ');
    assert.equal(draw(() => bar.scrollDialog('\x1b[F')).text, '!う');
  });
});

test('narrow dialogs identify their actions on every page of a Japanese message', () => {
  const message = '変更した内容を保存します。注意事項を最後まで読んでから応答してください。';
  for (const cols of [20, 24, 30]) {
    withBar(cols, LONG_URL, ({ bar, draw }) => {
      bar.cancelEditing();
      for (const type of ['alert', 'confirm']) {
        const label = type === 'alert' ? /^(?:\[Enter\/Esc\]  |\[Esc\] )/ : /^(?:\[Enter\] \[Esc\]  |↵ Esc )/;
        const first = draw(() => bar.setDialog(type, message)).text;
        const total = Number(first.match(/1\/(\d+)/)?.[1]);
        assert.ok(total > 1 && total <= Math.ceil(message.length / 2));
        let body = '';
        for (let page = 1; page <= total; page++) {
          const line = page === 1 ? first : draw(() => bar.scrollDialog('\x1b[C')).text;
          assert.match(line.slice(bar.dialogInset), label);
          assert.ok(line.includes(page + '/' + total));
          assert.equal([...line].reduce((n, ch) => n + charWidth(ch.codePointAt(0)), 0), cols);
          body += line.slice(bar.dialogInset).replace(label, '').replace(/^[←→\d/ ]+/, '').trimEnd();
        }
        assert.equal(body, message);
      }
    });
  }
});

test('mixed dialog pages keep boundary graphemes intact and recheck overflow on resize', () => {
  withBar(28, LONG_URL, ({ bar, draw }) => {
    bar.cancelEditing();
    const message = 'a'.repeat(55) + '1️⃣界👩‍💻' + 'b'.repeat(62);
    const pages = [];
    let row = draw(() => bar.setDialog('alert', message)).text;
    while (row) {
      const body = row.match(/\[(?:Enter\/)?Esc\]\s+(?:← )?\d+\/\d+(?: →)?\s*(.*)/)[1].trimEnd();
      assert.equal(textWidth(row), 28);
      pages.push(body);
      row = draw(() => bar.scrollDialog('\x1b[C')).text;
    }
    assert.equal(pages.join(''), message);
    for (const glyph of ['1️⃣', '👩‍💻']) assert.ok(pages.some(page => page.includes(glyph)));
    process.stdout.columns = 160;
    assert.ok(draw(() => bar.render()).text.includes(message));
    process.stdout.columns = 28;
    draw(() => bar.setDialog('alert', '界'.repeat(55)));
    process.stdout.columns = 60;
    assert.match(draw(() => bar.render()).text, /1\/4/);
    process.stdout.columns = 160;
    assert.ok(draw(() => bar.render()).text.includes('界'.repeat(55)));
  });
});

test('dialog click targets follow the visible key labels at each width', () => {
  withBar(80, LONG_URL, ({ bar, draw }) => {
    bar.cancelEditing();
    for (const cols of [80, 24, 20, 12, 5]) {
      process.stdout.columns = cols;
      const line = draw(() => bar.setDialog('confirm', 'x'.repeat(90))).text;
      const keys = [...line.matchAll(/\[Enter\]|\[Esc\]|↵|Esc/g)];
      for (let i = 0; i < cols; i++) {
        const key = keys.find(match => i >= match.index && i < match.index + match[0].length);
        assert.equal(bar.dialogActionAt(i + 1), key && (/Esc/.test(key[0]) ? 'cancel' : 'accept'));
      }
    }
  });
});

test('dialog page totals include the space taken by double-digit page numbers', () => {
  withBar(50, LONG_URL, ({ bar, draw }) => {
    bar.cancelEditing();
    const first = draw(() => bar.setDialog('confirm', 'あ'.repeat(119) + '終')).text;
    assert.match(first, /\[Esc\]  1\/11 → +あ/);
    const last = draw(() => bar.scrollDialog('\x1b[F')).text;
    assert.match(last, /\[Esc\]  ← 11\/11 +あ+終 *$/);
    process.stdout.columns = 62;
    assert.match(draw(() => bar.render()).text, /← 7\/7 +あ+終 *$/);
  });
});

test('long URLs scroll with the cursor and edits retain the entire URL', () => {
  withBar(20, LONG_URL, ({ bar, draw, initial }) => {
    assert.deepEqual(initial, { text: ' > ' + LONG_URL.slice(-16) + ' ', col: 4 });
    const home = draw(() => bar.handleInput('\x1b[H'));
    assert.deepEqual(home, { text: ' > ' + LONG_URL.slice(0, 17), col: 4 });
    assert.equal(bar.cursor, 0);
    draw(() => bar.handleInput('X'));
    assert.equal(bar.text, 'X' + LONG_URL);
    draw(() => bar.handleInput('\x7f'));
    assert.equal(bar.text, LONG_URL);
    assert.deepEqual(draw(() => bar.handleInput('\x1b[F')), { ...initial, col: 20 });
    draw(() => bar.handleInput('\x7f'));
    assert.equal(bar.text, LONG_URL.slice(0, -1));
    assert.equal(bar.cursor, LONG_URL.length - 1);
  });
});

test('Home and End work in normal, application, VT220, and rxvt modes', () => {
  withBar(24, LONG_URL, ({ bar, draw }) => {
    const homes = ['\x1b[H', '\x1bOH', '\x1b[1~', '\x1b[7~'];
    const ends = ['\x1b[F', '\x1bOF', '\x1b[4~', '\x1b[8~'];
    for (let i = 0; i < homes.length; i++) {
      const home = draw(() => bar.handleInput(homes[i]));
      assert.equal(bar.cursor, 0);
      assert.equal(bar.selectAll, false);
      assert.equal(home.col, 4);
      assert.ok(home.text.startsWith(' > https://example.com/'));
      const end = draw(() => bar.handleInput(ends[i]));
      assert.equal(bar.cursor, LONG_URL.length);
      assert.equal(end.col, 24);
      assert.ok(end.text.endsWith('0123456789 '));
    }
  });
});

test('arrows keep the visible slice stable until the cursor crosses an edge', () => {
  withBar(20, LONG_URL, ({ bar, draw }) => {
    const home = draw(() => bar.handleInput('\x1bOD'));
    assert.equal(bar.cursor, 0);
    assert.equal(home.col, 4);
    for (let i = 1; i <= 16; i++) {
      const frame = draw(() => bar.handleInput(i % 2 ? '\x1bOC' : '\x1b[C'));
      assert.equal(bar.cursor, i);
      assert.equal(frame.text, home.text);
      assert.equal(frame.col, i + 4);
    }
    const scrolled = draw(() => bar.handleInput('\x1b[C'));
    assert.equal(scrolled.text, ' > ' + LONG_URL.slice(1, 18));
    assert.equal(scrolled.col, 20);
    for (let i = 0; i < 17; i++) draw(() => bar.handleInput('\x1b[D'));
    assert.deepEqual(draw(() => bar.render()), home);
  });
});

test('wide characters stay whole at scroll boundaries and mouse clicks use display columns', () => {
  withBar(14, 'あいうえおかきくけ𠮷', ({ bar, draw, initial }) => {
    assert.deepEqual(initial, { text: ' > かきくけ𠮷 ', col: 4 });
    assert.deepEqual(draw(() => bar.handleInput('\x1b[H')), { text: ' > あいうえお ', col: 4 });
    for (let i = 0; i < 5; i++) draw(() => bar.handleInput('\x1b[C'));
    assert.deepEqual(draw(() => bar.render()), { text: ' > いうえおか ', col: 12 });
    draw(() => bar.handleClick(13));
    assert.equal(bar.cursor, 5, 'clicking the second cell of か must target that character');
    draw(() => bar.handleInput('X'));
    assert.equal(bar.text, 'あいうえおXかきくけ𠮷');
    draw(() => bar.handleInput('\x1b[F'));
    draw(() => bar.handleInput('\x1b[D'));
    assert.equal(bar.cursor, 10);
    draw(() => bar.handleInput('\x1b[3~'));
    assert.equal(bar.text, 'あいうえおXかきくけ');
  });
});

test('clicking scrolled text edits the visible character and trailing space targets the end', () => {
  withBar(20, LONG_URL, ({ bar, draw }) => {
    draw(() => bar.handleClick(6));
    assert.equal(bar.cursor, LONG_URL.length - 14);
    assert.equal(bar.selectAll, false);
    draw(() => bar.handleInput('X'));
    assert.equal(bar.text, LONG_URL.slice(0, -14) + 'X' + LONG_URL.slice(-14));
    draw(() => bar.handleInput('\x01'));
    draw(() => bar.insertText('abc'));
    draw(() => bar.handleClick(20));
    assert.equal(bar.cursor, 3);
    assert.deepEqual(draw(() => bar.render()), { text: ' > abc' + ' '.repeat(14), col: 7 });
  });
});

test('replacing, clearing, and shortening text reset scrolling as needed', () => {
  withBar(20, LONG_URL, ({ bar, draw }) => {
    assert.deepEqual(draw(() => bar.insertText('日本語')), { text: ' > 日本語' + ' '.repeat(11), col: 10 });
    assert.equal(bar.text, '日本語');
    draw(() => bar.handleInput('\x01'));
    draw(() => bar.insertText(LONG_URL));
    assert.deepEqual(draw(() => bar.handleInput('\x15')), { text: ' > ' + ' '.repeat(17), col: 4 });
    draw(() => bar.insertText(LONG_URL));
    assert.deepEqual(draw(() => bar.handleInput('\x17')), { text: ' > ' + ' '.repeat(17), col: 4 });
    draw(() => bar.insertText(LONG_URL));
    for (let i = 0; i < LONG_URL.length - 3; i++) draw(() => bar.handleInput('\x7f'));
    assert.deepEqual(draw(() => bar.render()), { text: ' > htt' + ' '.repeat(14), col: 7 });
  });
});

test('resizing keeps text and cursor inside the line, even in a very narrow terminal', () => {
  withBar(20, LONG_URL, ({ bar, draw }) => {
    for (const cols of [10, 4, 3, 2, 1, 80]) {
      process.stdout.columns = cols;
      const frame = draw(() => bar.render());
      assert.equal(frame.text.length, cols);
      assert.ok(frame.col >= 1 && frame.col <= cols, JSON.stringify(frame));
      assert.equal(bar.text, LONG_URL);
    }
    assert.deepEqual(draw(() => bar.render()), {
      text: (' > ' + LONG_URL).padEnd(80), col: 4,
    });
    draw(() => bar.handleInput('\x1b[H'));
    process.stdout.columns = 20;
    assert.deepEqual(draw(() => bar.render()), { text: ' > ' + LONG_URL.slice(0, 17), col: 4 });
  });
});

test('URLs and status messages also stay on one line outside edit mode', () => {
  withBar(12, LONG_URL, ({ bar, draw }) => {
    const frame = draw(() => bar.cancelEditing());
    assert.equal(frame.text, '   https://e');
    bar.setStatus('あいうえおかきくけこ');
    assert.equal(draw(() => bar.render()).text, '   あいうえ ');
  });
});

test('navigating replaces a passing message but keeps a lasting status', () => {
  withBar(40, 'https://a.example/', ({ bar, draw }) => {
    draw(() => bar.cancelEditing());
    bar.flash('Bookmark not found', 2000);
    bar.setUrl('https://b.example/');
    assert.equal(draw(() => bar.render()).text.trim(), 'https://b.example/');
    bar.setStatus('Downloading: file.zip');
    bar.setUrl('https://c.example/');
    assert.equal(draw(() => bar.render()).text.trim(), 'Downloading: file.zip');
    bar.clearStatus();
  });
});

test('emoji take two columns like the terminal draws them; variation selectors none', () => {
  const width = (s) => [...s].reduce((w, ch) => w + charWidth(ch.codePointAt(0)), 0);
  assert.equal(width('🎉✅🚀'), 6);
  assert.equal(width('a日本'), 5);
  assert.equal(width('☺️'), 1);
  // The cursor follows the drawn text, and the line never exceeds the width
  withBar(20, '', ({ bar, draw }) => {
    const frame = draw(() => bar.handleInput('🎉✅ ab'));
    assert.equal(frame.col, 4 + 7);
    assert.equal(width(frame.text), 20);
    const long = draw(() => bar.handleInput('🚀'.repeat(20)));
    assert.equal(width(long.text), 20);
  });
});

test('terminal diagnostics and URL display preserve text and remove control characters', async () => {
  const { diagnostic } = await import('../lib/terminal-text.js');
  const original = console.error;
  let line;
  try {
    console.error = (...parts) => { line = parts.join(' '); };
    diagnostic('casty: hint click failed:', '失敗\x1b\u009b\u202e\nend');
    assert.equal(line, 'casty: hint click failed: 失敗    end');
  } finally { console.error = original; }
});

test('clicking the prompt text in a narrow terminal never activates a hidden button', () => {
  withBar(8, LONG_URL, ({ bar, draw }) => {
    draw(() => bar.setDialog('prompt', '', 'Guest'));
    for (let col = 1; col <= 8; col++) assert.equal(bar.dialogActionAt(col), undefined);
  });
});

test('a long prompt keeps visible controls and click targets aligned after resizes', () => {
  withBar(80, LONG_URL, ({ bar, draw }) => {
    draw(() => bar.setDialog('prompt', '資料👩‍💻'.repeat(500), 'Guest'));
    for (const [cols, label, accept, cancel] of [
      [80, '[Enter] [Esc]  資料👩‍💻', 4, 12], [22, '↵ Esc 資料👩‍💻', 1, 3],
      [24, '↵ Esc 資料👩‍💻', 4, 6], [80, '[Enter] [Esc]  資料👩‍💻', 4, 12],
    ]) {
      process.stdout.columns = cols;
      assert.ok(draw(() => bar.render()).text.includes(label));
      assert.equal(bar.dialogActionAt(accept), 'accept');
      assert.equal(bar.dialogActionAt(cancel - 1), undefined);
      assert.equal(bar.dialogActionAt(cancel), 'cancel');
    }
    assert.match(draw(() => bar.setDialogMessage('Next')).text, /Next> Guest/);
  });
});

test('editing and truncation keep joined emoji, flags and skin tones intact', () => {
  const family = '👨‍👩‍👧‍👦';
  for (const emoji of [family, '🇯🇵', '👍🏽']) {
    assert.equal(textWidth(emoji), 2);
    assert.equal(padEndByWidth('a' + emoji, 2), 'a ');
  }
  withBar(25, 'example.com', ({ bar }) => {
    bar.insertText('前' + family + '後');
    bar.handleClick(7);
    bar.handleInput('\x7f');
    assert.equal(bar.text, family + '後');
    bar.handleInput('\x1b[C');
    bar.handleInput('\x7f');
    assert.equal(bar.text, '後');
  });
});

test('cursor moves reuse widths only for the same text, including after resize', () => {
  withBar(16, 'ab界', ({ bar, draw }) => {
    bar.handleInput('\x05');
    assert.equal(bar.cursor, 3);
    bar.handleInput('\x01');
    bar.insertText('e\u0301界');
    assert.equal(bar.cursor, 2);
    assert.equal(draw(() => bar.handleInput('\x1b[C')).col, 7);
    process.stdout.columns = 6;
    assert.equal(draw(() => bar.render()).col, 6);
    bar.handleClick(4);
    assert.equal(bar.cursor, 1);
    process.stdout.columns = 16;
    assert.equal(draw(() => bar.handleInput('\x1b[C')).col, 7);
    bar.handleInput('\x15');
    bar.insertText('abc');
    assert.equal(bar.cursor, 3);
    assert.equal(bar._editMetrics, null);
  });
});

test('tab ellipses preserve exact fits and the last complete grapheme', () => {
  for (const text of ['abc def', 'A  日本語', 'a👩‍💻z', '確認 ', '1️⃣z', '🇯🇵x', 'e\u0301 👩‍💻', '\u0301a界', '👨‍👩‍👧‍👦字']) {
    for (let width = 0; width <= 8; width++) {
      const label = textWidth(text) > width ? padEndByWidth(text, width - 1).trimEnd() + '…' : text;
      assert.equal(padEndByWidth(text, width, true), padEndByWidth(label, width));
    }
  }
  assert.equal(padEndByWidth('今日のニュース', 6, true), '今日… ');
  assert.equal(padEndByWidth('今日  明日', 7, true), '今日…  ');
  // U+0600 joins the ellipsis after the original line separator is removed.
  assert.equal(padEndByWidth('a\u0600\u2028bc', 2, true), 'a\u0600… ');
  assert.equal(textWidth('abc1️⃣xyz'), 8);
  assert.equal(textWidth('abc\u0301xyz'), 6);
  assert.equal(textWidth('abc\u0600xyz'), 5);
});

test('mixed edits keep clusters that cross either edge of an ASCII run', () => {
  const text = 'abc1️⃣e\u0301👩‍💻\u0600xyz';
  assert.deepEqual(characters(text), ['a', 'b', 'c', '1️⃣', 'e\u0301', '👩‍💻', '\u0600x', 'y', 'z']);
  assert.deepEqual(characters('a\r\n界b'), ['a', '\r\n', '界', 'b']);
  withBar(30, LONG_URL, ({ bar }) => {
    const prefix = 'a'.repeat(4100);
    bar.insertText(prefix + text);
    assert.equal(bar.cursor, prefix.length + 9);
    bar.handleInput('\x1b[D');
    bar.handleInput('\x1b[D');
    bar.handleInput('\x7f');
    assert.equal(bar.text, prefix + 'abc1️⃣e\u0301👩‍💻yz');
    assert.equal(bar.cursor, prefix.length + 6);
  });
});

test('wide edits use absolute cursor positions after scrolling past the cache limit', () => {
  withBar(12, LONG_URL, ({ bar, draw }) => {
    const text = '界'.repeat(4100);
    assert.deepEqual(draw(() => bar.insertText(text)), { text: ' > 界界界界 ', col: 12 });
    assert.equal(bar._editMetrics, null);
    bar.handleClick(5);
    assert.equal(bar.cursor, 4096);
    assert.equal(draw(() => bar.handleInput('x')).text, ' > x界界界界');
    assert.equal(bar.text, text.slice(0, 4096) + 'x界界界界');
    process.stdout.columns = 20;
    assert.equal(draw(() => bar.render()).col, 11);
    bar.handleInput('\x7f');
    assert.equal(bar.text, text);
    bar.handleInput('\x1b[H');
    assert.equal(bar.cursor, 0);
    assert.equal(draw(() => bar.handleInput('\x1b[F')).col, 20);
  });
});

test('kana, ideographic spaces and fullwidth punctuation keep their cell widths', () => {
  assert.equal(padEndByWidth('Ａカあ…!。', 9, true), 'Ａカあ…!…');
  assert.equal(padEndByWidth('Ａ　いろは', 6, true), 'Ａ…   ');
  withBar(24, LONG_URL, ({ bar, draw }) => {
    bar.insertText('Ａカあ…!。');
    assert.equal(draw(() => bar.handleInput('\x05')).col, 14);
    bar.handleInput('\x1b[H');
    bar.handleInput('\x1b[C');
    bar.handleInput('\x1b[C');
    bar.handleInput('\u3099');
    assert.equal(bar.cursor, 2);
    bar.handleInput('\x7f');
    assert.equal(bar.text, 'Ａあ…!。');
  });
});

test('inserting across ASCII and grapheme boundaries preserves the suffix and cursor', () => {
  withBar(20, LONG_URL, ({ bar }) => {
    bar.insertText('ab');
    bar.handleInput('\x1b[D');
    bar.handleInput('\u0301');
    assert.equal(bar.text, 'a\u0301b');
    assert.equal(bar.cursor, 1);
    bar.insertText('🇯🇵👩‍💻');
    bar.handleInput('x');
    assert.equal(bar.text, 'a\u0301🇯🇵👩‍💻xb');
    assert.equal(bar.cursor, 4);
    bar.handleInput('\x01');
    bar.insertText('new');
    assert.equal(bar.text, 'new');
    assert.equal(bar.cursor, 3);
  });
});

test('appending a joiner or a second regional indicator recomputes the last boundary', () => {
  withBar(30, LONG_URL, ({ bar }) => {
    for (const parts of [['🇯', '🇵'], ['👩', '\u200d', '💻']]) {
      for (const part of parts) bar.handleInput(part);
      assert.equal(bar.text, parts.join(''));
      assert.equal(bar.cursor, 1);
      bar.handleInput('\x7f');
      assert.equal(bar.text, '');
      assert.equal(bar.cursor, 0);
    }
  });
});

test('Backspace, Delete and Ctrl+W edit at grapheme boundaries', () => {
  withBar(20, LONG_URL, ({ bar }) => {
    for (const [left, middle, right, start] of [
      ['abc ', 'd', 'ef', 4], ['界 ', 'e\u0301', '🇯🇵', 2], ['👩‍💻 ', '🇯🇵', '末', 2],
    ]) {
      for (const key of ['\x7f', '\x08', '\x1b[3~', '\x17']) {
        bar.text = left + middle + right;
        bar.cursor = key === '\x1b[3~' ? start : start + 1;
        bar.selectAll = false;
        bar.handleInput(key);
        assert.equal(bar.text, left + right);
        assert.equal(bar.cursor, start);
      }
    }
  });
});

test('deleting after a redraw uses original text offsets and removes whole search graphemes', () => {
  withBar(20, LONG_URL, ({ bar }) => {
    bar.selectAll = false;
    bar.text = '界\r\n👩‍💻x';
    bar.cursor = 2;
    bar.render();
    bar.handleInput('\x1b[3~');
    assert.equal(bar.text, '界\r\nx');
    const queries = [];
    bar.startSearch(text => queries.push(text));
    bar.insertText('e\u0301🇯🇵👩‍💻');
    for (let i = 0; i < 4; i++) bar.handleInput('\x7f');
    assert.deepEqual(queries, ['e\u0301🇯🇵👩‍💻', 'e\u0301🇯🇵', 'e\u0301', '', '']);
    assert.equal(bar.cursor, 0);
  });
});

test('status expiry and the loading spinner repaint a static page', async () => {
  const write = process.stdout.write;
  const bar = new UrlBar();
  const lines = [];
  process.stdout.write = function (line, ...args) {
    if (typeof line === 'string' && (line.startsWith('\x1b[1;1H') || line.startsWith('\x1b7\x1b[1;2H'))) { lines.push(line); return true; }
    return write.call(this, line, ...args);
  };
  try {
    bar.setUrl('about:blank');
    bar.flash('Copied', 20);
    assert.match(lines.at(-1), /Copied/);
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.match(lines.at(-1), /about:blank/);
    bar.loading = true;
    const spinner = lines.at(-1);
    await new Promise(resolve => setTimeout(resolve, 120));
    assert.notEqual(lines.at(-1), spinner);
    assert.match(lines.at(-1), /^\x1b7\x1b\[1;2H/);
    assert.doesNotMatch(lines.at(-1), /about:blank/);
    bar.loading = false;
    assert.equal(bar._spinTimer, null);
  } finally { bar.setHidden(true); process.stdout.write = write; }
});

test('handleInput strips C1 and bidi control characters', () => {
  withBar(30, 'example.com', ({ bar }) => {
    bar.handleInput('a\u009b31m\u202eb');
    assert.equal(bar.text, 'a 31m b');
  });
});

test('toURL does not treat javascript:// as a navigable URL', () => {
  assert.ok(!toURL('javascript://%0aalert(1)').startsWith('javascript:'));
  assert.equal(toURL('https://example.com'), 'https://example.com');
});

test('slash commands filter and wrap, with explicit selection before Enter', async () => {
  let result;
  withBar(80, LONG_URL, ({ bar, draw, done }) => {
    const list = draw(() => bar.handleInput('/'));
    assert.match(list.text, /\/b .*\/zoom .*\/reload .*\/stop .*\/touch .*\/drop .*\/pdf .*\/shot .*\/mhtml .*\/bookmark/);
    assert.equal(list.col, 5);
    assert.match(list.text, /Up\/Down Tab/);
    assert.match(draw(() => bar.handleInput('\x1b[B')).text, /Open or search bookmarks/);
    assert.equal(list.text.length, 80);
    const matches = draw(() => bar.handleInput('s'));
    assert.match(matches.text, /\/stop  \/shot/);
    assert.doesNotMatch(matches.text, /\/touch/);
    assert.match(draw(() => bar.handleInput('\x1bOA')).text, /Save PNG/);
    assert.match(draw(() => bar.handleInput('\x1b[B')).text, /Stop loading/);
    assert.equal(bar.text, '/s');
    bar.handleInput('\r');
    result = done;
  });
  assert.deepEqual(await result, { command: 'stop' });
  withBar(80, '', ({ bar, done }) => {
    bar.insertText('/s');
    bar.handleInput('\r');
    result = done;
  });
  assert.equal(await result, toURL('/s'));
});

test('command suggestions return after deleting a Unicode bookmark query', () => {
  withBar(80, '', ({ bar, draw }) => {
    bar.insertText('/b 👩‍💻語');
    assert.doesNotMatch(draw(() => bar.handleInput('\x1b[D')).text, /Up\/Down Tab/);
    assert.doesNotMatch(draw(() => bar.handleInput('\x1b[C')).text, /Up\/Down Tab/);
    bar.handleInput('\x7f');
    bar.handleInput('\x7f');
    assert.equal(bar.text, '/b ');
    assert.match(draw(() => bar.handleInput('\x7f')).text, /\/bookmark/);
    assert.equal(bar.text, '/b');
  });
});

test('the compact bookmark command is clickable and /b still opens the list', async () => {
  let result;
  withBar(80, '', ({ bar, draw, done }) => {
    const row = draw(() => bar.handleInput('/'));
    bar.handleClick(row.text.indexOf('/bookmark') + 1);
    assert.equal(bar.text, '/bookmark');
    bar.handleInput('\r');
    result = done;
  });
  assert.deepEqual(await result, { command: 'bookmark' });
  withBar(80, '', ({ bar, done }) => {
    bar.insertText('/b');
    bar.handleInput('\r');
    result = done;
  });
  assert.equal(await result, 'casty://bookmarks');
});

test('click and Tab fill without navigating, zoom levels follow the keyboard steps', async () => {
  let result;
  withBar(90, '', ({ bar, draw, done }) => {
    const row = draw(() => bar.handleInput('/'));
    const levels = draw(() => bar.handleClick(row.text.indexOf('/zoom') + 1));
    assert.equal(bar.text, '/zoom ');
    assert.match(levels.text, /reset  50  67  75  80  90  100  110  125/);
    bar.handleInput('1');
    bar.handleInput('2');
    bar.handleInput('\t');
    assert.equal(bar.text, '/zoom 125');
    assert.ok(bar.editing);
    bar.handleInput('\r');
    result = done;
  });
  assert.deepEqual(await result, { command: 'zoom', value: '125' });
});

test('narrow command lists stay in one row, follow selection and cancel without execution', async () => {
  let result;
  withBar(15, '', ({ bar, draw, done }) => {
    bar.handleInput('/');
    const last = draw(() => bar.handleInput('\x1b[A'));
    assert.match(last.text, /\/bookmark/);
    assert.equal(last.text.length, 15);
    bar.handleInput('\t');
    assert.equal(bar.text, '/bookmark');
    bar.handleInput('\x1b');
    result = done;
  });
  assert.equal(await result, null);
});

test('address history is recent, bounded and excludes private URL components', () => {
  const history = new AddressHistory();
  for (const address of ['file:///tmp/test', 'casty://settings', 'data:text/plain,hi',
    'https://user:pass@private.test/', 'https://[']) history.visit(address);
  assert.equal(history.suggest('pr'), undefined);
  history.visit('https://ex.test/Docs?key=secret#fragment');
  history.visit('http://example.test:1234/Path');
  assert.deepEqual(history.origins(), ['http://example.test:1234', 'https://ex.test']);
  assert.equal(history.suggest('EX').address, 'http://example.test:1234/');
  assert.equal(history.suggest('https://ex').address, 'https://ex.test/');
  assert.equal(history.suggest('ex.test/'), undefined);
  assert.equal(history.suggest('ex.test/d'), undefined);
  assert.deepEqual(history.suggest('ex.test/D'), { address: 'https://ex.test/Docs', suffix: 'ocs' });
  history.visit('https://ex.test/Docs');
  assert.equal(history.suggest('ex').address, 'https://ex.test/');
  history.visit('http://example.test:5678/');
  history.visit('https://ex.test/another-path');
  assert.deepEqual(history.origins(), ['https://ex.test', 'http://example.test:5678', 'http://example.test:1234']);
  for (let i = 0; i < 100; i++) history.visit('https://site' + i + '.test/');
  assert.equal(history.suggest('ex'), undefined);
  assert.equal(new AddressHistory().suggest('site'), undefined);
});

test('history is a preview until accepted at the end of the input', async () => {
  const history = new AddressHistory();
  history.visit('http://example.test/Docs');
  for (const key of ['\x1b[C', '\t', '\r']) {
    let result;
    withBar(40, '', ({ bar, draw, done }) => {
      bar.history = history;
      const row = draw(() => bar.insertText('exa'));
      assert.match(row.text, /example\.test\//);
      assert.doesNotMatch(row.text, /Docs/);
      assert.equal(row.col, 7);
      assert.equal(bar.text, 'exa');
      bar.handleInput(key);
      if (key !== '\r') {
        assert.equal(bar.text, 'http://example.test/');
        bar.handleInput('\r');
      }
      result = done;
    });
    assert.equal(await result, key === '\r' ? toURL('exa') : 'http://example.test/');
  }
  withBar(40, '', ({ bar, draw }) => {
    bar.history = history;
    bar.insertText('exa');
    assert.doesNotMatch(draw(() => bar.handleInput('\x1b[D')).text, /example/);
    bar.handleInput('\x1b[C');
    assert.equal(bar.text, 'exa');
    bar.cancelEditing();
    bar.setDialog('prompt', 'Path', '');
    assert.doesNotMatch(draw(() => bar.insertText('exa')).text, /example/);
    assert.doesNotMatch(draw(() => bar.handleInput('/')).text, /\/zoom/);
    bar.setDialog(null);
  });
});

test('combining and formatting marks do not move the address caret', () => {
  for (const ch of ['\u3099', '\u309a', '\u0651', '\u2060', '\ufeff', '\x7f', '\x90']) {
    assert.equal(charWidth(ch.codePointAt(0)), 0);
  }
});

test('visible dialogs pulse only the spinner cell and restore loading after dismissal', async () => {
  const bar = new UrlBar();
  const write = process.stdout.write;
  const output = [];
  process.stdout.write = function(chunk, ...args) {
    if (typeof chunk === 'string' && chunk.startsWith('\x1b')) {
      output.push(chunk);
      return true;
    }
    return write.call(this, chunk, ...args);
  };
  try {
    bar.loading = true;
    for (const type of ['alert', 'confirm', 'beforeunload', 'media', 'prompt', 'auth']) {
      bar.setDialog(type, 'Continue?', '', cols => 'User > '.padEnd(cols));
      assert.match(output.at(-1), /48;5;220m!/);
      assert.equal(bar.dialogActionAt(2), undefined);
      bar.setDialog(null);
    }
    bar.setDialog('prompt', 'Name', 'Guest');
    const timer = bar._spinTimer;
    bar.handleInput('x');
    assert.equal(bar._spinTimer, timer);
    await new Promise(resolve => setTimeout(resolve, 670));
    assert.match(output.at(-1), /^\x1b7\x1b\[1;2H(?:\x1b\[[\d;]+m)+!\x1b\[0m\x1b8$/);
    assert.doesNotMatch(output.at(-1), /220m/);
    bar.setHidden(true);
    assert.equal(bar._spinTimer, null);
    bar.setHidden(false);
    bar.render();
    assert.match(output.at(-1), /220m!/);
    bar.setDialog(null);
    assert.match(output.at(-1), /⠋/);
    bar.loading = false;
    assert.equal(bar._spinTimer, null);
  } finally {
    bar.setHidden(true);
    process.stdout.write = write;
  }
});

test('explicit web addresses with spaces never fall through to search', () => {
  assert.equal(toURL('http://devbox/review draft'), 'http://devbox/review%20draft');
  assert.equal(toURL('https://host.test/path?q=staff only'), 'https://host.test/path?q=staff%20only');
  assert.throws(() => toURL('http://bad host/path'), /Invalid web address/);
  assert.equal(toURL('devbox:3000/app'), 'http://devbox:3000/app');
});

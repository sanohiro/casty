import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { claimName, pageFileName } from '../lib/downloads.js';
import { completePath, resolveUploads } from '../lib/upload.js';
import { UrlBar } from '../lib/urlbar.js';

test('page file names are safe on any filesystem', () => {
  assert.equal(pageFileName('a/b\\c: <d> "e" | f? *', '', '.pdf'), 'a_b_c_ _d_ _e_ _ f_ _.pdf');
  assert.equal(pageFileName('  ..hidden. ', '', '.png'), 'hidden.png');
  assert.equal(pageFileName('tab\there\u202enow\u0000', '', '.pdf'), 'tab here now.pdf');
  assert.equal(pageFileName('日本語のタイトル', '', '.pdf'), '日本語のタイトル.pdf');
  assert.equal(pageFileName('', 'https://example.com/x', '.pdf'), 'example.com.pdf');
  assert.equal(pageFileName('...', 'about:blank', '.pdf'), 'page.pdf');
  assert.equal(pageFileName('NUL', '', '.pdf'), '_NUL.pdf');
  assert.equal([...pageFileName('あ'.repeat(300), '', '.pdf')].length, 104);
});

test('a claimed name is numbered and shortened on a character boundary', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'casty-claim-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.equal(basename(await claimName(dir, 'page.pdf')), 'page.pdf');
  assert.equal(basename(await claimName(dir, 'page.pdf')), 'page (1).pdf');
  const long = basename(await claimName(dir, 'あ'.repeat(100) + '.pdf'));
  // Linux counts bytes (255); macOS accepts the whole name
  assert.ok(/^あ+\.pdf$/.test(long), long);
  if (process.platform === 'linux') assert.ok(Buffer.byteLength(long) <= 255, long);
});

test('upload paths: checks, quotes, home, wildcards and completion', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'casty-upload-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'sub dir'));
  await writeFile(join(dir, 'a b.txt'), 'x');
  await writeFile(join(dir, 'a c.txt'), 'x');
  await writeFile(join(dir, '.hidden.txt'), 'x');
  await writeFile(join(dir, 'secret'), 'x');
  await chmod(join(dir, 'secret'), 0);
  const file = join(dir, 'a b.txt');
  assert.deepEqual(resolveUploads(` ${file} `), { files: [file] });
  assert.deepEqual(resolveUploads(`'${file}'`), { files: [file] });
  assert.deepEqual(resolveUploads(file.replaceAll(' ', '\\ ')), { files: [file] });
  assert.deepEqual(resolveUploads(''), { error: 'Enter a file path' });
  assert.deepEqual(resolveUploads(join(dir, 'missing')), { error: 'No such file' });
  assert.deepEqual(resolveUploads(join(dir, 'sub dir')), { error: 'Not a file' });
  if (process.getuid?.()) assert.deepEqual(resolveUploads(join(dir, 'secret')), { error: 'Cannot read file' });
  assert.deepEqual(resolveUploads(join(dir, '*.txt')), { error: 'No such file' });
  assert.deepEqual(resolveUploads(join(dir, '*.txt'), true), { files: [file, join(dir, 'a c.txt')] });
  assert.deepEqual(resolveUploads(join(dir, '*.png'), true), { error: 'No files match' });
  await mkdir(join(dir, 'many'));
  await Promise.all(Array.from({ length: 201 }, (_, i) => writeFile(join(dir, 'many', `${i}.txt`), 'x')));
  assert.deepEqual(resolveUploads(join(dir, 'many', '*'), true), { error: 'Too many files (201), at most 200' });

  assert.equal(completePath(join(dir, 'a')), join(dir, 'a '));
  assert.equal(completePath(join(dir, 'a b')), file);
  assert.equal(completePath(join(dir, 'su')), join(dir, 'sub dir/'));
  assert.equal(completePath(join(dir, '.h')), join(dir, '.hidden.txt'));
  assert.equal(completePath(join(dir, 'zzz')), join(dir, 'zzz'));
  assert.equal(completePath('~/').startsWith('~/'), true);
  assert.equal(completePath('~'), '~');
});

test('Tab completes an upload path, lists the matches and steps through them', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'casty-complete-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'img dir'));
  for (const name of ['img1.png', 'img2.png', 'note.txt']) await writeFile(join(dir, name), 'x');
  const write = process.stdout.write;
  let out = '';
  process.stdout.write = chunk => { out += chunk; return true; };
  try {
    const bar = new UrlBar();
    bar.setDialog('prompt', 'Upload file', '');
    bar.completePath = true;
    const tab = () => { out = ''; bar.handleInput('\t'); return bar.text.slice(dir.length + 1); };
    bar.insertText(join(dir, 'n'));
    assert.equal(tab(), 'note.txt');
    bar.handleInput('\x15');
    bar.insertText(join(dir, 'i'));
    assert.equal(tab(), 'img');
    assert.match(out, /3: img dir\/ img1/);
    assert.deepEqual([tab(), tab(), tab(), tab()], ['img dir/', 'img1.png', 'img2.png', 'img dir/']);
    assert.match(out, /1\/3/);
    // Completing inside the chosen directory starts over
    out = '';
    bar.insertText('x');
    assert.match(out, /Upload file/);
    assert.equal(tab(), 'img dir/x');
  } finally { process.stdout.write = write; }
});

test('the address bar turns /pdf and /shot into commands', async () => {
  const write = process.stdout.write;
  process.stdout.write = () => true;
  try {
    for (const [input, expected] of [['/pdf', { command: 'pdf' }], [' /shot ', { command: 'shot' }], ['/pdfx', null]]) {
      const bar = new UrlBar();
      const done = bar.startEditing();
      bar.insertText(input);
      bar.handleInput('\r');
      const result = await done;
      if (expected) assert.deepEqual(result, expected);
      else assert.equal(typeof result, 'string');
    }
  } finally { process.stdout.write = write; }
});

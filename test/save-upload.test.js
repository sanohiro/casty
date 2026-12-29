import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { claimName, pageFileName, sanitizeDownloadName } from '../lib/downloads.js';
import { savePdf } from '../lib/save-page.js';
import { completePath, pathCandidates, resolveUploads } from '../lib/upload.js';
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
  assert.equal(pageFileName('A'.repeat(99) + '🔭B', '', '.png'), 'A'.repeat(99) + '🔭.png');
  assert.equal(pageFileName('か\u3099\u2028\t\u2029文', '', '.pdf'), 'が 文.pdf');
  assert.equal(pageFileName('..\u202e.', 'https://example.com/', '.pdf'), 'example.com.pdf');
  assert.equal(pageFileName('...', 'invalid', '.pdf'), 'page.pdf');
});

test('PDF export counts split page objects without duplicating saved bytes', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'casty-pdf-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const parts = [
    ...'/Type /Page', '', Buffer.from([0xff]), '/Type /Page', 's /Type /Page2 /Type /Page_',
    '文書 /Type /', Buffer.from('Page\n/Type /Page'), ' /Type /Page', '',
  ];
  let index = 0, closed = false;
  const client = {
    async send(method) {
      if (method === 'Page.getNavigationHistory') return { currentIndex: 0, entries: [{ title: 'Example' }] };
      if (method === 'Page.printToPDF') return { stream: 'pdf' };
      if (method === 'IO.close') { closed = true; return; }
      assert.equal(method, 'IO.read');
      const part = parts[index++];
      const base64Encoded = Buffer.isBuffer(part);
      return { data: base64Encoded ? part.toString('base64') : part, base64Encoded, eof: index === parts.length };
    },
  };
  const { name, pages } = await savePdf(client, { dir });
  assert.equal(pages, 3);
  assert.equal(closed, true);
  assert.deepEqual(await readFile(join(dir, name)), Buffer.concat(parts.map(part => Buffer.from(part))));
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
  assert.deepEqual(await resolveUploads(` ${file} `), { files: [file] });
  assert.deepEqual(await resolveUploads(`'${file}'`), { files: [file] });
  assert.deepEqual(await resolveUploads(file.replaceAll(' ', '\\ ')), { files: [file] });
  assert.deepEqual(await resolveUploads(''), { error: 'Enter a file path' });
  assert.deepEqual(await resolveUploads(join(dir, 'missing')), { error: 'No such file' });
  assert.deepEqual(await resolveUploads(join(dir, 'sub dir')), { error: 'Not a file' });
  if (process.getuid?.()) assert.deepEqual(await resolveUploads(join(dir, 'secret')), { error: 'Cannot read file' });
  assert.deepEqual(await resolveUploads(join(dir, '*.txt')), { error: 'No such file' });
  assert.deepEqual(await resolveUploads(join(dir, '*.txt'), true), { files: [file, join(dir, 'a c.txt')] });
  assert.deepEqual(await resolveUploads(join(dir, '*.png'), true), { error: 'No files match' });
  const decomposed = join(dir, 'がぞう.jpg'.normalize('NFD'));
  await writeFile(decomposed, 'x');
  assert.deepEqual(await resolveUploads(join(dir, 'が*.jpg'.normalize('NFC')), true), { files: [decomposed] });
  assert.equal(await completePath(join(dir, 'がぞ'.normalize('NFC'))), decomposed);
  await writeFile(join(dir, 'がぞえ.jpg'.normalize('NFC')), 'x');
  assert.equal(await completePath(join(dir, 'が'.normalize('NFC'))), join(dir, 'がぞ'.normalize('NFC')));
  assert.equal(await completePath(join(dir, 'a')), join(dir, 'a '));
  assert.equal(await completePath(join(dir, 'a b')), file);
  assert.equal(await completePath(join(dir, 'su')), join(dir, 'sub dir/'));
  assert.equal(await completePath(join(dir, '.h')), join(dir, '.hidden.txt'));
  assert.equal(await completePath(join(dir, 'zzz')), join(dir, 'zzz'));
  assert.equal((await completePath('~/')).startsWith('~/'), true);
  assert.equal(await completePath('~'), '~/');
});

test('upload batches count readable files across the limit and sort mixed links', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'casty-upload-batches-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'sub'));
  const files = Array.from({ length: 198 }, (_, i) => join(dir, `${i}.txt`));
  await Promise.all(files.map(file => writeFile(file, 'x')));
  for (const [name, target] of [['a', '1.txt'], ['b', 'sub'], ['c', 'missing'], ['d', '0.txt'], ['e', 'sub']]) {
    await symlink(target, join(dir, 'link-' + name));
  }
  assert.deepEqual((await pathCandidates(join(dir, 'link-'))).names,
    ['link-a', 'link-b/', 'link-c', 'link-d', 'link-e/']);
  const select = () => resolveUploads(join(dir, '*'), true);
  assert.deepEqual(await select(), { files: files.concat(join(dir, 'link-a'), join(dir, 'link-d')).sort() });
  await writeFile(join(dir, 'more'), 'x');
  assert.deepEqual(await select(), { error: 'Too many files (201), at most 200' });
  await writeFile(join(dir, 'last'), 'x');
  assert.deepEqual(await select(), { error: 'Too many files (201+), at most 200' });
});

test('upload globs keep literal names, non-overlapping edges and middle segments', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'casty-upload-globs-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const name of ['abc', 'abbc', 'ab-mid-bc', 'ab-more-bc', '.abc', 'a*.png', 'a1.png']) {
    await writeFile(join(dir, name), 'x');
  }
  const matches = async pattern => (await resolveUploads(join(dir, pattern), true)).files.map(path => basename(path));
  assert.deepEqual(await matches('ab*bc'), ['ab-mid-bc', 'ab-more-bc', 'abbc']);
  assert.deepEqual(await matches('ab*mid*bc'), ['ab-mid-bc']);
  assert.deepEqual(await matches('ab**bc'), ['ab-mid-bc', 'ab-more-bc', 'abbc']);
  assert.deepEqual(await matches('*abc'), ['abc']);
  assert.deepEqual(await matches('.*bc'), ['.abc']);
  assert.deepEqual(await matches('a*.png'), ['a*.png']);
});

test('upload globs consume each literal once without overlapping adjacent matches', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'casty-glob-pieces-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const nfd = 'が-?.png'.normalize('NFD');
  for (const name of ['aa', 'aaa', 'ababa', 'abaaba', 'aba-aba', '.abaaba', nfd, 'が-x.png']) {
    await writeFile(join(dir, name), 'x');
  }
  const matches = async (pattern, ...files) => {
    const result = await resolveUploads(join(dir, pattern), true);
    assert.deepEqual(result, { files: files.map(name => join(dir, name)) }, pattern);
  };
  await matches('a**a*a', 'aaa', 'aba-aba', 'abaaba', 'ababa');
  await matches('*aba***aba*', 'aba-aba', 'abaaba');
  await matches('aba*aba*', 'aba-aba', 'abaaba');
  await matches('*aba*aba', 'aba-aba', 'abaaba');
  await matches('*が*?*.png', nfd);
});

test('completion handles reordered names after normalization and preserves the menu', async () => {
  const prefix = 'dir/';
  const names = ['e\u0301ax1', 'éab', 'éax2'];
  assert.equal(await completePath('dir/é', { prefix, names }), 'dir/éa');
  assert.deepEqual(names, ['e\u0301ax1', 'éab', 'éax2']);
  assert.equal(await completePath('dir/', { prefix, names: ['aa1', 'b', 'aa2'] }), prefix);
  assert.equal(await completePath('dir/a', { prefix, names: ['a😀', 'a😁'] }), 'dir/a');
  assert.equal(await completePath('dir/a', { prefix, names: ['aa', 'a', 'ab'] }), 'dir/a');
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
    const tab = async () => { out = ''; await bar.handleInput('\t'); return bar.text.slice(dir.length + 1); };
    bar.insertText(join(dir, 'n'));
    assert.equal(await tab(), 'note.txt');
    bar.handleInput('\x15');
    bar.insertText(join(dir, 'i'));
    assert.equal(await tab(), 'img');
    assert.match(out, /3: img dir\/ img1/);
    assert.deepEqual([await tab(), await tab(), await tab(), await tab()], ['img dir/', 'img1.png', 'img2.png', 'img dir/']);
    assert.match(out, /1\/3/);
    // Completing inside the chosen directory starts over
    out = '';
    bar.insertText('x');
    assert.match(out, /Upload file/);
    assert.equal(await tab(), 'img dir/x');
  } finally { process.stdout.write = write; }
});

test('the address bar recognizes exact page save commands', async () => {
  const write = process.stdout.write;
  process.stdout.write = () => true;
  try {
    for (const [input, expected] of [['/pdf', { command: 'pdf' }], [' /shot ', { command: 'shot' }], ['/mhtml', { command: 'mhtml' }], ['/pdfx', null]]) {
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

test('claimName creates missing target directories and sanitizeDownloadName blocks spoofing', async t => {
  const base = await mkdtemp(join(tmpdir(), 'casty-missing-dir-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const missing = join(base, 'nested', 'Downloads');
  const claimed = await claimName(missing, 'report.pdf');
  assert.equal(basename(claimed), 'report.pdf');
  assert.equal(sanitizeDownloadName('report\u202efdp.exe'), 'report_fdp.exe');
  assert.equal(sanitizeDownloadName('a\u009b31m<b>c.txt '), 'a_31m_b_c.txt');
  assert.equal(sanitizeDownloadName('CON.txt'), '_CON.txt');
  assert.equal(sanitizeDownloadName('CON.tar.gz'), '_CON.tar.gz');
  assert.equal(sanitizeDownloadName('...'), 'download');
});

test('upload wildcard matching runs in linear time and Tab completion sanitizes control chars', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'casty-glob-sec-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'a'.repeat(40) + 'c'), 'x');
  const start = Date.now();
  const res = await resolveUploads(join(dir, '*a*a*a*a*a*a*a*a*a*a*a*a*a*a*b'), true);
  assert.deepEqual(res, { error: 'No files match' });
  assert.ok(Date.now() - start < 500, 'glob matching must not backtrack exponentially');

  const evilName = 'evil\x1b]52;c;YQ==\x07\x1b\u0301.txt';
  await writeFile(join(dir, evilName), 'x');
  const write = process.stdout.write;
  let out = '';
  process.stdout.write = chunk => { out += chunk; return true; };
  try {
    const bar = new UrlBar();
    bar.setDialog('prompt', 'Upload file', '');
    bar.completePath = true;
    bar.insertText(join(dir, 'ev'));
    out = '';
    await bar.handleInput('\t');
    assert.ok(!out.includes('\x1b]52;'), 'terminal escape sequence must not be written to stdout');
    assert.ok(!out.includes('NaN'), 'cursor column must stay numeric with control+combining sequences');
  } finally { process.stdout.write = write; }
});

// Paths typed into the upload dialog: ~ expansion, Tab completion and checks.
// Chrome accepts any path, also a missing one (as an empty file).
import { access, constants, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

const expandHome = path => path === '~' || path.startsWith('~/') ? homedir() + path.slice(1) : path;

async function isDirectory(path) {
  try { return (await stat(path)).isDirectory(); } catch { return false; }
}

// Match fixed edges first. Taking the earliest occurrence of each interior
// literal leaves the most room for the rest, so no backtracking is needed.
function globMatcher(pattern) {
  const parts = pattern.split(/\*+/);
  const prefix = parts[0], suffix = parts.at(-1);
  return name => {
    const end = name.length - suffix.length;
    let start = prefix.length;
    if (start > end || !name.startsWith(prefix) || !name.endsWith(suffix)) return false;
    for (let i = 1; i < parts.length - 1; i++) {
      const part = parts[i];
      const index = name.indexOf(part, start);
      if (index < 0 || index + part.length > end) return false;
      start = index + part.length;
    }
    return true;
  };
}

function isUnknownType(entry) {
  return !entry.isFile() && !entry.isDirectory() && !entry.isSymbolicLink() &&
    !entry.isBlockDevice() && !entry.isCharacterDevice() && !entry.isFIFO() && !entry.isSocket();
}

// Overlap filesystem checks without queueing a whole directory on libuv.
const CHECK_BATCH = 4;

async function collect(pending, results) {
  for (const path of await Promise.all(pending)) if (path) results.push(path);
  pending.length = 0;
}

// macOS file names can be decomposed (NFD) while typed text is composed.
// Names that complete the last path component, directories ending in "/",
// and the text before that component
export async function pathCandidates(text) {
  if (text === '~') return { prefix: '', names: ['~/'] };
  const base = text.slice(text.lastIndexOf('/') + 1);
  const dir = expandHome(text.slice(0, text.length - base.length)) || '.';
  let entries = [];
  try { entries = await readdir(dir, { withFileTypes: true }); } catch {}
  const normalized = base.normalize();
  const names = [], pending = [];
  for (const entry of entries) {
    const name = entry.name;
    if ((!name.startsWith(base) && !name.normalize().startsWith(normalized)) || (!base.startsWith('.') && name.startsWith('.'))) continue;
    if (entry.isSymbolicLink() || isUnknownType(entry)) {
      pending.push(isDirectory(join(dir, name)).then(isDir => isDir ? name + '/' : name));
      if (pending.length === CHECK_BATCH) await collect(pending, names);
    } else names.push(entry.isDirectory() ? name + '/' : name);
  }
  if (pending.length) await collect(pending, names);
  names.sort();
  return { prefix: text.slice(0, text.length - base.length), names };
}

// Complete the last path component as far as its matches agree
export async function completePath(text, candidates) {
  let { prefix, names } = candidates ?? await pathCandidates(text);
  if (!names.length) return text;
  if (names.length === 1) return prefix + names[0];
  // Composed and decomposed names can match the same text.
  const base = text.slice(prefix.length);
  if (base && !names.every(name => name.startsWith(base))) names = names.map(name => name.normalize());
  // Only the lexical extremes matter, but normalization can change their order.
  let first = names[0], last = first;
  for (let i = 1; i < names.length; i++) {
    const name = names[i];
    if (name > last) last = name;
    else if (name < first) first = name;
  }
  let end = 0;
  while (end < first.length && first[end] === last[end]) end++;
  let common = first.slice(0, end);
  // Never end inside a surrogate pair
  if (/[\ud800-\udbff]$/.test(common)) common = common.slice(0, -1);
  return prefix + common;
}

async function check(path, knownFile = false) {
  if (!knownFile) {
    let info;
    try { info = await stat(path); } catch { return 'No such file'; }
    if (!info.isFile()) return 'Not a file';
  }
  try { await access(path, constants.R_OK); } catch { return 'Cannot read file'; }
  return '';
}

const MAX_FILES = 200;

// A terminal pastes a dropped file quoted or with escaped spaces
function unquote(text) {
  let quote = '', result = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === quote) quote = '';
    else if (!quote && (ch === "'" || ch === '"')) quote = ch;
    else if (ch === '\\' && quote !== "'" && i + 1 < text.length &&
        (!quote || /["\\$\x60]/.test(text[i + 1]))) result += text[++i];
    else result += ch;
  }
  return quote ? text : result;
}

// { files } to give the page, or { error } to show. With multiple, a * in the
// file name selects every matching file of that directory.
export async function resolveUploads(text, multiple = false) {
  text = text.trim();
  if (!text) return { error: 'Enter a file path' };
  let error;
  for (const candidate of new Set([text, unquote(text)])) {
    const path = resolve(expandHome(candidate));
    error = await check(path);
    if (!error) return { files: [path] };
    const pattern = basename(path);
    if (!multiple || !pattern.includes('*')) continue;
    const dir = dirname(path);
    let entries = [];
    try { entries = await readdir(dir, { withFileTypes: true }); } catch {}
    const matches = globMatcher(pattern.normalize());
    const files = [], pending = [];
    for (const entry of entries) {
      const name = entry.name;
      if ((!pattern.startsWith('.') && name.startsWith('.')) || !matches(name.normalize())) continue;
      const knownFile = entry.isFile();
      if (!knownFile && !entry.isSymbolicLink() && !isUnknownType(entry)) continue;
      const file = join(dir, name);
      pending.push(check(file, knownFile).then(error => error ? null : file));
      // Only two successful checks past the limit distinguish 201 from 201+.
      if (pending.length === CHECK_BATCH || files.length + pending.length === MAX_FILES + 2) {
        await collect(pending, files);
        if (files.length === MAX_FILES + 2) break;
      }
    }
    if (pending.length) await collect(pending, files);
    if (files.length > MAX_FILES) {
      const count = files.length > MAX_FILES + 1 ? `${MAX_FILES + 1}+` : String(files.length);
      return { error: `Too many files (${count}), at most ${MAX_FILES}` };
    }
    if (files.length) {
      files.sort();
      return { files };
    }
    error = 'No files match';
  }
  return { error };
}

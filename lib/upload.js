// Paths typed into the upload dialog: ~ expansion, Tab completion and checks.
// Chrome accepts any path, also a missing one (as an empty file).
import { accessSync, constants, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

const expandHome = path => path === '~' || path.startsWith('~/') ? homedir() + path.slice(1) : path;

function isDirectory(path) {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

// Polynomial-time wildcard matcher for '*' patterns (avoids RegExp backtracking).
function globMatch(pattern, text) {
  let p = 0, t = 0, star = -1, match = 0;
  while (t < text.length) {
    if (p < pattern.length && pattern[p] === '*') {
      star = p++;
      match = t;
    } else if (p < pattern.length && pattern[p] === text[t]) {
      p++;
      t++;
    } else if (star !== -1) {
      p = star + 1;
      t = ++match;
    } else return false;
  }
  while (p < pattern.length && pattern[p] === '*') p++;
  return p === pattern.length;
}

function isUnknownType(entry) {
  return !entry.isFile() && !entry.isDirectory() && !entry.isSymbolicLink() &&
    !entry.isBlockDevice() && !entry.isCharacterDevice() && !entry.isFIFO() && !entry.isSocket();
}

// macOS file names can be decomposed (NFD) while typed text is composed.
// Names that complete the last path component, directories ending in "/",
// and the text before that component
export function pathCandidates(text) {
  const base = text.slice(text.lastIndexOf('/') + 1);
  const dir = expandHome(text.slice(0, text.length - base.length)) || '.';
  let entries = [];
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch {}
  const names = [];
  for (const entry of entries) {
    const name = entry.name;
    if ((!name.startsWith(base) && !name.normalize().startsWith(base.normalize())) || (!base.startsWith('.') && name.startsWith('.'))) continue;
    const isDir = entry.isDirectory() || ((entry.isSymbolicLink() || isUnknownType(entry)) && isDirectory(join(dir, name)));
    names.push(isDir ? name + '/' : name);
  }
  names.sort();
  return { prefix: text.slice(0, text.length - base.length), names };
}

// Complete the last path component as far as its matches agree
export function completePath(text, { prefix, names } = pathCandidates(text)) {
  if (!names.length) return text;
  if (names.length === 1) return prefix + names[0];
  // Composed and decomposed names can match the same text.
  if (!names.every(name => name.startsWith(text.slice(prefix.length)))) names = names.map(name => name.normalize());
  let common = names[0];
  for (const name of names) {
    let i = 0;
    while (i < common.length && common[i] === name[i]) i++;
    common = common.slice(0, i);
  }
  // Never end inside a surrogate pair
  if (/[\ud800-\udbff]$/.test(common)) common = common.slice(0, -1);
  return prefix + common;
}

function check(path) {
  let stat;
  try { stat = statSync(path); } catch { return 'No such file'; }
  if (!stat.isFile()) return 'Not a file';
  try { accessSync(path, constants.R_OK); } catch { return 'Cannot read file'; }
  return '';
}

const MAX_FILES = 200;

// A terminal pastes a dropped file quoted or with escaped spaces
function unquote(text) {
  const quoted = text.match(/^(['"])(.*)\1$/);
  return quoted ? quoted[2] : text.replace(/\\(.)/g, '$1');
}

// { files } to give the page, or { error } to show. With multiple, a * in the
// file name selects every matching file of that directory.
export function resolveUploads(text, multiple = false) {
  text = text.trim();
  if (!text) return { error: 'Enter a file path' };
  let error;
  for (const candidate of new Set([text, unquote(text)])) {
    const path = resolve(expandHome(candidate));
    error = check(path);
    if (!error) return { files: [path] };
    const pattern = basename(path);
    if (!multiple || !pattern.includes('*')) continue;
    const dir = dirname(path);
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch {}
    const files = [];
    let more = false;
    for (const entry of entries) {
      const name = entry.name;
      if ((!pattern.startsWith('.') && name.startsWith('.')) || !globMatch(pattern.normalize(), name.normalize())) continue;
      const file = join(dir, name);
      if (entry.isFile()) {
        try { accessSync(file, constants.R_OK); } catch { continue; }
      } else if (entry.isSymbolicLink() || isUnknownType(entry)) {
        if (check(file)) continue;
      } else continue;
      if (files.length > MAX_FILES) { more = true; break; }
      files.push(file);
    }
    if (files.length > MAX_FILES) {
      const count = more ? `${files.length}+` : String(files.length);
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

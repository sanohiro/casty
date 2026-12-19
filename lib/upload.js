// Paths typed into the upload dialog: ~ expansion, Tab completion and checks.
// Chrome accepts any path, also a missing one (as an empty file).
import { accessSync, constants, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

const expandHome = path => path === '~' || path.startsWith('~/') ? homedir() + path.slice(1) : path;

function isDirectory(path) {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

// Names that complete the last path component, directories ending in "/",
// and the text before that component
export function pathCandidates(text) {
  const path = expandHome(text);
  const base = path.slice(path.lastIndexOf('/') + 1);
  const dir = path.slice(0, path.length - base.length) || '.';
  let names = [];
  try { names = readdirSync(dir); } catch {}
  names = names.filter(name => name.startsWith(base) && (base.startsWith('.') || !name.startsWith('.')))
    .sort().map(name => isDirectory(join(dir, name)) ? name + '/' : name);
  return { prefix: text.slice(0, text.length - base.length), names };
}

// Complete the last path component as far as its matches agree
export function completePath(text, { prefix, names } = pathCandidates(text)) {
  if (!names.length) return text;
  if (names.length === 1) return prefix + names[0];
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
    const match = new RegExp('^' + pattern.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
    let names = [];
    try { names = readdirSync(dirname(path)); } catch {}
    const files = names.filter(name => match.test(name) && (pattern.startsWith('.') || !name.startsWith('.')))
      .sort().map(name => join(dirname(path), name)).filter(file => !check(file));
    if (files.length > MAX_FILES) return { error: `Too many files (${files.length}), at most ${MAX_FILES}` };
    if (files.length) return { files };
    error = 'No files match';
  }
  return { error };
}

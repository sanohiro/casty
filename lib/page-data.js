// Preferences edited by casty's built-in pages. Compare the file revision
// before each edit so another tab or a text editor cannot silently lose work.
import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DEFAULTS, configPath, loadConfig } from './config.js';
import { bookmarkPath, bookmarkRows } from './bookmarks.js';
import { findChrome } from './chrome.js';
import { addressError, nameError, settingError } from './pages/validation.js';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = (message, status = 400, field) => { throw Object.assign(new Error(message), { status, field }); };

function readFile(kind) {
  const path = kind === 'settings' ? configPath : bookmarkPath;
  let text;
  try { text = readFileSync(path, 'utf8'); }
  catch (err) { if (err.code !== 'ENOENT') throw err; }
  let value;
  try { value = text === undefined ? (kind === 'settings' ? {} : []) : JSON.parse(text); }
  catch { fail('The JSON file is invalid. Check it in your editor and reload.', 422); }
  if (!object(value) && !(kind === 'bookmarks' && Array.isArray(value))) {
    fail('The JSON file has an unexpected format. Check it in your editor and reload.', 422);
  }
  return { path, value, version: createHash('sha256').update(text ?? '').digest('hex') };
}

export function readPage(kind) {
  const { value, version } = readFile(kind);
  if (kind === 'bookmarks') {
    const entries = bookmarkRows(value).map(({ id, entry: { name, url } }) => ({ id, name, url }));
    return { version, entries, uniqueNames: !Array.isArray(value) };
  }
  const settings = Object.fromEntries(Object.entries(DEFAULTS).map(([key, fallback]) => [key, value[key] ?? fallback]));
  settings.mouseMode = Number(settings.mouseMode) === 1002 ? 1002 : 1003;
  return { version, settings, defaults: DEFAULTS, hasOverrides: Object.keys(DEFAULTS).some(key => Object.hasOwn(value, key)) };
}

function editBookmarks(raw, { action, id, name, url }) {
  if (!['add', 'edit', 'delete'].includes(action)) fail('Unknown bookmark action.');
  const existing = action !== 'add' && bookmarkRows(raw).find(row => row.id === id)?.entry;
  if (action !== 'add' && !existing) fail('Bookmark no longer exists.', 409);
  if (action !== 'delete') {
    const invalidName = nameError(name);
    if (invalidName) fail(invalidName, 400, 'name');
    name = name.trim();
    const invalidUrl = addressError(url);
    if (invalidUrl && !(action === 'edit' && existing.url === url)) fail(invalidUrl, 400, 'url');
  }
  if (Array.isArray(raw)) {
    if (action === 'add') raw.push({ name, url });
    if (action === 'edit') raw[Number(id)] = { ...raw[Number(id)], name, url };
    if (action === 'delete') raw.splice(Number(id), 1);
    return raw;
  }
  if (action !== 'delete' && (action === 'add' || id !== name) && Object.hasOwn(raw, name)) {
    fail('A bookmark with this name already exists.', 400, 'name');
  }
  const pairs = Object.entries(raw);
  if (action === 'add') pairs.push([name, url]);
  else {
    const index = pairs.findIndex(([key]) => key === id);
    if (action === 'edit') pairs[index] = [name, url];
    else pairs.splice(index, 1);
  }
  return Object.fromEntries(pairs);
}

export function savePage(kind, edit) {
  const file = readFile(kind);
  if (!object(edit) || edit.version !== file.version) fail('This file changed. Reload the page before saving.', 409);
  let value = file.value;
  if (kind === 'settings') {
    if (!object(edit.changes)) fail('Invalid settings.');
    if (edit.reset === true) for (const key of Object.keys(DEFAULTS)) delete value[key];
    for (const [key, next] of Object.entries(edit.changes)) {
      const error = settingError(key, next);
      if (error) fail(error, 400, key);
      if (key === 'headlessShellPath' && next) {
        try { findChrome(next); } catch { fail('Choose an existing executable Chrome Headless Shell file.', 400, key); }
      }
      value[key] = next;
    }
  } else value = editBookmarks(value, edit);

  mkdirSync(dirname(file.path), { recursive: true, mode: 0o700 });
  let target = file.path, mode = 0o600;
  try { target = realpathSync(target); mode = statSync(target).mode & 0o777; }
  catch (err) { if (err.code !== 'ENOENT') throw err; }
  const temp = join(dirname(target), '.casty-' + randomUUID() + '.tmp');
  try {
    writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { mode, flag: 'wx' });
    renameSync(temp, target);
  } finally { rmSync(temp, { force: true }); }
  if (kind === 'settings') {
    const running = loadConfig();
    running.homeUrl = value.homeUrl ?? DEFAULTS.homeUrl;
    running.searchUrl = value.searchUrl ?? DEFAULTS.searchUrl;
  }
  return readPage(kind);
}

// Preferences edited by casty's built-in pages. Compare the file revision
// before each edit so another tab or a text editor cannot silently lose work.
import { closeSync, constants, copyFileSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DEFAULTS, configPath, loadConfig } from './config.js';
import { stripControls } from './terminal-text.js';
import { bookmarkPath, bookmarkPageEntries, bookmarkById, hasBookmarkUrl } from './bookmarks.js';
import { findChrome } from './chrome.js';
import { addressError, nameError, settingError } from './pages/validation.js';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = (message, status = 400, field) => { throw Object.assign(new Error(message), { status, field }); };
const changed = () => fail('This file changed. Review your edits before saving again.', 409);

function readFile(kind, written) {
  const path = kind === 'settings' ? configPath : bookmarkPath;
  let fd, stat, text;
  try {
    fd = openSync(path, 'r');
    stat = fstatSync(fd, { bigint: true });
    text = readFileSync(fd, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink())
      fail('Restore the missing symlink target of ' + basename(path) + ' before saving.', 409);
  } finally { if (fd !== undefined) closeSync(fd); }
  let value;
  try {
    if (text === undefined) value = kind === 'settings' ? {} : [];
    else value = text === written?.text ? written.value : JSON.parse(text);
  } catch { fail('The JSON file is invalid. Check it in your editor and reload.', 422); }
  if (!object(value) && !(kind === 'bookmarks' && Array.isArray(value))) {
    fail('The JSON file has an unexpected format. Check it in your editor and reload.', 422);
  }
  return { path, stat, value, text, version: createHash('sha256').update(text ?? '').digest('hex') };
}

export function readPage(kind) {
  if (kind === 'bookmarks') return readBookmarks();
  const { value, version } = readFile(kind);
  const settings = Object.fromEntries(Object.entries(DEFAULTS).map(([key, fallback]) => [key, value[key] ?? fallback]));
  if (typeof settings.mouseMode === 'string' && /^\d+$/.test(settings.mouseMode)) settings.mouseMode = Number(settings.mouseMode);
  return { version, settings, defaults: DEFAULTS, hasOverrides: Object.keys(DEFAULTS).some(key => Object.hasOwn(value, key)) };
}

function readBookmarks(written) {
  const { value, version } = readFile('bookmarks', written);
  return { version, entries: bookmarkPageEntries(value), uniqueNames: !Array.isArray(value) };
}

// Prepare an ordinary versioned add, including for legacy name-to-URL files.
export function bookmarkEdit(url, title) {
  if (!/^(?:https?|file):\/\//i.test(url) || addressError(url)) fail('Open a web page or file first.');
  const { version, value } = readFile('bookmarks');
  if (hasBookmarkUrl(value, url)) return null;
  const base = stripControls(title ?? '').trim() || url;
  let name = base;
  if (!Array.isArray(value)) {
    // Even malformed entries hidden from the list still own their keys.
    for (let n = 2; Object.hasOwn(value, name); n++) name = base + ' (' + n + ')';
  }
  return { version, action: 'add', name, url };
}

function editBookmarks(raw, { action, id, name, url }) {
  if (!['add', 'edit', 'delete'].includes(action)) fail('Unknown bookmark action.');
  const existing = action !== 'add' && bookmarkById(raw, id);
  if (action !== 'add' && !existing) fail('Bookmark no longer exists.', 409);
  if (action !== 'delete') {
    const invalidName = nameError(name);
    if (invalidName) fail(invalidName, 400, 'name');
    name = name.trim();
    if (typeof url === 'string') url = url.trim();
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
  if (action === 'delete') delete raw[id];
  else if (action === 'add' || name === id) {
    // Define an own key even when the chosen name is "__proto__".
    Object.defineProperty(raw, name, { value: url, enumerable: true });
  } else {
    // Only a rename needs to rebuild the map to preserve key order.
    const renamed = Object.create(null);
    for (const key of Object.keys(raw)) {
      if (key === id) renamed[name] = url;
      else renamed[key] = raw[key];
    }
    return renamed;
  }
  return raw;
}

export function savePage(kind, edit) {
  const file = readFile(kind);
  if (!object(edit) || edit.version !== file.version) changed();
  let value = file.value;
  if (kind === 'settings') {
    if (!object(edit.changes)) fail('Invalid settings.');
    if (edit.reset === true) {
      for (const key of Object.keys(DEFAULTS)) {
        if (key !== 'transport' || !edit.keepTransport) delete value[key];
      }
    }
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
  let target = file.path;
  if (file.stat) {
    try { target = realpathSync(file.path); }
    catch (err) { if (err.code === 'ENOENT') changed(); throw err; }
  }
  let text;
  const temp = join(dirname(target), '.casty-' + randomUUID() + '.tmp');
  try {
    const mode = file.stat ? Number(file.stat.mode & 0o777n) : 0o600;
    text = JSON.stringify(value, null, 2) + '\n';
    writeFileSync(temp, text, { mode, flag: 'wx' });
    if (file.stat) {
      // An editor may write in place, replace the file or retarget a symlink
      // while we prepare the new contents. Check immediately before publishing.
      if (realpathSync(file.path) !== target) changed();
      const current = lstatSync(target, { bigint: true });
      if (current.dev !== file.stat.dev || current.ino !== file.stat.ino ||
          current.ctimeNs !== file.stat.ctimeNs || current.size !== file.stat.size) changed();
      // Some filesystems give two equal-size writes the same timestamp.
      if (readFileSync(target, 'utf8') !== file.text) changed();
      renameSync(temp, target);
    } else {
      // Never replace a file (or symlink) created since the initial read.
      try { linkSync(temp, target); }
      catch (err) {
        // exFAT and some network mounts have no hard links.
        if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'].includes(err.code)) throw err;
        copyFileSync(temp, target, constants.COPYFILE_EXCL);
      }
    }
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'EEXIST') changed();
    throw err;
  } finally { rmSync(temp, { force: true }); }
  if (kind === 'settings') {
    const running = loadConfig();
    for (const key of ['homeUrl', 'searchUrl', 'pdfPaper']) running[key] = settingError(key, value[key]) ? DEFAULTS[key] : value[key];
  }
  // Re-read and hash the published file. Skip parsing our own bookmarks
  // only if their exact serialized text is still on disk.
  return kind === 'bookmarks' ? readBookmarks({ text, value }) : readPage(kind);
}

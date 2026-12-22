// Downloads land in ~/Downloads under their GUID (allowAndName: plain allow
// overwrites a file of the same name). The host, which sees every download
// even after its tab closed, gives each its suggested name.
import { mkdir, open, rename, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, extname, join } from 'node:path';

export const DOWNLOAD_DIR = join(homedir(), 'Downloads');
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i;

// A file name for a page, from its title or host. Safe on any filesystem
// casty can save to, including Windows drives under WSL: no separators,
// reserved or invisible characters, leading dots, trailing dots or spaces.
export function pageFileName(title, url, ext) {
  let host = '';
  try { host = new URL(url).hostname; } catch {}
  const clean = text => [...String(text).normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/[/\\:<>"|?*]/g, '_')
    .replace(/\s+/g, ' ')].slice(0, 100).join('').replace(/^[. ]+|[. ]+$/g, '');
  const stem = clean(title) || clean(host) || 'page';
  return (WINDOWS_RESERVED.test(stem.split('.', 1)[0].trimEnd()) ? '_' : '') + stem + ext;
}

// Numbered like Chrome: "name (1).ext". An exclusive placeholder claims the
// name (no hard links, so any filesystem works) and returns its open handle
// so callers can write without a reopen TOCTOU window.
export async function claimFile(dir, name) {
  await mkdir(dir, { recursive: true });
  let ext = extname(name);
  if (Buffer.byteLength(ext) > 64) ext = '';
  let stem = name.slice(0, name.length - ext.length);
  for (let i = 0; i < 1000;) {
    const suffix = i ? ` (${i})${ext}` : ext;
    const target = join(dir, stem + suffix);
    let handle;
    try { handle = await open(target, 'wx'); }
    catch (err) {
      if (err.code === 'EEXIST') { i++; continue; }
      // Leave room for the counter and extension without splitting a UTF-8 character.
      if (err.code !== 'ENAMETOOLONG') throw err;
      const bytes = Buffer.byteLength(stem + suffix);
      let room = (bytes > 255 ? 255 : Math.floor(bytes * 0.9)) - Buffer.byteLength(suffix);
      let shortened = '';
      for (const ch of stem) {
        room -= Buffer.byteLength(ch);
        if (room < 0) break;
        shortened += ch;
      }
      if (!shortened) throw err;
      stem = shortened.replace(/[. ]+$/g, '');
      if (!stem) throw err;
      if (WINDOWS_RESERVED.test(stem.split('.', 1)[0].trimEnd())) stem = '_' + stem;
      continue;
    }
    return { path: target, handle };
  }
  return null;
}

export async function claimName(dir, name) {
  const claimed = await claimFile(dir, name);
  if (!claimed) return null;
  await claimed.handle.close();
  return claimed.path;
}

export function sanitizeDownloadName(suggestedFilename) {
  const raw = basename(String(suggestedFilename || '')).normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}/\\:<>"|?*]/gu, '_')
    .replace(/^[. ]+|[. ]+$/g, '');
  if (!raw) return 'download';
  const ext = extname(raw);
  const stem = raw.slice(0, raw.length - ext.length).replace(/[. ]+$/g, '');
  if (!stem) return 'download' + ext;
  return (WINDOWS_RESERVED.test(stem.split('.', 1)[0].trimEnd()) ? '_' : '') + stem + ext;
}

export async function saveDownload(guid, suggestedFilename, dir = DOWNLOAD_DIR) {
  if (!guid || basename(guid) !== guid || guid === '.' || guid === '..') throw new Error('Invalid download ID');
  const source = join(dir, guid);
  const name = sanitizeDownloadName(suggestedFilename);
  const target = await claimName(dir, name);
  if (!target) return guid;
  try { await rename(source, target); }
  catch (err) { await unlink(target).catch(() => {}); throw err; }
  return basename(target);
}

// Follow every download of the browser connection and rename it when done.
// saved({ guid, name } | { guid, error }) reports the outcome; settle() waits
// for renames in progress, so quitting leaves no empty placeholder.
export async function trackDownloads(control, { dir = DOWNLOAD_DIR, saved = () => {}, reportError = () => {} } = {}) {
  const names = new Map(), pending = new Set();
  const onBegin = ({ guid, suggestedFilename }) => names.set(guid, suggestedFilename);
  const onProgress = ({ guid, state }) => {
    if (state !== 'completed' && state !== 'canceled') return;
    const name = names.get(guid);
    names.delete(guid);
    if (state !== 'completed' || name === undefined) return;
    const save = saveDownload(guid, name, dir).then(
      name => ({ guid, name }),
      err => ({ guid, error: err.code || err.message }),
    ).then(saved).catch(() => {}).finally(() => pending.delete(save));
    pending.add(save);
  };
  control.on('Browser.downloadWillBegin', onBegin);
  control.on('Browser.downloadProgress', onProgress);
  let enabling;
  const enable = () => enabling ??= control.send('Browser.setDownloadBehavior', {
    behavior: 'allowAndName', downloadPath: dir, eventsEnabled: true,
  }).finally(() => { enabling = null; });
  try {
    await enable();
  } catch (err) {
    control.off('Browser.downloadWillBegin', onBegin);
    control.off('Browser.downloadProgress', onProgress);
    throw err;
  }
  // Chromium 145 resets the shared download policy when a page session closes.
  // The host discovers page targets, so restore it before the next download.
  const restore = () => { void enable().catch(reportError); };
  control.on('Target.targetDestroyed', restore);
  return {
    async settle() { while (pending.size) await Promise.allSettled(pending); },
    dispose() {
      control.off('Browser.downloadWillBegin', onBegin);
      control.off('Browser.downloadProgress', onProgress);
      control.off('Target.targetDestroyed', restore);
      names.clear();
    },
  };
}

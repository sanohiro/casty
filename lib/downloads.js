// Downloads land in ~/Downloads under their GUID (allowAndName: plain allow
// overwrites a file of the same name). The host, which sees every download
// even after its tab closed, gives each its suggested name.
import { open, rename, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, extname, join } from 'node:path';

export const DOWNLOAD_DIR = join(homedir(), 'Downloads');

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
  return (/^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(stem) ? '_' : '') + stem + ext;
}

// Numbered like Chrome: "name (1).ext". An exclusive placeholder claims the
// name (no hard links, so any filesystem works) for the caller to replace.
// Returns its path, or null when every numbered name is taken.
export async function claimName(dir, name) {
  const ext = extname(name);
  let stem = name.slice(0, name.length - ext.length);
  for (let i = 0; i < 1000;) {
    const suffix = i ? ` (${i})${ext}` : ext;
    const target = join(dir, stem + suffix);
    try { await (await open(target, 'wx')).close(); }
    catch (err) {
      if (err.code === 'EEXIST') { i++; continue; }
      // Leave room for the counter and extension without splitting a UTF-8 character.
      if (err.code !== 'ENAMETOOLONG' || Buffer.byteLength(stem + suffix) <= 255) throw err;
      let room = 255 - Buffer.byteLength(suffix);
      let shortened = '';
      for (const ch of stem) {
        room -= Buffer.byteLength(ch);
        if (room < 0) break;
        shortened += ch;
      }
      if (!shortened) throw err;
      stem = shortened;
      continue;
    }
    return target;
  }
  return null;
}

export async function saveDownload(guid, suggestedFilename, dir = DOWNLOAD_DIR) {
  const source = join(dir, guid);
  const name = basename(suggestedFilename || '').replace(/[\x00-\x1f\x7f\\:]/g, '_').replace(/^\.+/, '') || 'download';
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
  const enable = () => control.send('Browser.setDownloadBehavior', {
    behavior: 'allowAndName', downloadPath: dir, eventsEnabled: true,
  });
  try {
    await enable();
  } catch (err) {
    control.off('Browser.downloadWillBegin', onBegin);
    control.off('Browser.downloadProgress', onProgress);
    throw err;
  }
  // Chromium 145 resets the shared download policy when a page session closes.
  // The host discovers page targets, so restore it before the next download.
  control.on('Target.targetDestroyed', () => { void enable().catch(reportError); });
  return { settle: () => Promise.allSettled(pending) };
}

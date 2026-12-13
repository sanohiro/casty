// Downloads land in ~/Downloads under their GUID (allowAndName: plain allow
// overwrites a file of the same name). The host, which sees every download
// even after its tab closed, gives each its suggested name.
import { open, rename, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, extname, join } from 'node:path';

export const DOWNLOAD_DIR = join(homedir(), 'Downloads');

// Numbered like Chrome: "name (1).ext". An exclusive placeholder claims the
// name (no hard links, so any filesystem works), then the file replaces it.
export async function saveDownload(guid, suggestedFilename, dir = DOWNLOAD_DIR) {
  const source = join(dir, guid);
  const name = basename(suggestedFilename || '').replace(/[\x00-\x1f\x7f\\:]/g, '_').replace(/^\.+/, '') || 'download';
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let i = 0; i < 1000; i++) {
    const target = join(dir, i ? `${stem} (${i})${ext}` : name);
    try { await (await open(target, 'wx')).close(); }
    catch (err) { if (err.code === 'EEXIST') continue; throw err; }
    try { await rename(source, target); }
    catch (err) { await unlink(target).catch(() => {}); throw err; }
    return basename(target);
  }
  return guid;
}

// Follow every download of the browser connection and rename it when done
export async function trackDownloads(control, dir = DOWNLOAD_DIR) {
  const names = new Map();
  control.on('Browser.downloadWillBegin', ({ guid, suggestedFilename }) => names.set(guid, suggestedFilename));
  control.on('Browser.downloadProgress', ({ guid, state }) => {
    if (state !== 'completed' && state !== 'canceled') return;
    const name = names.get(guid);
    names.delete(guid);
    if (state === 'completed' && name !== undefined) saveDownload(guid, name, dir).catch(() => {});
  });
  await control.send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: dir, eventsEnabled: true });
}

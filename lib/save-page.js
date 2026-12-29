// /pdf, /shot and /mhtml: save the whole page to the download directory
import { unlink } from 'node:fs/promises';
import { basename } from 'node:path';
import { DOWNLOAD_DIR, claimFile, pageFileName } from './downloads.js';

const SAVE_TIMEOUT = 120_000;
const PAPER = { a4: [8.27, 11.69], letter: [8.5, 11] }; // inches
// A page object, as Chrome writes it ("/Type /Pages" is the page tree)
const PDF_PAGE = Buffer.from('/Type /Page');
const MAX_SHOT_PIXELS = 2 ** 28; // 1 GiB of RGBA in the renderer

async function pageName(client, ext) {
  const { currentIndex, entries } = await client.send('Page.getNavigationHistory');
  const { title = '', url = '' } = entries[currentIndex] ?? {};
  return pageFileName(title, url, ext);
}

// Returns { name, pages }. The PDF is read as a stream: one CDP message
// would hold the whole document in base64.
export async function savePdf(client, { dir = DOWNLOAD_DIR, paper = 'a4' } = {}) {
  const [paperWidth, paperHeight] = PAPER[paper] ?? PAPER.a4;
  const name = await pageName(client, '.pdf');
  const { stream } = await client.send('Page.printToPDF', {
    printBackground: true, preferCSSPageSize: true, paperWidth, paperHeight, transferMode: 'ReturnAsStream',
  }, SAVE_TIMEOUT);
  let target, file, pages = 0;
  let scratch, tail = Buffer.alloc(0);
  try {
    const claimed = await claimFile(dir, name);
    if (!claimed) throw new Error('No free file name');
    target = claimed.path;
    file = claimed.handle;
    for (let eof = false; !eof;) {
      const chunk = await client.send('IO.read', { handle: stream, size: 1 << 20 }, SAVE_TIMEOUT);
      eof = chunk.eof;
      if (chunk.data === '') continue;
      // Decode after the previous tail to find page markers across reads.
      // Keep one byte less than a match including its delimiter.
      const encoding = chunk.base64Encoded ? 'base64' : 'utf8';
      const size = Buffer.byteLength(chunk.data, encoding) + PDF_PAGE.length;
      if (!scratch || scratch.length < size) scratch = Buffer.allocUnsafe(size);
      tail.copy(scratch);
      const written = scratch.write(chunk.data, tail.length, encoding);
      const bytes = scratch.subarray(0, tail.length + written);
      await file.writeFile(bytes.subarray(tail.length)); // write() can stop short on a full disk.

      let at = 0;
      while ((at = bytes.indexOf(PDF_PAGE, at)) !== -1) {
        at += PDF_PAGE.length;
        if (at < bytes.length && !/\w/.test(String.fromCharCode(bytes[at]))) {
          pages++;
          at++;
        }
      }
      tail = bytes.subarray(-PDF_PAGE.length);
    }
    const closing = file;
    file = null;
    await closing.close();
  } catch (err) {
    await file?.close().catch(() => {});
    file = null;
    if (target) await unlink(target).catch(() => {});
    throw err;
  } finally {
    client.send('IO.close', { handle: stream }).catch(() => {});
  }
  return { name: basename(target), pages };
}

// Returns { name, width, height } in image pixels
export async function saveShot(client, { dir = DOWNLOAD_DIR, zoom = 1 } = {}) {
  const { cssContentSize } = await client.send('Page.getLayoutMetrics');
  const width = Math.max(1, Math.ceil(cssContentSize.width));
  const height = Math.max(1, Math.ceil(cssContentSize.height));
  if (width * height * zoom * zoom > MAX_SHOT_PIXELS) throw new Error('Page too large for /shot, try /pdf');
  const name = await pageName(client, '.png');
  let { data } = await client.send('Page.captureScreenshot', {
    format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 },
  }, SAVE_TIMEOUT);
  const png = Buffer.from(data || '', 'base64');
  data = null;
  if (png.length < 24) throw new Error('Empty screenshot');
  const saved = await writePage(dir, name, png);
  return { name: saved, width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

export async function saveMhtml(client, { dir = DOWNLOAD_DIR } = {}) {
  const name = await pageName(client, '.mhtml');
  const { data } = await client.send('Page.captureSnapshot', { format: 'mhtml' }, SAVE_TIMEOUT);
  if (!data) throw new Error('Empty archive');
  return { name: await writePage(dir, name, data) };
}

async function writePage(dir, name, data) {
  const claimed = await claimFile(dir, name);
  if (!claimed) throw new Error('No free file name');
  let file = claimed.handle;
  try {
    if (typeof data === 'string') {
      for (let at = 0; at < data.length;) {
        let end = Math.min(data.length, at + 1024 * 1024);
        if (end < data.length && /[\ud800-\udbff]/.test(data[end - 1])) end--;
        await file.writeFile(data.slice(at, end));
        at = end;
      }
    } else await file.writeFile(data);
    const closing = file;
    file = null;
    await closing.close();
  } catch (err) {
    await file?.close().catch(() => {});
    await unlink(claimed.path).catch(() => {});
    throw err;
  }
  return basename(claimed.path);
}

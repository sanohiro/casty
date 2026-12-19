// /pdf and /shot: save the whole page to the download directory
import { open, unlink, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { DOWNLOAD_DIR, claimName, pageFileName } from './downloads.js';

const SAVE_TIMEOUT = 120_000;
const PAPER = { a4: [8.27, 11.69], letter: [8.5, 11] }; // inches
// A page object, as Chrome writes it ("/Type /Pages" is the page tree)
const PDF_PAGE = /\/Type \/Page[^s\w]/g;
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
  let target, file, pages = 0, tail = '';
  try {
    target = await claimName(dir, name);
    if (!target) throw new Error('No free file name');
    file = await open(target, 'w');
    for (let eof = false; !eof;) {
      const chunk = await client.send('IO.read', { handle: stream, size: 1 << 20 }, SAVE_TIMEOUT);
      eof = chunk.eof;
      const bytes = Buffer.from(chunk.data, chunk.base64Encoded ? 'base64' : 'utf8');
      await file.write(bytes);
      // The tail is one short of a match, so none is counted twice
      const text = tail + bytes.toString('latin1');
      pages += text.match(PDF_PAGE)?.length ?? 0;
      tail = text.slice(-11);
    }
  } catch (err) {
    await file?.close().catch(() => {});
    file = null;
    if (target) await unlink(target).catch(() => {});
    throw err;
  } finally {
    await file?.close();
    client.send('IO.close', { handle: stream }).catch(() => {});
  }
  return { name: basename(target), pages };
}

// Returns { name, width, height } in image pixels
export async function saveShot(client, { dir = DOWNLOAD_DIR, zoom = 1 } = {}) {
  const { cssContentSize } = await client.send('Page.getLayoutMetrics');
  const width = Math.ceil(cssContentSize.width), height = Math.ceil(cssContentSize.height);
  if (width * height * zoom * zoom > MAX_SHOT_PIXELS) throw new Error('Page too large for /shot, try /pdf');
  const name = await pageName(client, '.png');
  const { data } = await client.send('Page.captureScreenshot', {
    format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 },
  }, SAVE_TIMEOUT);
  const png = Buffer.from(data, 'base64');
  const target = await claimName(dir, name);
  if (!target) throw new Error('No free file name');
  try { await writeFile(target, png); }
  catch (err) { await unlink(target).catch(() => {}); throw err; }
  return { name: basename(target), width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

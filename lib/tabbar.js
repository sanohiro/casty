import { pageWatch } from './page-watch.js';
// The same cell layout draws the bottom row and resolves its mouse targets.
import { padEndByWidth, stripControls } from './urlbar.js';
import { kittyAt, wrapKitty, windowImageId } from './kitty.js';
import { dark, light } from './tab-art.js';

const bg = color => `\x1b[48;2;${color}m`;
const fg = color => `\x1b[38;2;${color}m`;

// Cache only labels that need URL parsing or Unicode handling.
const labels = new WeakMap();
function tabLabel(tab, width, selected) {
  const text = tab.title || tab.url || 'New tab';
  const isUrl = text === tab.url;
  const dialog = !selected && !!tab.input?.hasDialog;
  let label = text.slice(0, 256);
  const plain = !isUrl && !/[^\x20-\x7e]/.test(label);
  const last = !plain && labels.get(tab);
  if (last && last.text === text && last.width === width && last.isUrl === isUrl && last.dialog === dialog)
    return last.label;

  if (isUrl) {
    try { label = new URL(text.slice(0, 2048)).hostname.slice(0, 256) || label; } catch {}
  }
  if (!plain) label = stripControls(label).replace(/(?!\u200d)\p{Cf}/gu, '');
  label = label.trim() || 'New tab';
  label = padEndByWidth(dialog ? '! ' + label : label, width, true);
  // Do not retain a potentially multi-megabyte data URL.
  if (!plain && text.length <= 2048) labels.set(tab, { text, isUrl, width, dialog, label });
  return label;
}

export function layoutTabs(tabs, active, cols, scheme) {
  const { base, selectedBg, ink, divider, globe, leftEdge, rail, rightEdge } = scheme === 'dark' ? dark : light;
  const hits = [], images = new Map(), buttons = new Map();
  const items = [...tabs.values()];
  const room = Math.max(0, cols - 2);
  const overflow = cols >= 4 && items.length > Math.max(1, Math.floor(room / 9));
  const arrowWidth = cols >= 25 ? 3 : 1;
  const tabRoom = overflow ? cols - 1 - 2 * arrowWidth : room;
  const visible = Math.min(items.length, Math.max(1, Math.floor(tabRoom / 9)));
  const index = items.findIndex(tab => tab === active);
  const start = Math.max(0, Math.min(index - Math.floor(visible / 2), items.length - visible));
  const limit = Math.min(25, Math.floor(tabRoom / visible));
  const background = bg(base), edge = background + ' ', normal = background + fg(ink);
  let line = normal, col = 1;
  const shown = items.slice(start, start + visible);
  function appendArrow(symbol, target, pendingDialog) {
    const glyph = target ? symbol : ' ';
    const arrow = pendingDialog ? `\x1b[1;4m${glyph}\x1b[22;24m` : glyph;
    line += arrowWidth === 3 ? ` ${arrow} ` : arrow;
    if (target) {
      const action = { name: 'tab_select', id: target.id };
      for (let i = 0; i < arrowWidth; i++) buttons.set(col + i, action);
    }
    col += arrowWidth;
  }
  if (overflow) appendArrow('‹', items[start - 1], items.slice(0, start).some(tab => tab.input?.hasDialog));
  // The rail and moving corners have fixed IDs. Each visible slot owns its icon and divider.
  images.set(2997, { col: 1, cells: cols, art: rail });
  for (const [i, tab] of shown.entries()) {
    if (!limit) break;
    const selected = tab === active;
    const color = selected ? bg(selectedBg) : background;
    const closeSpace = limit >= 6;
    const close = selected && closeSpace;
    const hasIcon = limit >= 9;
    const gap = limit >= 12 ? ' ' : '';
    const caps = limit >= 5;
    const overhead = (caps ? 2 : 0) + (hasIcon ? 2 + gap.length : 0) + (closeSpace ? 2 : 0);
    const label = tabLabel(tab, limit - overhead, selected);
    const end = col + limit - 1;
    hits.push({ start: col, end, id: tab.id, close: close ? end - (caps ? 1 : 0) : 0 });
    if (hasIcon) {
      const art = tab.icon ? { width: 16, height: 16, data: tab.icon } : globe;
      images.set(3000 + i * 2, { col: col + 1, cells: 2, art });
    }
    if (caps && selected) {
      images.set(2998, { col, cells: 1, art: leftEdge });
      images.set(2999, { col: end, cells: 1, art: rightEdge });
    } else if (caps && shown[i + 1] && shown[i + 1] !== active) {
      images.set(3001 + i * 2, { col: end, cells: 1, art: divider });
    }
    if (caps) line += edge;
    line += color + (hasIcon ? '  ' + gap : '') + label + (close ? ' ×' : closeSpace ? '  ' : '');
    if (caps) line += edge;
    col = end + 1;
  }
  line += normal;
  if (overflow) {
    // Keep the arrows in place as the selected tab moves through the strip.
    const rightCol = cols - arrowWidth;
    line += ' '.repeat(rightCol - col);
    col = rightCol;
    appendArrow('›', items[start + visible], items.slice(start + visible).some(tab => tab.input?.hasDialog));
  }
  const plus = Math.min(cols, col + 1);
  line += (plus > col ? ' ' : '') + '+';
  buttons.set(plus, { name: 'tab_new' });
  return { line, hits, plus, images, buttons };
}

export class TabBar {
  draw(tabs, active, cols, row, force = false, scheme) {
    const previous = this.layout;
    const layout = row ? layoutTabs(tabs, active, cols, scheme) : null;
    this.layout = layout;
    if (!layout && !previous) return;
    let out = '';
    const oldRow = this.row;
    const redraw = force || oldRow !== row || this.cols !== cols;
    this.row = row;
    this.cols = cols;
    for (const id of previous?.images.keys() || []) {
      if (!layout?.images.has(id)) out += wrapKitty(`\x1b_Ga=d,d=I,i=${windowImageId(id)},q=2;\x1b\\`);
    }
    if (!row && oldRow) out += `\x1b[${oldRow};1H\x1b[0m\x1b[2K`;
    if (layout) {
      if (redraw || layout.line !== previous?.line)
        out += `\x1b[${row};1H${layout.line}${layout.plus < cols ? '\x1b[K' : ''}\x1b[0m`;
      for (const [id, { col, cells, art }] of layout.images) {
        const old = previous?.images.get(id);
        if (!redraw && old?.col === col && old.cells === cells && old.art.data === art.data) continue;
        out += kittyAt(row, col, `\x1b_Ga=T,t=d,f=32,s=${art.width},v=${art.height},C=1,q=2,i=${windowImageId(id)},c=${cells},r=1;${art.data}\x1b\\`);
      }
    }
    if (out) process.stdout.write('\x1b7' + out + '\x1b8');
  }

  action(col, middle) {
    if (!this.layout) return null;
    const { hits, buttons } = this.layout;
    const tab = hits.find(t => t.start <= col && col <= t.end);
    if (tab) return { name: middle || col === tab.close ? 'tab_close' : 'tab_select', id: tab.id };
    return middle ? null : buttons.get(col) || null;
  }
}

// Chrome loads the site's own icon under the page's normal origin and CSP rules.
export async function pageIcon(expectedUrl) {
  if (!['http:', 'https:'].includes(location.protocol)) return '';
  const icon = document.querySelector('link[rel~="icon" i]');
  if ((icon?.href || '') !== expectedUrl) return '';
  const img = new Image();
  img.crossOrigin = 'anonymous';
  // Removing src alone can leave decode() pending in Chromium.
  const loaded = await new Promise(resolve => {
    const timer = setTimeout(() => finish(false), 4500);
    function finish(ok) {
      clearTimeout(timer);
      img.onload = img.onerror = null;
      if (!ok) img.removeAttribute('src');
      resolve(ok);
    }
    img.onload = () => finish(true);
    img.onerror = () => finish(false);
    img.src = icon?.href || new URL('/favicon.ico', location.origin).href;
  });
  if (!loaded) return '';
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, 16, 16);
  return btoa(String.fromCharCode(...ctx.getImageData(0, 0, 16, 16).data));
}

const TITLE_SUFFIX = ' | casty';
const TITLE_BYTES = 255 - Buffer.byteLength(TITLE_SUFFIX); // Ghostty's OSC title limit.
let titleSegmenter;
export function windowTitle(title = '') {
  const text = stripControls(title).trim();
  const bytes = Buffer.byteLength(text);
  if (bytes <= TITLE_BYTES) return text ? text + TITLE_SUFFIX : 'casty';
  if (bytes === text.length) return text.slice(0, TITLE_BYTES) + TITLE_SUFFIX;
  // Find the longest UTF-16 prefix that fits. A split surrogate counts
  // as three bytes, still less than the four bytes of the complete pair.
  let start = 0, end = Math.min(text.length, TITLE_BYTES + 1);
  while (end - start > 1) {
    const mid = (start + end) >> 1;
    if (Buffer.byteLength(text.slice(0, mid)) <= TITLE_BYTES) start = mid;
    else end = mid;
  }
  titleSegmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const cut = titleSegmenter.segment(text).containing(start).index;
  return cut ? text.slice(0, cut) + TITLE_SUFFIX : 'casty';
}

export function watchTabMetadata(client, current) {
  return pageWatch(client, current, nextTabMetadata, true);
}

// Wait for title or icon changes without polling the page or watching its body.
export function nextTabMetadata(previous) {
  const read = () => {
    let icon = document.querySelector('link[rel~="icon" i]')?.href || '';
    if (icon.length > 65536) icon = '';
    const title = document.title.slice(0, 256);
    if (icon !== previous?.icon) return { title, icon };
    if (title !== previous.title) return icon ? { title } : { title, icon };
  };
  const current = read();
  if (current) return current;
  return new Promise(resolve => {
    const observer = new MutationObserver(records => {
      const value = read();
      if (value) finish(value);
      else if (records.some(r => r.type === 'childList' && r.target !== document.querySelector('title'))) observe();
    });
    function observe() {
      observer.disconnect();
      // document.open() clears listeners but the observer survives.
      window.addEventListener('pagehide', leave, { once: true });
      observer.observe(document, { childList: true });
      if (document.documentElement) observer.observe(document.documentElement, { childList: true });
      const head = document.head;
      if (!head) return;
      observer.observe(head, { childList: true });
      const title = head.querySelector('title');
      if (title) observer.observe(title, { childList: true, characterData: true, subtree: true });
      for (const link of head.querySelectorAll('link, base'))
        observer.observe(link, { attributes: true, attributeFilter: ['href', 'rel'] });
    }
    function finish(value) {
      observer.disconnect();
      window.removeEventListener('pagehide', leave);
      resolve(value);
    }
    const leave = () => finish(null);
    observe();
  });
}

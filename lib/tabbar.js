// The same cell layout draws the bottom row and resolves its mouse targets.
import { charWidth, padEndByWidth, stripControls } from './urlbar.js';
import { kittyAt, wrapKitty } from './kitty.js';

const base = '211;219;229', pill = '255;255;255', ink = '33;46;61';
const bg = color => `\x1b[48;2;${color}m`;
const fg = color => `\x1b[38;2;${color}m`;

export function layoutTabs(tabs, active, cols) {
  const hits = [], icons = [];
  const items = [...tabs.values()];
  const room = Math.max(0, cols - 2);
  const visible = Math.min(items.length, Math.max(1, Math.floor(room / 9)));
  const index = items.findIndex(tab => tab === active);
  const start = Math.max(0, Math.min(index - Math.floor(visible / 2), items.length - visible));
  const limit = Math.min(25, Math.floor(room / visible));
  let line = bg(base) + fg(ink), col = 1;
  for (const tab of items.slice(start, start + visible)) {
    if (!limit) break;
    const selected = tab === active;
    const color = selected ? pill : base;
    const closeSpace = limit >= 6;
    const close = selected && closeSpace;
    const hasIcon = tab.icon && limit >= 9;
    const caps = limit >= 5;
    const overhead = (caps ? 2 : 0) + (hasIcon ? 2 : 0) + (closeSpace ? 2 : 0);
    let label = tab.title || tab.url || 'New tab';
    if (label === tab.url) {
      try { label = new URL(label).hostname || label; } catch {}
    }
    label = stripControls(label.slice(0, 256)).replace(/[\p{Cf}]/gu, '').trim() || 'New tab';
    const width = Math.min(limit - overhead, [...label].reduce((n, ch) => n + charWidth(ch.codePointAt(0)), 0));
    const end = col + overhead + width - 1;
    hits.push({ start: col, end, id: tab.id, close: close ? end - (caps ? 1 : 0) : 0 });
    if (hasIcon) icons.push({ col: col + Number(caps), data: tab.icon });
    if (caps) line += fg(color) + '\ue0b6';
    line += bg(color) + fg(ink) + (hasIcon ? '  ' : '') + padEndByWidth(label, width) + (close ? ' ×' : closeSpace ? '  ' : '');
    if (caps) line += bg(base) + fg(color) + '\ue0b4';
    col = end + 1;
  }
  const plus = Math.min(cols, col + 1);
  line += bg(base) + fg(ink) + (plus > col ? ' ' : '') + '+';
  return { line, hits, plus, icons };
}

export class TabBar {
  draw(tabs, active, cols, row, force = false) {
    const previous = this.layout;
    const layout = row ? layoutTabs(tabs, active, cols) : null;
    this.layout = layout;
    if (!layout && !previous) return;
    const key = JSON.stringify([row, cols, layout]);
    if (!force && key === this.key) return;
    this.key = key;
    let out = '\x1b7';
    const oldRow = this.row;
    this.row = row;
    const changed = (icon, i) => {
      const old = previous?.icons[i];
      return force || oldRow !== row || old?.data !== icon.data || old.col !== icon.col;
    };
    for (let i = layout?.icons.length || 0; i < (previous?.icons.length || 0); i++)
      out += wrapKitty(`\x1b_Ga=d,d=I,i=${3000 + i},q=2;\x1b\\`);
    if (!row && oldRow) out += `\x1b[${oldRow};1H\x1b[0m\x1b[2K`;
    if (layout) {
      out += `\x1b[${row};1H${layout.line}${layout.plus < cols ? '\x1b[K' : ''}\x1b[0m`;
      layout.icons.forEach((icon, i) => {
        if (!changed(icon, i)) return;
        const { col, data } = icon;
        out += kittyAt(row, col, `\x1b_Ga=T,t=d,f=32,s=16,v=16,C=1,q=2,i=${3000 + i},c=2,r=1;${data}\x1b\\`);
      });
    }
    process.stdout.write(out + '\x1b8');
  }

  action(col, middle) {
    if (!this.layout) return null;
    const { hits, plus } = this.layout;
    const tab = hits.find(t => t.start <= col && col <= t.end);
    if (tab) return { name: middle || col === tab.close ? 'tab_close' : 'tab_select', id: tab.id };
    if (!middle && col === plus) return { name: 'tab_new' };
    return null;
  }
}

// Chrome loads the site's own icon under the page's normal origin and CSP rules.
export async function pageIcon() {
  if (!['http:', 'https:'].includes(location.protocol)) return '';
  const icon = document.querySelector('link[rel~="icon" i]');
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = icon?.href || new URL('/favicon.ico', location.origin).href;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, 16, 16);
  return btoa(String.fromCharCode(...ctx.getImageData(0, 0, 16, 16).data));
}

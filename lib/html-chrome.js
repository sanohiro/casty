// The browser chrome is rendered by a separate local, opaque-origin target.
// No HTML, CSS, JS or capability from the visited page executes here.
import { CDPClient } from './cdp.js';
import { kittyAt, wrapKitty, windowImageId } from './kitty.js';
import { layoutTabs } from './tabbar.js';
import { stripControls } from './terminal-text.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const plain = value => stripControls(String(value ?? '').replace(/\x1b\[[0-9;]*m/g, ''));
const short = (value, n = 2048) => plain(String(value ?? '').slice(0, n));
function editMarkup(line) {
  // The upstream editor emits SGR for completion/selection. Interpret only
  // inverse-selection state; all other content is escaped, never executable.
  let selected=false, out='';
  for (const token of String(line || '').split(/(\x1b\[[0-9;]*m)/)) {
    if (token.startsWith('\x1b[')) {
      const flags=token.slice(2,-1).split(';');
      if (flags.includes('0') || flags.includes('27')) selected=false;
      if (flags.includes('7')) selected=true;
    } else {
      const text=escape(plain(token));
      out+=selected?`<span class="selection">${text}</span>`:text;
    }
  }
  return out;
}
const NAV = [['back', '‹', 'Back'], ['forward', '›', 'Forward'], ['reload', '⟳', 'Reload'], ['home', '⌂', 'Home']];

export function chromeRows(rows) { return rows >= 6 ? 4 : 2; }
export function toolbarActionAt(col, cols) {
  if (cols >= 12 && col > cols - 4) return 'menu';
  if (cols >= 12 && col > cols - 8) return 'bookmarks';
  if (cols < 32) return 'url_bar';
  return col <= 16 ? NAV[Math.floor((Math.max(1, col) - 1) / 4)]?.[0] : 'url_bar';
}
export function menuLayout(g, items, selected) {
  const available = g.rows - chromeRows(g.rows);
  const width = Math.min(30, g.cols);
  if (!items?.length || available < 1 || width < 8) return null;
  const rowHeight = available >= items.length * 2 ? 2 : 1;
  const count = Math.min(items.length, Math.floor(available / rowHeight));
  const start = Math.max(0, Math.min(items.length - count, selected - count + 1));
  return {rect:{col:g.cols-width+1,row:chromeRows(g.rows)+1,width,height:count*rowHeight},
    items:items.slice(start,start+count),start,rowHeight};
}
export function menuAction(layout, col, row) {
  if (!layout) return null;
  const {rect,items,rowHeight} = layout;
  if (col < rect.col || col >= rect.col+rect.width || row < rect.row || row >= rect.row+rect.height) return null;
  return items[Math.floor((row-rect.row)/rowHeight)]?.action || null;
}
export function modalRect(g) {
  const width = Math.min(68, g.cols - 2);
  const height = Math.min(10, g.rows - chromeRows(g.rows) - 1);
  if (width < 18 || height < 4) return null;
  return { col: Math.floor((g.cols - width) / 2) + 1,
    row: chromeRows(g.rows) + Math.floor((g.rows - chromeRows(g.rows) - height) / 2) + 1,
    width, height };
}
export function modalAction(rect, col, row, type) {
  if (!rect || col < rect.col || col >= rect.col + rect.width || row < rect.row || row >= rect.row + rect.height) return null;
  if (row < rect.row + rect.height - 2)
    return type === 'prompt' && row >= rect.row + rect.height - 3 ? 'input' : 'body';
  if (type !== 'alert' && col < rect.col + Math.floor(rect.width / 2)) return 'cancel';
  return 'accept';
}

function px(g, row, col, width, height) {
  return `left:${(col - 1) * g.cellWidth}px;top:${(row - 1) * g.cellHeight}px;width:${width * g.cellWidth}px;height:${height * g.cellHeight}px`;
}
function box(g, col, count, label, cls, title = '') {
  return `<div class="${cls}" title="${escape(title)}" style="left:${(col - 1) * g.cellWidth}px;width:${count * g.cellWidth}px">${escape(label)}</div>`;
}

// Convert a bounded RGBA favicon (or the upstream globe) into a safe SVG
// image. Values are numeric pixels, not markup taken from the visited page.
function iconHTML(g, id, art, col) {
  if (![16,24].includes(art.width) || art.height !== art.width || typeof art.data !== 'string') return '';
  const bytes=Buffer.from(art.data,'base64');
  if (bytes.length !== art.width*art.height*4) return '';
  let pixels='';
  for(let i=0;i<art.width*art.height;i++) {
    const [r,g,b,a]=bytes.subarray(i*4,i*4+4);
    if(a) pixels+=`<rect x="${i%art.width}" y="${Math.floor(i/art.width)}" width="1" height="1" fill="rgb(${r},${g},${b})" opacity="${a/255}"/>`;
  }
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 ${art.width} ${art.height}">${pixels}</svg>`;
  return `<img class="favicon" data-icon-id="${id}" data-rgba="${bytes.toString('base64')}" style="left:${(col-1)*g.cellWidth}px;width:${g.cellWidth*2}px" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}">`;
}
function tabsHTML(g, tabs, active, layout) {
  if (!layout) return '';
  const shown = layout.hits.map(hit => {
    const tab = tabs.find(item => item.id === hit.id);
    const selected = tab?.id === active;
    const label = short(tab?.title || tab?.url || 'New tab', 256);
    const icon = [...layout.images].find(([, image]) => image.cells === 2 && image.col === hit.start + 1);
    const iconMarkup = icon ? iconHTML(g,icon[0],icon[1].art,icon[1].col) : '';
    return box(g, hit.start, hit.end - hit.start + 1, (tab?.dialog && !selected ? '! ' : '') + label,
      'tab ' + (selected ? 'selected ' : '') + (iconMarkup ? 'with-icon' : ''), label) + iconMarkup +
      (hit.close ? box(g, hit.close, 1, '×', 'close', 'Close tab') : '');
  });
  const buttonGroups = new Map();
  for (const [col, action] of layout.buttons) {
    const key = action.name + ':' + (action.id || '');
    const existing = buttonGroups.get(key);
    if (existing) existing.width++;
    else buttonGroups.set(key, { col, width: 1, action });
  }
  for (const { col, width, action } of buttonGroups.values()) {
    const label = action.name === 'tab_new' ? '+' : (col < g.cols / 2 ? '‹' : '›');
    shown.push(box(g, col, width, label, 'tab-button', action.name === 'tab_new' ? 'New tab' : 'More tabs'));
  }
  return shown.join('');
}

export function chromeDocument(g, state) {
  const rows = chromeRows(g.rows), tabRows = rows / 2;
  const w = g.cols * g.cellWidth, h = tabRows * g.cellHeight;
  const f = Math.max(9, Math.min(20, g.cellHeight * .74));
  const { tabs = [], active, layout, bar = {}, scheme } = state;
  const mode = bar.mode;
  const rect = bar.dialog && modalRect(g);
  const menu = mode === 'menu' && menuLayout(g,bar.menu,bar.menuIndex);
  let row;
  if (mode === 'normal' || mode === 'menu') {
    const wide = g.cols >= 32, buttons = g.cols >= 12;
    const start = wide ? 17 : 1;
    const icons = buttons ? box(g,g.cols-7,4,'☆','nav favorite','Bookmarks') +
      `<div class="nav hamburger ${mode==='menu'?'selected-menu':''}" title="Menu" style="left:${(g.cols-4)*g.cellWidth}px;width:${4*g.cellWidth}px"><span></span></div>` : '';
    row = (wide ? NAV.map(([, label, title], i) => box(g,1+i*4,4,label,'nav',title)).join(''):'') +
      box(g,start,g.cols-start+1-(buttons?8:0),(bar.loading?'◌ ':'')+short((bar.media||'')+(bar.status||bar.address)),'address',bar.address) + icons;
  } else if (rect) {
    row = box(g, 1, g.cols, 'Dialog · ' + short(bar.address), 'address');
  } else {
    row = `<div class="edit" style="left:0;width:100%">${editMarkup(bar.line)}</div>`;
    if (mode === 'edit' && bar.cursorCol && !rect)
      row += `<div class="caret" style="left:${(bar.cursorCol - 1) * g.cellWidth}px"></div>`;
  }
  let modal = '';
  if (rect) {
    const p = bar.dialog;
    const isPrompt = p.type === 'prompt';
    const chars = [...new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(short(p.value,4096))].map(x=>x.segment);
    const cursor = Math.min(chars.length,p.cursor||0);
    const start = Math.max(0,cursor-rect.width+6);
    const value = chars.slice(start,start+rect.width-4).map((ch,i) =>
      (i+start===cursor ? '<span class="cursor"></span>' : '')+escape(ch)).join('') +
      (cursor===chars.length ? '<span class="cursor"></span>' : '');
    modal = `<section class="modal" style="${px(g, rect.row, rect.col, rect.width, rect.height)}">
      <h2>${escape(p.type === 'beforeunload' ? 'Leave page?' : p.type === 'prompt' ? 'Prompt' : p.type === 'media' ? 'Permission request' : p.type === 'confirm' ? 'Confirm' : 'Message')}</h2>
      <div class="origin">${escape(short(p.sourceUrl || bar.address, 512))}${p.pages > 1 ? ' · ' + p.page + '/' + p.pages + ' ‹ ›' : ''}</div>
      <div class="message">${escape(short(p.message, 4096))}</div>
      ${isPrompt ? `<div class="value ${p.selectAll ? 'selection' : ''}">${value || ' '}</div>` : ''}
      <div class="actions">${p.type !== 'alert' ? '<div class="cancel">'+(p.type==='media'?'Deny · Esc':'Cancel · Esc')+'</div>' : ''}<div class="confirm">${p.type==='media'?'Allow · F2':'OK · Enter'}</div></div>
      </section>`;
  }
  const popup = menu ? `<section class="popup" style="${px(g,menu.rect.row,menu.rect.col,menu.rect.width,menu.rect.height)}">${menu.items.map((item,i)=>`<div class="menu-entry ${menu.start+i===bar.menuIndex?'selected-menu':''}" style="height:${menu.rowHeight*g.cellHeight}px">${escape(item.label)}</div>`).join('')}</section>` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><title>Casty local chrome</title><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>
    *{box-sizing:border-box}html,body{margin:0;overflow:hidden;font-family:system-ui,sans-serif;background:transparent;color:var(--ink);font-size:${f}px}
    body{--base:#272c38;--panel:#353d4c;--selected:#53657f;--ink:#f1f5fb;--muted:#a9b8cb;--field:#1c2330;--accent:#70b9ee;--border:#526078}
    body.light{--base:#d5dde9;--panel:#f0f3f8;--selected:#ffffff;--ink:#25364c;--muted:#506179;--field:#ffffff;--accent:#156caa;--border:#a8b7cc}
    .strip,.toolbar{position:absolute;width:${w}px;height:${h}px;overflow:hidden}
    .strip{top:0;background:var(--base);border-bottom:1px solid var(--border)}
    .toolbar{top:${h}px;background:var(--panel);border-bottom:1px solid var(--border)}
    .tab,.close,.tab-button,.nav,.address,.edit{position:absolute;display:flex;align-items:center;overflow:hidden;white-space:nowrap;height:100%}
    .tab{height:calc(100% - 3px);margin-top:3px;padding:0 ${Math.max(4,g.cellWidth)}px;display:block;line-height:${h - 3}px;background:var(--panel);border:1px solid var(--base);border-radius:8px 8px 0 0;text-overflow:ellipsis}
    .favicon{position:absolute;height:55%;object-fit:contain;top:24%;pointer-events:none}.tab.with-icon{padding-left:${g.cellWidth*3}px}
    .tab.selected{background:var(--selected);font-weight:600;padding-right:${g.cellWidth*2}px}
    .close,.tab-button,.nav{justify-content:center;font-size:${Math.max(11, f*1.35)}px;font-weight:600;color:var(--ink)}
    .close{background:var(--selected);border-radius:5px;height:60%;top:20%;font-size:${f}px}
    .tab-button{color:var(--accent)}
    .nav{border-right:1px solid var(--border)}.nav.selected-menu{background:var(--selected);color:var(--ink)}
    .hamburger span{width:16px;height:2px;background:currentColor;box-shadow:0 -5px currentColor,0 5px currentColor}
    .favorite{color:var(--accent)}
    .popup{position:absolute;background:var(--panel);border:1px solid var(--border);border-radius:0 0 7px 7px;overflow:hidden}
    .menu-entry{display:flex;align-items:center;padding:0 10px;overflow:hidden;white-space:nowrap;color:var(--ink);border-bottom:1px solid var(--border)}
    .selected-menu{background:var(--selected)}
    .address{height:70%;top:15%;border-radius:8px;background:var(--field);border:1px solid var(--border);padding:0 10px;color:var(--ink);display:block;line-height:${h*.7-2}px;text-overflow:ellipsis}
    .edit{white-space:pre;font-family:"DejaVu Sans Mono",monospace;font-size:${g.cellWidth / .602}px;background:var(--field);color:var(--ink)}
    .caret{position:absolute;top:20%;height:60%;width:2px;background:var(--accent)}
    .modal{position:absolute;background:var(--panel);color:var(--ink);border:2px solid var(--accent);border-radius:8px;display:flex;flex-direction:column;overflow:hidden;padding:${g.cellHeight*.3}px ${g.cellWidth}px ${g.cellHeight*2+.3*g.cellHeight}px}
    .modal h2{margin:0;font-size:${f*1.15}px;line-height:1.2}
    .origin{color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:${Math.max(9,f*.8)}px}
    .message{flex:1;white-space:pre-wrap;overflow:hidden;overflow-wrap:anywhere;line-height:1.15}
    .value{font-family:"DejaVu Sans Mono",monospace;font-size:${g.cellWidth/.602}px;flex:none;background:var(--field);white-space:pre;overflow:hidden;border:1px solid var(--border);padding:2px 6px;min-height:${g.cellHeight}px}
    .selection{color:#fff;background:#245d93}
    .cursor{display:inline-block;width:2px;height:1em;background:var(--accent)}
    .actions{position:absolute;bottom:0;left:0;right:0;height:${g.cellHeight*2}px;display:flex;border-top:1px solid var(--border)}
    .actions div{flex:1;display:grid;place-items:center}
    .cancel{background:var(--base)}.confirm{background:#176a9b;color:#fff}
  </style></head><body class="${scheme === 'light' ? 'light' : 'dark'}">
  <div class="strip">${tabsHTML(g,tabs,active,layout)}</div><div class="toolbar">${row}</div>${modal}${popup}</body></html>`;
}

const CHUNK = 4096;
function erase(id) { return id ? wrapKitty(`\x1b_Ga=d,d=I,i=${id},q=2;\x1b\\`) : ''; }
function imageAt(data, id, rect) {
  let seq = '';
  for (let i=0; i<data.length; i+=CHUNK) {
    const more = i+CHUNK < data.length ? 1 : 0;
    const params = i ? `m=${more}` : `a=T,t=d,f=100,q=2,C=1,z=5,i=${id},c=${rect.width},r=${rect.height},m=${more}`;
    const part = `\x1b_G${params};${data.slice(i,i+CHUNK)}\x1b\\`;
    seq += i ? wrapKitty(part) : kittyAt(rect.row,rect.col,part);
  }
  return seq;
}

// One independent CDP target per terminal window. Only trusted local HTML is
// sent there; input actions remain in the terminal process and use existing CDP.
export class HtmlChrome {
  constructor(peer, browser, geometry, onError = () => {}) {
    this.peer = peer; this.browser = browser; this.geometry = geometry; this.onError = onError;
    this.state = {}; this.ids = [0,0]; this.serial = 0;
  }
  async start() {
    this.id = await this.peer.request('createChrome');
    this.client = new CDPClient();
    this.client.on('error', this.onError);
    await this.client.connect(`ws://127.0.0.1:${this.browser.port}/devtools/page/${this.id}`);
    await this.client.send('Runtime.runIfWaitingForDebugger');
    await this.client.send('Emulation.setDefaultBackgroundColorOverride',{color:{r:0,g:0,b:0,a:0}});
    const { frameTree } = await this.client.send('Page.getFrameTree');
    this.frameId = frameTree.frame.id;
  }
  updateBar(bar) {
    if (bar.hidden) return;
    const cols = process.stdout.columns || 80;
    const editing = bar.editing && bar.menuIndex < 0;
    const edit = editing ? bar._editView(cols) : null;
    const line = editing ? bar._editLine(cols,edit) : bar._displayLine(cols);
    const dlg=bar._dialog;
    if (this.dialogRef !== dlg) this.paintedModal = null;
    this.dialogRef = dlg;
    this.state.bar = { mode: bar.hasDialog ? 'dialog' : bar.menuIndex >= 0 ? 'menu' : editing ? 'edit' : 'normal',
      address: bar.currentUrl, status: bar.clipboardNotice || bar._status, media: bar.mediaActivity, menu: bar.menuIndex >= 0 ? bar.graphicMenuItems() : [], menuIndex:bar.menuIndex, line, cursorCol: edit?.cursorCol, loading: bar.loading,
      ...(dlg ? { dialog:{type:dlg.type, sourceUrl:dlg.sourceUrl, message:dlg.starts ? dlg.text.slice(dlg.starts[dlg.page],dlg.starts[dlg.page+1]) : dlg.text,
        pages:dlg.starts?.length || 1,page:dlg.page+1,value:bar.text,cursor:bar.cursor,selectAll:bar.selectAll} } : {}) };
    this.state.scheme = bar.scheme;
    this.schedule();
  }
  draw(tabs, active, cols, row, force, scheme) {
    if (!row) { this.clear(); return; }
    this.layout = layoutTabs(tabs,active,cols,scheme);
    this.state.tabs = [...tabs.values()].map(tab => ({id:tab.id,title:tab.title,url:tab.url,dialog:tab.input?.hasDialog}));
    this.state.active = active?.id; this.state.layout = this.layout; this.state.scheme = scheme;
    this.schedule(force);
  }
  action(col,middle) {
    const layout = this.paintedLayout;
    if (!layout) return null;
    const hit = layout.hits.find(t => col >= t.start && col <= t.end);
    return hit ? {name: middle || col === hit.close ? 'tab_close' : 'tab_select',id:hit.id} : middle ? null : layout.buttons.get(col) || null;
  }
  headerRows() { return chromeRows(this.geometry().rows); }
  isTabRow(row) { return row >= 1 && row <= this.headerRows()/2; }
  isAddressRow(row) { return row > this.headerRows()/2 && row <= this.headerRows(); }
  toolbarAction(col) { return toolbarActionAt(col,this.geometry().cols); }
  menuAction(col,row,bar) {
    // Match the exact, already painted geometry and visible selection.
    const expected = menuLayout(this.geometry(),bar.graphicMenuItems(),bar.menuIndex);
    return JSON.stringify(expected)===JSON.stringify(this.paintedMenu) ? menuAction(this.paintedMenu,col,row) : null;
  }
  hasModal() { return !!modalRect(this.geometry()); }
  dialogAction(col,row,type) {
    // Don't turn a page click into a dialog response before the modal is
    // actually displayed, or accept a stale card after it was replaced.
    const shown = this.paintedModal;
    if (!shown || shown.ref !== this.dialogRef || shown.type !== type) return null;
    const next = modalRect(this.geometry());
    if (JSON.stringify(shown.rect) !== JSON.stringify(next)) return null;
    return modalAction(shown.rect,col,row,type);
  }
  promptCursor(col, text, cursor) {
    const rect=modalRect(this.geometry());
    const chars=[...new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(text)];
    if (!rect) return cursor;
    const start=Math.max(0,cursor-rect.width+6);
    return Math.max(0,Math.min(chars.length,start+col-rect.col-2));
  }
  schedule(force=false) {
    if (this.closed || !this.client) return;
    if (force) { this.serial++; this.lastHtml = null; this.paintedLayout = null; this.paintedModal = null; this.paintedMenu = null; }
    this.pending = true;
    if (this.running) return;
    this.running = this.paint().catch(this.onError).finally(() => {
      this.running = null;
      if (this.pending && !this.closed) this.schedule();
    });
  }
  async paint() {
    this.pending = false;
    const serial = this.serial;
    const g = this.geometry();
    const html = chromeDocument(g,this.state);
    if (html === this.lastHtml) return;
    const w = Math.round(g.cols*g.cellWidth), h = Math.round(g.rows*g.cellHeight);
    const header = {col:1,row:1,width:g.cols,height:chromeRows(g.rows)};
    const modal = this.state.bar?.dialog && modalRect(g);
    const menu = !modal && this.state.bar?.mode==='menu' ? menuLayout(g,this.state.bar.menu,this.state.bar.menuIndex) : null;
    const overlay = modal || menu?.rect;
    const dialogType = this.state.bar?.dialog?.type, dialogRef = this.dialogRef, layout = this.layout;
    if (this.dims !== `${w}x${h}`) {
      await this.client.send('Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:1,mobile:false});
      this.dims = `${w}x${h}`;
    }
    await this.client.send('Page.setDocumentContent',{frameId:this.frameId,html});
    const capture = rect => this.client.send('Page.captureScreenshot',{format:'png',fromSurface:true,clip:{
      x:Math.round((rect.col-1)*g.cellWidth),y:Math.round((rect.row-1)*g.cellHeight),
      width:Math.round(rect.width*g.cellWidth),height:Math.round(rect.height*g.cellHeight),scale:1}});
    const [bar,dialog] = await Promise.all([capture(header),overlay?capture(overlay):null]);
    if (serial !== this.serial || this.closed) return;
    const id = (index) => windowImageId(3500 + index*2 + (this.ids[index] === windowImageId(3500+index*2) ? 1:0));
    const a = id(0), b = dialog ? id(1) : 0;
    process.stdout.write('\x1b7'+imageAt(bar.data,a,header)+(dialog?imageAt(dialog.data,b,overlay):'')+
      erase(this.ids[0])+erase(this.ids[1])+'\x1b8');
    this.ids = [a,b]; this.lastHtml = html;
    this.paintedLayout = layout;
    this.paintedMenu = dialog && menu ? menu : null;
    this.paintedModal = dialog && modal && this.dialogRef === dialogRef ? {rect:modal,ref:dialogRef,type:dialogType} : null;
  }
  clear() {
    this.serial++; this.lastHtml = null;
    process.stdout.write(erase(this.ids[0])+erase(this.ids[1]));
    this.ids=[0,0]; this.paintedLayout=null; this.paintedModal=null; this.paintedMenu=null;
  }
  close() {
    this.closed=true;
    this.clear();
    this.client?.close();
  }
}

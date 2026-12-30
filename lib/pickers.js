// Run in each new document. A native popup has its own widget, outside the
// screencast. Opt into Chrome's in-page picker only while interacting.
export function installSelectPicker() {
  if (!globalThis.CSS?.supports('appearance', 'base-select') || !CSS.supports('selector(select:open)')) return;
  const { getComputedStyle, CSSStyleSheet, requestAnimationFrame } = window;
  function prepare(event) {
    if (!event.isTrusted || event.button || event.defaultPrevented) return;
    if (event.type !== 'pointerdown' && ![' ', 'Enter', 'F4', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
    const target = event.composedPath()[0];
    const select = target.localName === 'select' ? target : target.closest?.('label')?.control;
    if (select?.localName !== 'select' || !select.isConnected || select.disabled ||
        select.multiple || select.size > 1 || select.hasAttribute('data-casty-picker')) return;
    const style = getComputedStyle(select);
    if (style.appearance === 'base-select') return;
    const root = select.getRootNode();
    if (!root.adoptedStyleSheets) return;
    const { width, height } = select.getBoundingClientRect();
    const sheet = new CSSStyleSheet();
    // Keep the original footprint even when its width came from the longest option.
    sheet.replaceSync(`
      select[data-casty-picker], select[data-casty-picker]::picker(select) { appearance:base-select !important }
      select[data-casty-picker] {
        box-sizing:border-box !important;
        width:${width}px !important; min-width:0 !important;
        height:${height}px !important; min-height:0 !important;
        overflow:clip;
      }`);
    select.setAttribute('data-casty-picker', '');
    root.adoptedStyleSheets.push(sheet);
    let timer;
    const check = () => requestAnimationFrame(cleanup);
    function cleanup() {
      clearTimeout(timer);
      if (select.isConnected && select.matches(':open')) {
        timer = setTimeout(cleanup, 250);
        return;
      }
      select.removeEventListener('toggle', check);
      select.removeEventListener('change', check);
      select.removeEventListener('blur', check);
      select.removeAttribute('data-casty-picker');
      const index = root.adoptedStyleSheets.indexOf(sheet);
      if (index >= 0) root.adoptedStyleSheets.splice(index, 1);
    }
    select.addEventListener('toggle', check);
    select.addEventListener('change', check);
    select.addEventListener('blur', check);
    check();
  }
  window.addEventListener('pointerdown', prepare, true);
  window.addEventListener('keydown', prepare, true);
  // A frame can restore the style between CDP rawKeyDown and char.
  window.addEventListener('keypress', prepare, true);
}

// CDP closes native widgets before the page sees pointerdown. Resolve this
// before dispatch so a click cannot activate a button behind a picker.
// Keep one selector to avoid Blink's slow path for selector lists.
function nativePickerOpen() {
  let root = document;
  while (root) {
    const picker = root.querySelector(':open:is(select,input)');
    if (picker) return getComputedStyle(picker, '::picker(select)').appearance !== 'base-select';
    const focus = root.activeElement;
    root = focus?.shadowRoot || focus?.contentDocument;
  }
  return false;
}

export const pickerCheck = `(${nativePickerOpen})()`;

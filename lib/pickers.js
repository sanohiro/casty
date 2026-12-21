// Run in each new document. A native popup has its own widget, outside the
// screencast. Opt into Chrome's in-page picker only while interacting.
export function installSelectPicker() {
  if (!globalThis.CSS?.supports('appearance', 'base-select') || !CSS.supports('selector(select:open)')) return;
  window.addEventListener('pointerdown', event => {
    const select = event.composedPath()[0];
    if (!event.isTrusted || event.button || !(select instanceof HTMLSelectElement) ||
        select.disabled || select.multiple || select.size > 1 || select.hasAttribute('data-casty-picker')) return;
    const style = getComputedStyle(select);
    if (style.appearance === 'base-select') return;
    const root = select.getRootNode();
    const sheet = new CSSStyleSheet();
    // Keep the original footprint even when its width came from the longest option.
    sheet.replaceSync(`
      select[data-casty-picker], select[data-casty-picker]::picker(select) { appearance:base-select !important }
      select[data-casty-picker] {
        box-sizing:border-box !important;
        width:${select.offsetWidth}px !important; min-width:0 !important;
        height:${select.offsetHeight}px !important; min-height:0 !important;
        overflow:clip;
      }`);
    select.setAttribute('data-casty-picker', '');
    root.adoptedStyleSheets.push(sheet);
    requestAnimationFrame(function cleanup() {
      if (select.isConnected && select.matches(':open')) return requestAnimationFrame(cleanup);
      select.removeAttribute('data-casty-picker');
      const index = root.adoptedStyleSheets.indexOf(sheet);
      if (index >= 0) root.adoptedStyleSheets.splice(index, 1);
    });
  }, true);
}

// CDP closes native widgets before the page sees pointerdown. Resolve this
// before dispatch so a click cannot activate a button behind a picker.
function nativePickerOpen() {
  let root = document;
  while (root) {
    const picker = root.querySelector('select:open,input:open');
    if (picker) return getComputedStyle(picker, '::picker(select)').appearance !== 'base-select';
    const focus = root.activeElement;
    root = focus?.shadowRoot || focus?.contentDocument;
  }
  return false;
}

export const pickerCheck = `(${nativePickerOpen})()`;

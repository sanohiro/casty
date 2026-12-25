// Input.insertText skips paste. Dispatch it inside Chrome's beforeinput so
// there is no CDP round trip in which a paste handler can redirect insertion.
function preparePaste() {
  function focused() {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }
  const el = focused();
  if (!el || el.disabled || el.readOnly) return;
  // An input can inherit isContentEditable, even when it is a password field.
  if (el.localName === 'input') {
    if (!['text', 'email', 'url', 'tel', 'search', 'number'].includes(el.type)) return;
  } else if (!el.isContentEditable && el.localName !== 'textarea') return;
  const controller = new AbortController();
  const { signal } = controller;
  globalThis.castyPaste = controller;
  window.addEventListener('beforeinput', edit => {
    if (!edit.isTrusted || edit.inputType !== 'insertText' || edit.data == null) return;
    function cancel() {
      edit.preventDefault();
      edit.stopImmediatePropagation();
    }
    if (focused() !== el) return cancel();
    if (el.type === 'password') return;
    // A handler can move focus in a microtask after dispatchEvent returns.
    el.addEventListener('blur', cancel, { once: true, signal });
    const data = new DataTransfer();
    data.setData('text/plain', edit.data);
    const event = new ClipboardEvent('paste', {
      bubbles: true, cancelable: true, composed: true, clipboardData: data,
    });
    if (!el.dispatchEvent(event) || focused() !== el) cancel();
  }, { once: true, capture: true, signal });
}

export async function pasteText(client, frameId, text, current) {
  // Keep the temporary listeners in a world isolated from page scripts.
  const world = frameId && await client.send('Page.createIsolatedWorld', { frameId, worldName: 'casty-paste' }).catch(() => null);
  if (!current()) return;
  const contextId = world?.executionContextId;
  if (!contextId) return client.send('Input.insertText', { text });
  try {
    await client.send('Runtime.callFunctionOn', {
      executionContextId: contextId, functionDeclaration: preparePaste.toString(), returnByValue: true,
    });
    if (current()) await client.send('Input.insertText', { text });
  } finally {
    // A canceled paste or a read-only field need not produce beforeinput.
    await client.send('Runtime.evaluate', {
      contextId, expression: 'globalThis.castyPaste?.abort(); delete globalThis.castyPaste',
    }).catch(() => {});
  }
}

// Intercepted choosers have no native cancel action. Keep any old selection.
export async function cancelChooser(client, backendNodeId) {
  const { object } = await client.send('DOM.resolveNode', { backendNodeId });
  if (!object?.objectId) return;
  const { objectId } = object;
  try {
    await client.send('Runtime.callFunctionOn', {
      objectId,
      functionDeclaration: "function() { if (this.isConnected) this.dispatchEvent(new Event('cancel', { bubbles: true })); }",
    });
  } finally {
    await client.send('Runtime.releaseObject', { objectId });
  }
}

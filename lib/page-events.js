// Input.insertText edits the field but skips the paste event that some sites
// use to distribute a code across several inputs. Only expose the text of
// this explicit paste, in the focused editor, never the host clipboard.
function offerPaste(text) {
  function focused() {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }
  const el = focused();
  if (!el || el.disabled || el.readOnly) return false;
  if (!el.isContentEditable && el.localName !== 'textarea' &&
      !(el.localName === 'input' && ['text', 'email', 'url', 'tel', 'search', 'number'].includes(el.type))) return false;
  const data = new DataTransfer();
  data.setData('text/plain', text);
  const event = new ClipboardEvent('paste', {
    bubbles: true, cancelable: true, composed: true, clipboardData: data,
  });
  // Do not insert twice or follow a handler's focus change into another field.
  return !el.dispatchEvent(event) || focused() !== el;
}

export async function pasteText(client, frameId, text, current) {
  // Isolate the DOM helpers from page overrides. Pass text as data, not code.
  if (frameId) {
    const world = await client.send('Page.createIsolatedWorld', { frameId, worldName: 'casty-paste' }).catch(() => null);
    if (!current()) return;
    if (world?.executionContextId) {
      const { result, exceptionDetails } = await client.send('Runtime.callFunctionOn', {
        executionContextId: world.executionContextId, functionDeclaration: offerPaste.toString(),
        arguments: [{ value: text }], returnByValue: true,
      });
      if (exceptionDetails || result.value || !current()) return;
    }
  }
  await client.send('Input.insertText', { text });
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

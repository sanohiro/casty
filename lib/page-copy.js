export const MAX_CLIPBOARD_CHARS = 16 * 1024 * 1024;

// Injected into the main document. A trusted click opens one short-lived
// text transfer. Never expose the terminal clipboard to page scripts.
export function installPageCopy(limit) {
  if (window !== top) return;
  let pending;
  window.addEventListener('click', event => {
    if (!event.isTrusted || event.button !== 0 || !navigator.userActivation.isActive) return;
    pending?.resolve();
    const request = Promise.withResolvers();
    pending = request;
    setTimeout(() => {
      request.resolve();
      if (pending === request) pending = null;
    }, 500);
  }, true);

  // A synchronous handler can finish before CDP acknowledges mouseReleased.
  Object.defineProperty(window, '__castyTakeCopy', {
    value() {
      if (!pending || pending.taken) return;
      pending.taken = true;
      return pending.promise;
    },
  });

  function copy(text) {
    if (!pending || pending.done || !text || text.length > limit) return false;
    pending.done = true;
    pending.resolve(text);
    return true;
  }

  const clipboard = navigator.clipboard;
  if (clipboard?.writeText) {
    const original = clipboard.writeText;
    clipboard.writeText = async function(text) {
      if (this === clipboard && typeof text === 'string' && copy(text)) return;
      return original.apply(this, arguments);
    };
  }
  // Legacy buttons select a temporary element and remove it immediately
  // after execCommand('copy'). Read the selection while it still exists.
  window.addEventListener('copy', event => {
    if (!pending || !event.isTrusted) return;
    if (event.defaultPrevented) copy(event.clipboardData?.getData('text/plain'));
    else if (document.activeElement?.type !== 'password') copy(window.getSelection()?.toString());
  });
}

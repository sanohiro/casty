export function observe() {
  if (top !== window) return;
  const queue = [];
  let wake;
  globalThis.nextHint = () => queue.length ? queue.shift() : new Promise(resolve => { wake = resolve; });
  function send(kind, boxes = [], old = []) {
    const message = { kind, boxes, old };
    if (wake) wake(message);
    else queue.push(message);
    wake = null;
  }
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) send(entry.name);
  }).observe({ type: 'paint', buffered: true });
  globalThis.finishHints = () => send('done');
  const pending = new Set(), previous = new WeakMap();
  let scheduled = false;
  function mark(element) {
    if (!(element instanceof Element)) return;
    pending.add(element);
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      const boxes = [], old = [];
      for (const node of pending) {
        if (previous.has(node)) old.push(previous.get(node));
        if (!node.isConnected) continue;
        const r = node.getBoundingClientRect();
        const box = [r.left, r.top, r.right, r.bottom];
        boxes.push(box);
        previous.set(node, box);
      }
      pending.clear();
      send('rect', boxes, old);
    });
  }
  new MutationObserver(records => {
    for (const { target, removedNodes } of records) {
      mark(target.nodeType === 1 ? target : target.parentElement);
      for (const node of removedNodes) mark(node);
    }
  }).observe(document, { attributes: true, characterData: true, childList: true, subtree: true });
  for (const event of ['input', 'scroll']) addEventListener(event, e => mark(e.target), true);
}

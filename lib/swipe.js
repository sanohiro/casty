// Executed in the page alongside a real CDP wheel event. The composed path
// includes nested scrollers and open shadow roots. Frames own their gestures.
function wheelAtBoundary(x, y, direction) {
  const hit = document.elementFromPoint(x, y);
  if (!hit || hit.matches('iframe, frame, embed, object')) return false;
  return new Promise(resolve => {
    const controller = new AbortController();
    const timeout = setTimeout(() => { controller.abort(); resolve(false); }, 200);
    window.addEventListener('wheel', event => {
      if (!event.isTrusted || Math.sign(event.deltaX) !== direction) return;
      controller.abort();
      clearTimeout(timeout);
      const root = document.scrollingElement;
      const path = event.composedPath().filter(node => node instanceof Element);
      if (root && !path.includes(root)) path.push(root);
      const atEdge = path.every(el => {
        const style = getComputedStyle(el);
        if (el !== root && !/^(auto|scroll|overlay)$/.test(style.overflowX)) return true;
        if (style.overscrollBehaviorX !== 'auto') return false;
        const width = el.scrollWidth - el.clientWidth;
        if (width <= 1 || /^(hidden|clip)$/.test(style.overflowX)) return true;
        const reversed = style.display.includes('flex') && style.flexDirection === 'row-reverse';
        const min = (style.direction === 'rtl') !== reversed ? -width : 0;
        return direction < 0 ? el.scrollLeft <= min + 1 : el.scrollLeft >= min + width - 1;
      });
      // Page wheel handlers can cancel the default action later in propagation.
      setTimeout(() => resolve(atEdge && !event.defaultPrevented), 0);
    }, { capture: true, passive: true, signal: controller.signal });
  });
}

export function observeHorizontalWheel(client, x, y, direction) {
  return client.send('Runtime.evaluate', {
    expression: `(${wheelAtBoundary})(${x},${y},${direction})`,
    awaitPromise: true, returnByValue: true,
  }, 500).then(({ result }) => result?.value === true, () => false);
}

// SGR reports have no finger-up or momentum phase. Latch a navigation until
// the input stream goes quiet, using arrival times even if Chrome is busy.
const GESTURE_GAP_MS = 250;
const EDGE_TICKS = 4;

export class HistorySwipe {
  last = -Infinity;
  direction = 0;
  ticks = 0;
  navigated = false;
  vertical = false;

  update(time, direction, area) {
    if (time - this.last > GESTURE_GAP_MS) {
      this.navigated = false;
      this.vertical = false;
      this.ticks = 0;
    }
    if (direction !== this.direction || area !== this.area) this.ticks = 0;
    if (!direction) this.vertical = true;
    this.direction = direction;
    this.area = area;
    this.last = time;
  }

  accumulate(atEdge, count) {
    this.ticks = atEdge ? this.ticks + count : 0;
    if (this.vertical || this.navigated || this.ticks < EDGE_TICKS) return false;
    this.ticks = 0;
    return true;
  }
}

// Trackpads report the off-axis component of a stroke as stray wheel reports
// (WezTerm and Ghostty interleave sideways ones into vertical scrolling).
// Within a gesture, keep only the axis that most of its recent reports use, so
// a long scroll does not lock out a later turn; a tie keeps the current axis.
// Decided on arrival, like HistorySwipe.
const AXIS_WINDOW = 8;
export class WheelAxis {
  last = -Infinity;
  recent = [];

  accept(horizontal, time) {
    if (time - this.last > GESTURE_GAP_MS) this.recent.length = 0;
    this.last = time;
    this.recent.push(horizontal);
    if (this.recent.length > AXIS_WINDOW) this.recent.shift();
    const own = this.recent.filter(h => h === horizontal).length;
    const other = this.recent.length - own;
    return other === 0 || own > other;
  }
}

// Register before page scripts. A later window listener can be skipped by
// stopImmediatePropagation. Only the normal listener may authorize navigation.
export function installWheelGuard() {
  if (window !== top) return;
  let pending;
  const watch = event => {
    if (!pending || !event.isTrusted || Math.sign(event.deltaX) !== pending.direction) return;
    const check = pending;
    pending = null;
    clearTimeout(check.timer);
    check.timer = setTimeout(() => check.missed(), 0);
  };
  const listen = () => window.addEventListener('wheel', watch, { capture: true, passive: true });
  listen();
  Object.defineProperty(window, '__castyWatchWheel', {
    value(check) {
      listen(); // document.open() clears listeners. Duplicate registrations are ignored.
      pending = check;
    },
  });
}

// Executed in the page alongside a real CDP wheel event. The composed path
// includes nested scrollers and open shadow roots. Frames own their gestures.
function wheelAtBoundary(x, y, direction, pair) {
  const hit = document.elementFromPoint(x, y);
  if (!hit || hit.matches('iframe, frame, embed, object')) return false;
  return new Promise(resolve => {
    const controller = new AbortController();
    const check = {
      direction,
      missed() { controller.abort(); resolve(false); },
    };
    let first;
    function arm() {
      check.timer = setTimeout(check.missed, 200);
      window.__castyWatchWheel?.(check);
    }
    arm();
    window.addEventListener('wheel', event => {
      if (!event.isTrusted || Math.sign(event.deltaX) !== direction) return;
      clearTimeout(check.timer);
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
      if (pair && !first && atEdge) {
        first = event;
        arm();
        return;
      }
      controller.abort();
      // Page wheel handlers can cancel the default action later in propagation.
      // Use a macrotask: Blink runs microtasks after each individual listener callback.
      setTimeout(() => resolve(atEdge && !event.defaultPrevented && !first?.defaultPrevented), 0);
    }, { capture: true, passive: true, signal: controller.signal });
  });
}

export function observeHorizontalWheel(client, x, y, direction, pair = false) {
  return client.send('Runtime.evaluate', {
    expression: `(${wheelAtBoundary})(${x},${y},${direction},${pair})`,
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

  reachesThreshold(count) {
    return this.ticks + count >= EDGE_TICKS;
  }

  accumulate(atEdge, count) {
    if (!atEdge || this.vertical || this.navigated || !this.reachesThreshold(count)) {
      this.ticks = atEdge ? this.ticks + count : 0;
      return false;
    }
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
const AXIS_MASK = (1 << AXIS_WINDOW) - 1;
export class WheelAxis {
  last = -Infinity;
  bits = 0;
  count = 0;

  accept(horizontal, time) {
    if (time - this.last > GESTURE_GAP_MS) { this.bits = 0; this.count = 0; }
    this.last = time;
    this.bits = ((this.bits << 1) | (horizontal ? 1 : 0)) & AXIS_MASK;
    if (this.count < AXIS_WINDOW) this.count++;
    // Popcount of the 8-bit window
    let b = this.bits;
    b = (b & 0x55) + ((b >> 1) & 0x55);
    b = (b & 0x33) + ((b >> 2) & 0x33);
    const horiz = (b + (b >> 4)) & 0x0f;
    const own = horizontal ? horiz : this.count - horiz;
    const other = this.count - own;
    return other === 0 || own > other;
  }
}

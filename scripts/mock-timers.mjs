// Early Node 22 mock timers throw when cancelling an unset timer.
// Keep the native no-op behavior until mock.timers.reset() restores the globals.
export function enableTimers(mock, options) {
  mock.timers.enable(options);
  try {
    clearTimeout(null);
  } catch {
    const clear = globalThis.clearTimeout;
    globalThis.clearTimeout = timer => { if (timer != null) clear(timer); };
  }
}

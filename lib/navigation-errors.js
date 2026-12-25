// Observe only the wait for top-level document headers. Leaving Network
// enabled would also stream every image, script and fetch through this tab.
export function watchNavigationErrors(client, mainFrame, bar) {
  let timer;
  function stop() {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    client.send('Network.disable').catch(() => {});
  }
  // Register before the Basic auth handler. CDP orders these commands on
  // the direct socket, so continuing the request needs no extra round trip.
  client.on('Fetch.requestPaused', ({ resourceType, frameId }) => {
    if (resourceType !== 'Document' || !frameId || frameId !== mainFrame()) return;
    if (timer) return timer.refresh();
    const current = timer = setTimeout(stop, 120_000).unref();
    client.send('Network.enable', { maxTotalBufferSize: 0, maxResourceBufferSize: 0 }).catch(() => {
      // A late failure from an older navigation must not disable the next one.
      if (timer === current) stop();
    });
  });
  client.on('Network.responseReceived', ({ type, frameId }) => {
    if (type === 'Document' && frameId === mainFrame()) stop();
  });
  client.on('Page.frameStoppedLoading', ({ frameId }) => {
    if (frameId === mainFrame()) stop();
  });
  client.on('Inspector.targetCrashed', stop);
  client.on('close', () => { clearTimeout(timer); timer = null; });

  // Chrome uses the navigation loader ID as the document request ID.
  // Page commits come over the host socket and can arrive in either order.
  // Keep a bounded set of codes, never URLs, headers or response bodies.
  const pending = new Map();
  function record(loaderId, errorText) {
    if (!loaderId || !/^net::ERR_[A-Z0-9_]+$/.test(errorText) || errorText === 'net::ERR_ABORTED') return;
    const error = errorText.slice(5);
    const failure = bar.loadFailure;
    if (failure?.loaderId === loaderId) {
      if (failure.error !== error) {
        failure.error = error;
        if (!bar.editing && bar.currentUrl === failure.url) bar.render();
      }
      return;
    }
    pending.set(loaderId, error);
    if (pending.size > 8) pending.delete(pending.keys().next().value);
  }
  client.on('Network.loadingFailed', ({ requestId, errorText, type, canceled }) => {
    if (type === 'Document' && !canceled) record(requestId, errorText);
  });
  return {
    record,
    take(loaderId) {
      const error = pending.get(loaderId);
      pending.delete(loaderId);
      return error;
    },
  };
}

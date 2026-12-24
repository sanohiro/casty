// HTTP authentication belongs to the direct page session, including the
// response. Never forward credentials through the shared browser host.
export async function enableHttpAuth(client, mainFrame, prompt) {
  let pending, deadline, disabled = false;
  function disable(error) {
    // A superseded navigation may already have destroyed this interception.
    if (disabled || /Invalid InterceptionId/i.test(error.message)) return;
    disabled = true;
    cancel();
    client.send('Fetch.disable').catch(() => client.close());
  }
  function answer(requestId, response, credentials) {
    client.send('Fetch.continueWithAuth', {
      requestId, authChallengeResponse: { response, ...credentials },
    }).catch(disable);
  }
  function cancel() {
    pending?.finish();
  }
  function reset() {
    cancel();
    deadline = 0;
  }
  client.on('Fetch.requestPaused', ({ requestId, frameId, resourceType }) => {
    // Resume normal traffic immediately, even if another tab is editing.
    client.send('Fetch.continueRequest', { requestId }).catch(disable);
    if (resourceType === 'Document' && frameId === mainFrame()) reset();
  });
  client.on('Fetch.authRequired', ({ requestId, request, frameId, resourceType, authChallenge: challenge }) => {
    if (disabled || !frameId || frameId !== mainFrame() || resourceType !== 'Document' ||
        challenge.source !== 'Server' || challenge.scheme.toLowerCase() !== 'basic')
      return answer(requestId, 'Default');

    let url, origin;
    try {
      url = new URL(request.url);
      origin = new URL(challenge.origin);
    } catch { return answer(requestId, 'CancelAuth'); }
    if (pending || !['http:', 'https:'].includes(url.protocol) || url.origin !== origin.origin ||
        url.username || url.password || origin.username || origin.password)
      return answer(requestId, 'CancelAuth');

    // Chrome can challenge again with the same requestId before the previous
    // command resolves. Each challenge gets its own single-use callback.
    deadline ||= Date.now() + 120_000;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return answer(requestId, 'CancelAuth');
    const timer = setTimeout(cancel, remaining).unref();
    let dismiss;
    function finish(credentials) {
      if (pending?.finish !== finish) return;
      pending = null;
      clearTimeout(timer);
      if (frameId !== mainFrame()) credentials = undefined;
      answer(requestId, credentials ? 'ProvideCredentials' : 'CancelAuth', credentials);
      dismiss?.();
    }
    pending = { finish };
    dismiss = prompt(origin, finish);
    if (!dismiss) finish();
  });
  client.on('Page.frameStoppedLoading', ({ frameId }) => { if (frameId === mainFrame()) reset(); });
  for (const method of ['Page.frameNavigated', 'Page.documentOpened'])
    client.on(method, ({ frame }) => { if (!frame.parentId) reset(); });
  client.on('Inspector.targetCrashed', reset);
  client.on('close', () => { disabled = true; reset(); });
  try {
    await client.send('Fetch.enable', {
      handleAuthRequests: true,
      patterns: ['http://*', 'https://*'].map(urlPattern => ({
        urlPattern, resourceType: 'Document', requestStage: 'Request',
      })),
    });
  } catch (error) {
    // Older external shells can reject Fetch. A timeout is ambiguous.
    if (/timeout/i.test(error.message)) disable(error);
    else disabled = true;
  }
}

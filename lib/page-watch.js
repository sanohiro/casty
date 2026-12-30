// Keep the reader and its previous value in one document, without exposing
// a page global. A plain object avoids echoing the function source in CDP.
export async function* pageWatch(client, current, read, merge = false) {
  if (!current()) return;
  // Title-only notifications omit the unchanged icon. Retain it on both
  // sides so losing the remote object does not lose the last complete state.
  const next = merge
    ? async function() {
        const value = await this.read(this.previous);
        this.previous = { ...this.previous, ...value };
        return value;
      }
    : async function() {
        return this.previous = await this.read(this.previous);
      };
  const handle = await client.send('Runtime.evaluate', {
    expression: `({read:${read}, previous:null, next:${next}})`,
  }).catch(() => null);
  const objectId = handle?.result?.objectId;
  let reuse = !!objectId, previous = null;
  try {
    while (current()) {
      let reply;
      if (reuse) {
        reply = await client.send('Runtime.callFunctionOn', {
          objectId, functionDeclaration: 'function(){return this.next()}', awaitPromise: true, returnByValue: true,
        }, 0).catch(() => null);
        if (!current()) return;
        reuse = !!reply && !reply.exceptionDetails;
      }
      if (!reuse) {
        reply = await client.send('Runtime.evaluate', {
          expression: `(${read})(${JSON.stringify(previous)})`, awaitPromise: true, returnByValue: true,
        }, 0);
        if (!current()) return;
      }
      const value = reply.result?.value;
      if (merge && value) previous = { ...previous, ...value };
      else previous = value;
      yield previous;
    }
  } finally {
    if (objectId) void client.send('Runtime.releaseObject', { objectId }).catch(() => {});
  }
}

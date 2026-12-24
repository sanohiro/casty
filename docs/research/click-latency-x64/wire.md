# When does the release reach WebSocket.send?

The first study measured pointer-send inside dispatchMouse, before CDPClient.send. In [lib/cdp.js](../../../lib/cdp.js), both mouse edges are viewport commands. The second queue entry waits for the first result even if the caller discards its promise. pointer-wire is emitted inside _send for the scaled viewport path used here, including scale 1. It is conditional on dontSetVisibleSize. A missing marker on other paths would be inconclusive.

## Direct check

Use the same commit and repeating local patch as the [first study](README.md). Compare C with E and D with F. E and F keep the input changes in C and D respectively, and place both _send calls in one queue entry. The press goes out first. The release uses the actual next release parameters as soon as those reach the caller. The queue stays occupied until both responses settle. This experiment assumes a fixed viewport, one plain left press and one matching release. It is unsuitable for real input.

With tracing enabled, record trial-write immediately before the ws.send call and trial-reply when the matching pending id is found in the WebSocket message handler. Compare log order even for equal millisecond timestamps. Check that the press and release IDs match their respective replies. These markers measure submission to the WebSocket library and response handling, without measuring kernel transmission or Chrome's internal processing order.

In the first comparison C requested release before pointer-done on 20/20 clicks, but its release pointer-wire followed pointer-done on all 20. E issued both writes before receiving the press reply on 20/20 clicks. A separate untraced comparison measures the visible effect.

## Temporary experiment

Run the generation step in the main report first. Copy C to E and D to F. In each new copy insert the following inside CDPClient.send immediately before the viewport command check.

```js
    if (method === 'Input.dispatchMouseEvent' && params.button === 'left' && !params.modifiers) {
      if (params.type === 'mousePressed' && params.buttons === 1) {
        const edge = Promise.withResolvers();
        const press = Promise.withResolvers();
        const release = Promise.withResolvers();
        this._trial = { edge, release };
        this._viewportQueue = this._viewportQueue.then(async () => {
          await this._viewportReset;
          const down = this._send(method, params, timeoutMs);
          down.then(press.resolve, press.reject);
          const up = this._send(method, await edge.promise, timeoutMs);
          up.then(release.resolve, release.reject);
          await Promise.allSettled([down, up]);
        });
        return press.promise;
      }
      if (params.type === 'mouseReleased' && this._trial) {
        const { edge, release } = this._trial;
        this._trial = null;
        edge.resolve(params);
        return release.promise;
      }
    }
```

This intentionally omits a deadline for the second edge. A missing release can block the queue indefinitely. A drag, dialog, tab change, lost focus, document replacement, resize or intervening screenshot can invalidate the assumed pairing or order. A rejected press cannot recall an already submitted release. A production design would need explicit cancellation, bounded waiting, release ownership and error recovery. No such changes are proposed here.

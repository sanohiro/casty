# When does the release reach WebSocket.send?

The first study measured pointer-send inside dispatchMouse, before CDPClient.send. In [lib/cdp.js](../../../lib/cdp.js), both mouse edges are viewport commands. The second queue entry waits for the first result even if the caller discards its promise. pointer-wire is emitted inside _send for the scaled viewport path used here, including scale 1. It is conditional on dontSetVisibleSize. A missing marker on other paths would be inconclusive.

## Direct check

Use the same commit and repeating local patch as the [first study](README.md). Compare C with E and D with F. E and F keep the input changes in C and D respectively, and place both _send calls in one queue entry. The press goes out first. The release uses the actual next release parameters as soon as those reach the caller. The queue stays occupied until both responses settle. This experiment assumes a fixed viewport, one plain left press and one matching release. It is unsuitable for real input.

With tracing enabled, record trial-write immediately before the ws.send call and trial-reply when the matching pending id is found in the WebSocket message handler. Compare log order even for equal millisecond timestamps. Check that the press and release IDs match their respective replies. These markers measure submission to the WebSocket library and response handling, without measuring kernel transmission or Chrome's internal processing order.

## Ordering results

[Per-click data](wire.csv) labels the traced run 0. Run one traced process per variant in order C E D F A B. Discard two warmup clicks. Each numerator counts events observed earlier than the specified press marker out of 20. The final two columns give arithmetic means in ms.

| Variant | Release pointer-send before press pointer-done | Release pointer-wire before press pointer-done | Release trial-write before press trial-reply | Time between writes | Press write to both replies |
|---|---:|---:|---:|---:|---:|
| A | 0 | 0 | 0 | 1.20 | 2.15 |
| B | 0 | 0 | 0 | 1.35 | 2.35 |
| C | 20 | 0 | 0 | 1.10 | 2.05 |
| D | 20 | 0 | 0 | 1.35 | 2.40 |
| E | 20 | 20 | 20 | 0.25 | 1.50 |
| F | 20 | 20 | 20 | 0.25 | 2.05 |

In C and D, release requests waited 1.10 and 1.20 ms on average between pointer-send and trial-write. In E and F that interval averaged 0.05 ms each. The apparent wait for the release in the original C and D measurements included time in the queue behind the press.

For traced copies only, set CASTY_TRACE_MOUSE=1 and CASTY_TRACE_DIR to a separate empty directory for each process. Immediately before this._ws.send in sendRaw, record the event type on the pending entry and log the ID.

```js
if (method === 'Input.dispatchMouseEvent') {
  this._pending.get(id).edge = params.type;
  traceMouse('trial-write', { type: params.type, id });
}
```

Inside the WebSocket message handler, just before clearing the pending timer, add the following.

```js
if (p.edge) traceMouse('trial-reply', { type: p.edge, id: msg.id });
```

Group JSON lines by mousePressed pointer-send. Exclude the first two groups and compare line positions within each remaining group. Resolve equal timestamps by file order. For the untraced runs, omit both edits and unset both trace variables. Use the same measure.py command, one process per variant in order C E F D, then D F E C, with 20 measured clicks each. Blank ordering columns indicate that tracing was off.

## Untraced click-to-pixel results

| Variant | First median / P95 ms | Reverse median / P95 ms | Pooled median / P95 ms |
|---|---:|---:|---:|
| C serialized, picker check | 19.95 / 20.5 | 20.00 / 20.6 | 20.00 / 20.6 |
| E paired, picker check | 19.45 / 20.1 | 19.80 / 20.4 | 19.60 / 20.4 |
| D serialized, no check | 19.30 / 20.2 | 19.00 / 20.1 | 19.20 / 20.2 |
| F paired, no check | 18.60 / 19.3 | 18.30 / 19.1 | 18.45 / 19.3 |

All 120 traced and 160 untraced clicks matched the expected RGB at the sampled pixel. Use the contemporaneous C and D controls for these comparisons. Pairing reduced the pooled median by 0.40 ms with the check and 0.75 ms without it. Both orders favored pairing, but the sample comprises only two runs per condition and both differences are below the 1 ms polling interval. The ordering change is confirmed. The size and generality of a latency gain remain uncertain.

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

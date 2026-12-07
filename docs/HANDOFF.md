# Handoff: open issues

Issues found during the December 2026 review that were left unfixed because they
need a design decision or a larger change. Everything else from that review is
fixed on `fix/ws-security-update`.

## 1. Blocking terminal writes stall input (responsiveness)

**Where:** `lib/kitty.js` (`writeFrame`, `sendFrame`)

Node puts a TTY stdout into blocking mode, so `process.stdout.write()` returns
only after the whole frame has been handed to the pty. In one measurement with a
deliberately slow pty reader, an 8 MB write blocked the event loop for 5.2 s.
The write then returned `true` with `writableLength === 0`.

Consequences:
- `waitingForDrain` / `pendingFrame` ("keep only the latest frame") never
  trigger on a real terminal, so that code path is effectively dead.
- While a large inline PNG is being written, nothing else runs: keystrokes,
  mouse reports, SIGWINCH handling and Ctrl+Q all wait.
- The cost scales with frame size: Retina zoom × complex page × inline base64.
  Local Ghostty now uses file transfer (startup probe), which cut the
  blocking write for a 3 MB frame from 25 ms to 2 ms. The problem remains for
  inline transfer: SSH, tmux and terminals without file support.

Possible directions, from least to most invasive:
1. Skip a capture while the previous frame is still being written: measure
   write time and lower the capture rate adaptively.
2. Write frames in slices (for example 256 KB) with `setImmediate` between
   them, so input can be processed in between. A Kitty transfer must not be
   interleaved with other output, so the URL bar and cursor writes have to wait
   until the frame is finished.
3. Make stdout non-blocking (`process.stdout._handle.setBlocking(false)`) so
   that the existing drain logic works again. This is an internal API, and
   partial writes must be handled carefully.

Measure on bcon and on Ghostty over SSH before choosing.

## 2. Media: any site gets silent camera/mic access (security)

**Where:** `lib/browser.js` (stealth script, `media && mediaPort` block)

When `config.media` is true:
- Every page and iframe gets a patched `getUserMedia` that connects to the
  relay without a prompt, and `permissions.query` reports `granted`.
- The relay token is a literal inside the patched function, so
  `navigator.mediaDevices.getUserMedia.toString()` reveals the port and token
  to any script on the page.

The token therefore only keeps out other local processes, not the page.

Possible directions:
- Ask before connecting, for example with a URL-bar prompt "site wants camera
  [y/N]". Remember the answer per origin.
- Patch only the top-level frame.
- Hand out one-time tokens: casty issues a fresh token per approved request
  through a CDP binding, so the injected source contains no reusable secret.
  **Verify first** that `Runtime.addBinding` and `Runtime.bindingCalled` work
  without `Runtime.enable`. Sending `Runtime.enable` is forbidden because it
  breaks Google login.

## 3. Pointer input waits behind an in-flight screenshot (latency, by design)

**Where:** `lib/cdp.js` (`VIEWPORT_COMMANDS` queue)

Clicks, wheel events and pointer motion are serialized with
`Page.captureScreenshot` to keep hover geometry stable. A click that arrives
during a capture waits for it to finish. In local measurements that is about
40 ms for a 1600×1000 PNG with `optimizeForSpeed`, and more for larger frames.

On a photo-like page (`npm run bench:transport`, macOS, Retina) a capture
takes about 110 ms, so frames run at 4-6 fps and a click during scrolling waits
150-220 ms. This is Chrome's PNG encode, not the terminal: file transfer only
improves it by 10-25 % over inline. Options worth measuring: a lower capture
scale while input is active (refine after idle, as JPEG->PNG already does), or
letting presses jump the queue as described below.

This is a deliberate trade-off (see CLAUDE.md, Hybrid Frame Capture). If click
latency becomes a complaint, one option is to let a press or release jump ahead
of a capture that has not been sent yet. Captures already in flight cannot be
interrupted.

## 4. Minor

- **Alt+Shift+key:** `ESC L` is treated as `alt+l`, because `toKeyName`
  lowercases the key and does not add `shift`.
- **Clipboard read timeout:** the OSC 52 read waits 1 s (`CLIPBOARD_TIMEOUT`).
  A terminal that shows a permission prompt first will time out, and the paste
  is silently dropped. Consider a longer timeout with a "Waiting for
  clipboard…" status.
- **No alternate screen:** casty never enables `?1049h`, so quitting clears
  the user's previous terminal contents. This is a design choice; flag it if
  users complain.

## 5. Ideas from forks not taken yet

From jjtseng93/casty (see its commit log). The file transfer probe was taken.
- **Low-res screencast frame first while navigating** (333bdec, 6a328db): helps
  only where a full capture takes hundreds of ms (software rendering). On a
  fast machine it adds a blurry frame before the sharp one, which reads as
  flicker. The screencast is JPEG, which inline Kitty cannot display. Worth it
  only if gated on a slow measured capture time.
- **16 ms minimum capture interval** (e66c958; casty uses 50 ms): more frames
  during scrolling, but each extra capture also delays pointer input
  (section 3) and adds terminal writes (section 1). Measure on bcon first.
- **3 s timeout for input commands** (3c54395): a hung page costs one event
  instead of 10 s per queued event. Quit already bypasses the queue.
- **Keep rendering while editing the address bar** (3f2cb44): needs the edit
  cursor restored after every frame.
- **Kitty keyboard protocol** (a5dedc0): would fix Alt+Shift (section 4).
- **SGR-Pixels mouse (1016)** (eaef20b), right click, horizontal wheel.

From vroby65/casty: tabs and JS dialogs are open as PRs #13/#14.

## 6. Not yet verified on real terminals

The following changes were tested with unit tests, a fake pty terminal and
headless Chrome, but not on real bcon or Ghostty:
- the DA1 sentinel in the terminal size query, at startup and on resize
- wheel merging (max 3×) and how scrolling feels
- pipelined key events (ordering was checked in real Chrome)
- file transfer with one file per image ID on bcon
- the file transfer probe was checked on Ghostty 1.4 and kitty (macOS); not yet
  on bcon (unaffected: bcon skips the probe) or over SSH (should stay inline)

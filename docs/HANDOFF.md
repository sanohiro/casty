# December 2026 review notes

This is a historical record of the review on `fix/ws-security-update`.
The measurements and proposed changes below describe that revision.
For current behavior see the [README](../README.md), [implementation notes](../CLAUDE.md)
and [test guide](../test/README.md).

## Changes since the review

- The media relay now asks for permission per origin and device. Only the
  top-level document receives a credential, which expires on navigation or close.
- OSC 52 reads allow up to 60 seconds for a permission prompt. Once a reply
  starts, the decoder allows one second between chunks.
- Motion mode also covers navigation. Ghostty uses pixel mouse reports outside
  tmux. Horizontal scrolling, the address-bar menu, tabs and dialogs are implemented.
- Local tmux can use file transfer after a successful probe. The blocking-write
  measurements below concern inline transfer.
- Later WSL 2 results are available for [Rio](rio-wsl/README.md) and
  [WezTerm](wezterm-wsl/README.md).

## Original findings

### 1. Blocking terminal writes stall input (responsiveness)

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

### 2. Media access before permission prompts (resolved)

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

### 3. Pointer input waits behind an in-flight screenshot (latency, by design)

**Where:** `lib/cdp.js` (`VIEWPORT_COMMANDS` queue)

Clicks, wheel events and pointer motion are serialized with
`Page.captureScreenshot` to keep hover geometry stable. A click that arrives
during a capture waits for it to finish. In local measurements that is about
40 ms for a 1600×1000 PNG with `optimizeForSpeed`, and more for larger frames.

On a photo-like page (`npm run bench:transport`, macOS, Retina) a capture
takes about 110 ms. Motion mode removed this during scroll and drag (click lag
while scrolling 180 -> 31 ms), but clicks and hover on an idle or animating
page still wait behind captures. Before motion mode: frames ran at 4-6 fps
and a click during scrolling waited 150-220 ms. This is Chrome's PNG encode, not the terminal: file transfer only
improves it by 10-25 % over inline. A scaled capture (clip.scale 0.5) was tried and
dropped: the clip is in page coordinates and the wheel scroll lands during the
capture, so half the captures had to be retried, and pointer input still
waited in the queue.

This is a deliberate trade-off (see CLAUDE.md, Hybrid Frame Capture). If click
latency becomes a complaint, one option is to let a press or release jump ahead
of a capture that has not been sent yet. Captures already in flight cannot be
interrupted.

#### Action timings after motion mode (`npm run bench:actions`)

Median ms until the first frame after the input (light / photo-like / busy),
Ghostty: hover 27/85/38, click 27/79/22, click without prior pointer movement
40/96/77, typing 24/72/25, PageDown 41/82/76, PageUp 34/31/45, hints
26/80/19, link 33/44/189, back 42/117/124, address bar Enter 30/43/25.
kitty: hover 44/105/38, click 35/86/29, click without prior movement
57/101/99, typing 22/67/34, PageDown 36/94/76, PageUp 33/47/48, hints
36/90/23, link 42/52/160, back 46/142/112, address bar Enter 32/54/26.
- On photo-like pages most actions sit at 65-100 ms. Measured in bare
  Chrome at the same size (1568x957, noise): key to stream frame 69 ms as
  PNG (1.6 MB) vs 39 ms as JPEG; a capture with optimizeForSpeed takes
  100 ms. So the stream is already the faster path and the rest is Chrome's
  PNG encode (screencast has no optimizeForSpeed). Kitty graphics has no
  JPEG (bcon does, and gets it). Lower would need a CSS-resolution stream
  while moving (about 1/3 of the pixels, blurrier until the exact frame) or
  sending only changed regions.
- A click with no pointer movement on a busy page waits for the capture in
  flight (0-80 ms). Chrome cannot take input during a capture: a
  dispatchMouseEvent sent around the queue never completed (10 s timeout).
  It used to wait for two captures (link from the busy page 175 ms to the
  next page): noteMotion ran after the press, so one more capture started
  and queued ahead of the release. noteMotion now runs before the press
  (175 -> 14 ms). Keeping animating pages on the stream would remove the
  rest, at the cost of encoding every animation frame.
- Back on photo-like/busy pages: ~75 ms is the test page itself (its script
  generates the noise image on load).
- Motion mode now keeps the full-resolution stream for 2 s after any input.
  CPU use while interacting was not measured.
- `Page.startScreencast` is rejected ("Not attached to an active page") when
  it lands while a navigation commits. The error was ignored, so after Enter
  in the address bar nothing new was shown for 2 s. Starts are now retried,
  and address-bar navigation, back and forward start the stream before
  navigating. Checked in Ghostty and kitty: same-site and cross-site links,
  a slow response, a timer redirect, a hint-selected link and the address
  bar all show a frame 5-32 ms after the new page appears.

#### Video playback (YouTube, Ghostty)

Playback works: autoplay, click pause/play, `k`, `f`, Esc (exits fullscreen),
arrow seek, scroll and resize while playing. A playing video counts as idle,
so it is shown through the capture loop: ~15 fps (8-10 fps in fullscreen).
While the motion stream runs (pointer moving), the same video shows at
30 fps (42 fps fullscreen). Keeping the stream on while a `<video>` plays
(detected without `Runtime.enable`, e.g. by polling `Runtime.evaluate` or by
screencast frame rate) would double video fps; costs: the stream frame can be
one row taller and is the last frame shown until the hold ends.

### 4. Minor

- **Alt+Shift+key:** `ESC L` is treated as `alt+l`, because `toKeyName`
  lowercases the key and does not add `shift`.
- **Clipboard read timeout:** the OSC 52 read waits 1 s (`CLIPBOARD_TIMEOUT`).
  A terminal that shows a permission prompt first will time out, and the paste
  is silently dropped. Consider a longer timeout with a "Waiting for
  clipboard…" status.
- **No alternate screen:** casty never enables `?1049h`, so quitting clears
  the user's previous terminal contents. This is a design choice; flag it if
  users complain.

### 5. Ideas from forks at the time of review

From jjtseng93/casty (see its commit log). The file transfer probe was taken.
- **Screencast frames shown directly** (333bdec, 6a328db): taken for scroll
  and drag as motion mode (see CLAUDE.md), using an uncapped PNG stream at
  full resolution instead of the low-res one. Not used for navigation yet.
- **Always-on full-resolution screencast** instead of captures: ~30 fps and
  ~15 ms per change, no queue for pointer input. A redesign: costs a PNG
  encode for every animation frame on busy pages, and hover geometry and
  the one-row height difference need care. Decide before building.
- **Single wheel notch**: now ~120 ms after idle (was ~150). The floor is
  Chrome rendering and encoding one full-resolution PNG (~100 ms on a
  photo-like Retina page). Racing a capture against the stream made both
  slower; only a smaller or cheaper first frame would go lower.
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

### 6. Terminal coverage at the time of review

`scripts/e2e/checks.mjs` covers, in Ghostty and kitty on macOS: click accuracy
where targets are drawn (within 1 CSS px, also after scroll, resize, kitty
font size changes and back, and Ghostty at font sizes 10, 14 and 20), drag
selection and copy, double click, a slider,
paste over OSC 52, hints, and the address bar. Mouse reports are injected, so
each terminal's own pointer-to-report mapping (padding, pixel origin) is not
covered; neither is live font zoom in Ghostty (it was launched at one size).

The following changes were tested with unit tests, a fake pty terminal and
headless Chrome, but not on real bcon or Ghostty:
- the DA1 sentinel in the terminal size query, at startup and on resize
- wheel merging (max 3×) and how scrolling feels
- pipelined key events (ordering was checked in real Chrome)
- file transfer with one file per image ID on bcon
- the file transfer probe was checked on Ghostty 1.4 and kitty (macOS); not yet
  on bcon (unaffected: bcon skips the probe) or over SSH (should stay inline)

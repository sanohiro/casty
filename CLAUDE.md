# casty

TTY web browser using raw CDP and Kitty graphics protocol.

Remote desktop-like architecture: Chrome renders everything, casty bridges screen frames and input events to the terminal.

## Coding Conventions

- **Code comments, commit messages, and release notes must be in English**
- Keep code concise and idiomatic
- Prefer performance and readability

## JavaScript performance

Pursue performance in vanilla JavaScript on stock Node.js. Use Node's
built-in native operations through public APIs such as `Buffer`, `node:zlib`
and `node:worker_threads`. Study other runtimes and native projects for algorithms,
data layout, scheduling and measurement techniques. Do not add native
addons, FFI, WebAssembly, external helpers or custom Node builds for speed.
The existing optional Darwin Koffi bindings are confined to macOS POSIX
shared memory.

For implementation ideas, see [OSS references by operation](docs/oss-references.md)
(Japanese). Upstream benchmarks help choose what to investigate. Measure
the effect on casty separately.

Keep rendering thresholds unchanged unless a reproducible performance problem
justifies revisiting them. Explore new ideas on research branches. Before
changing a threshold in production, demonstrate the improvement on ARM64
and x64 and check for regressions on unaffected workloads and transports.

Measure a reproducible baseline and profile the busy V8 process or Worker.
Identify native, terminal and I/O costs before changing the JavaScript.
For hot loops, compare generated code in the actual caller, recording the
compiler tier on ARM64 and x64 across Node versions. Time separate processes
without tracing. Include detection, misses, transitions and unaffected inputs.
Check exact pixels and input responsiveness. Report CPU, bytes, throughput
and latency separately. Prefer one implementation across versions and CPUs.
Record revisions, reproduction steps, counterexamples and decisions in
[V8 experiments](docs/v8/README.md).

## README guidelines

- Keep README.md and README.ja.md concise and in sync. Write for users deciding whether casty works for them, how to set it up, and how to fix problems.
- Use a table for compatibility. Put the observed result in its own column and keep setup instructions or limitations in the notes column. Do not repeat the table in prose.
- Keep implementation details, protocol internals, and design rationale in CLAUDE.md. Put test procedures and detailed measurements in test/README.md. Link to them when useful.

## Architecture

```
Chrome (headless-shell)      casty                Terminal (Ghostty/bcon/kitty)
┌─────────────────┐        ┌─────────────────┐   ┌─────────────────┐
│  Web rendering  │  ────→ │  CDP screencast │ ─→│  Kitty graphics │
│  JS execution   │        │  (change detect)│   │  display        │
│  WebRTC/Audio   │  ←──── │  Input events   │ ←─│  Mouse/Keyboard │
└─────────────────┘        └─────────────────┘   └─────────────────┘
```

Key points:
- Chrome does all rendering, JS execution, and WebRTC
- casty bridges screen frames and input events
- Raw CDP via `ws` package (no Playwright runtime dependency)
- `Runtime.enable` must never be sent (breaks Google login)

## Requirements

- macOS, Linux, or Windows via WSL 2 (native Windows is not supported:
  Unix socket, SIGWINCH, bash installer)
- **Kitty graphics protocol** — bcon, kitty, Ghostty, etc.
- Node.js >= 22
- Bash, plus `curl` and `unzip` for managed installs on macOS and x64 Linux, or `npx` on ARM64 Linux
- chrome-headless-shell (auto-downloaded), or an explicitly selected external headless shell

## Dependency updates

- Pin direct runtime and optional dependencies to exact versions in `package.json`.
  Keep both Darwin Koffi packages on the same release.
- Review updates on the first Monday of each month and before publishing casty.
  Check upstream release notes, advisories, new dependencies and install scripts.
  For routine updates, wait at least seven days after publication and use a
  reviewed PR. Skip releases with no benefit to casty.
- Assess security fixes and Node.js compatibility regressions immediately.
  Ship an expedited fix when needed, without waiting for the monthly review
  or the seven-day window.
- Test existing pins first when a Node.js major ships. Before publishing,
  check the release candidate locally on Apple Silicon with Node.js 22 and
  latest. The macOS GitHub Actions workflow is optional and manual only.

Before adopting a candidate, including an urgent fix:

1. Compare the candidate with the pinned release. Verify the upstream source
   and npm release, inspect the package diff and investigate unexpected
   changes to maintainers, scripts or bundled binaries.
2. Test in a clean checkout with the proposed pins. Run
   `npm install --ignore-scripts --omit=optional`, `npm audit` and `npm test`
   on Linux. On macOS, install optional packages and run
   `CASTY_TEST_MAC_SHM=1 node --test test/cdp.test.js test/mac-shm.test.js test/kitty.test.js`.
   For Koffi changes, also check macOS fallback with optional packages omitted.
3. Record the reason, upstream release or advisory, tested versions, results
   and relevant skips in the PR. Merge only after review and passing checks.
   If a regression or suspicious change remains unexplained, keep the
   existing pins and document the issue.

## Files

```
bin/casty            Shell wrapper for casty.js and host-invoked browser installer
bin/casty.js         Entry point, terminal setup, main loop
lib/cli.js           Command-line options
lib/doctor.js        Read-only browser and terminal diagnostics
lib/browser.js       CDP browser control, hybrid frame capture, stealth patches
lib/cdp.js           Lightweight CDP WebSocket client
lib/page-watch.js    Document-scoped CDP watches for caret and tab metadata
lib/chrome.js        Chrome binary detection and process launch
lib/window-host.js   Shared Chrome lifetime, tab ownership, media and settings writes
lib/window-session.js Private terminal-to-host socket and per-tab CDP routing
lib/downloads.js     Host-side renaming of GUID-named downloads, safe file names
lib/save-page.js     /pdf, /shot and /mhtml page exports
lib/upload.js        Upload dialog paths: completion, wildcards and checks
lib/media.js         Camera/mic capture via ffmpeg, WebSocket relay to pages
lib/terminal-input.js  Window-level terminal input decoding, paste and clipboard replies
lib/terminal-text.js Control-character stripping for displayed text
lib/kitty-keyboard.js Kitty keyboard flags, event reports and modifier keys
lib/input.js         Tab-level keyboard/mouse handling and key bindings
lib/click.js         Trusted clicks for hint mode
lib/swipe.js         Horizontal wheel history navigation at scroll edges
lib/kitty.js         Kitty graphics protocol output (file/shm/inline transfer)
lib/png-patch.js     Worker for cell-aligned partial PNG updates
lib/mac-shm.js       Experimental POSIX shm via prebuilt Darwin Koffi bindings
lib/urlbar.js        Address bar (always visible on line 1), page dialogs
lib/tabbar.js        Bottom tab row layout and hit testing
lib/tab-art.js       Tab row images (curves, default icon)
lib/hints.js         Vimium-style hint mode (Alt+F)
lib/internal-pages.js  casty://bookmarks and casty://settings server
lib/pages/           Built-in page HTML/CSS/JS and setting validation
lib/page-data.js     Revision-checked writes of settings and bookmarks
lib/config.js        Config loading (~/.casty/config.json)
lib/watch-config.js  config.json change watching
lib/keys.js          Key binding config (~/.casty/keys.json)
lib/bookmarks.js     Bookmark search (~/.casty/bookmarks.json)
lib/trace.js         Opt-in mouse diagnostics
```

## Key Bindings (default)

| Key                 | Action                          |
|---------------------|---------------------------------|
| Ctrl+Q              | Close window                    |
| Ctrl+C              | Close window, or cancel UI      |
| Alt+Left / Right    | Back / Forward                  |
| Ctrl+T / Ctrl+W     | New tab / Close tab             |
| Alt+Up / Down       | Previous / next tab (also Ctrl+PageUp / PageDown) |
| Alt+L               | Address bar                     |
| Alt+C               | Copy                            |
| Ctrl+V              | Paste                           |
| Alt+F               | Hint mode                       |
| Alt+S               | Page search                     |

Customizable via `~/.casty/keys.json`.

## Technical Notes

### Hybrid Frame Capture

Screencast (1/4 resolution) is used as a change-detection trigger while idle.
`Page.captureScreenshot` delivers full DPR-aware frames (~12fps).
A size-capped screencast is CSS-resolution and blurry, but an uncapped PNG
screencast (maxWidth/maxHeight 4096) is DPR-aware and pixel-identical to
captureScreenshot, except that it can be one row taller.

Motion mode: on any page input (keys, clicks, scroll, drag, pointer movement,
hints, address-bar and history navigation; noteMotion), the screencast
is restarted (stop first: Chrome refuses a second start) as an uncapped stream
in the capture format, and its frames are shown directly, acked after the
write. No captures run or are shown meanwhile (running both slows both).
For every transport and format, six changes at most 100 ms apart also
start or extend motion mode without input. 2 s
after the last input or burst of changes the 1/4 detection stream returns, and once it runs one
capture restores the exact frame (its first frame is not skipped: it may
show a change painted after that capture). Input during a burst also
schedules a check 250 ms later. If the visible stream has had no input
or changed frames for 150 ms, return to detection and capture early.
If frames were still changing at the check, try once more after 250 ms.
Chrome can otherwise miss the final paint when a key pauses a video.
A screencast started at the same moment as a
navigation never delivers frames, so casty-initiated navigation awaits
noteMotion() (the stream switch) before navigating.
Canceling address editing or finishing /shot requests a redraw even in
motion mode. An unchanged idle preview may hide a one-pixel edit. Coalesce
such notifications into a full-resolution check after 110 ms, canceled by
a regular capture or motion. Ignore the first matching echo within 100 ms
of verification or refinement to avoid screenshot feedback. During a capture
the first matching preview is its echo, however late. A second one may show
a change painted after the picture was taken, so check once more.
Within one motion stream, acknowledge but skip encodes older than the
last visible Chrome monotonicTimestamp. Parallel encodes can finish out
of order. Accept ties and missing timestamps. Reset on stream changes.
An encode can complete with the next stream's session ID. Acknowledge
and ignore detection JPEGs during PNG motion, and late PNGs after
returning to JPEG detection. Initial detection accepts any preview.
Request sendLastFrame on both streams so Chrome retains the latest paint
when all slots are busy. Keep the existing checks for older shells.
While the address bar hides the page, check held acknowledgements every
250 ms. Drain a lone notification. For a burst stop the stream through
the switch queue, since Chrome can still copy each paint while blocked.
Resume on input, exact redraw or the first visible timer check. Skip
forced and scheduled screenshots while hidden. A forced capture replaces
an older preview reservation.
If it fails on the same stream, retry the outstanding change. A later
preview can still request another capture.
Input and explicit redraws release held replies immediately on resume.
Discard those replies if Chrome already confirmed the stream stopped.

Each terminal reads `adaptiveResolution` (default true) at startup.
`CASTY_ADAPTIVE_RESOLUTION=1` or `0` overrides it for that window only.
The settings page always edits the saved boolean. This setting only affects
motion resolution when terminal scale (cell width in pixels / 8) is at
least 1.5, effective zoom exceeds 1 and the view fits the 4096 px motion
limit. Page zoom alone cannot qualify a smaller terminal scale.
At native resolution skip adaptation bookkeeping unless a frame was
displaced or an ineffective reduction still needs an idle reset.
Only count distinct pending frames displaced during full-frame output.
Waiting for a comparison, a patch (including overlay removal) or a size
query does not signal full-frame congestion.
Three such displacements within 250 ms lower motion resolution to 75%, then 50%, with
a floor of one pixel per CSS pixel. Keep CSS viewport, DPR and Kitty placement
fixed. Each scale transition forces a full frame, including restoration.
At a stable scale, allow patches against the new base. Carry the transition
through the pending queue just like viewport movement. If a reduction
saves less than about 10% against the native frame that triggered it, try
the lowest scale. Skip ineffective reductions for the rest of the burst.
Step up after 1.5 s without drops. After 250 ms without a new image,
request an exact capture.

For PNG, multiply the emulation scale by the motion scale and set the
visible size in the same queue as pointer input. Keep the stream uncapped.
After switching, acknowledge stale PNG dimensions without displaying them
or counting their bytes. Allow for rounding to whole widget DIPs. A failed
reduction or three consecutive mismatches disable adaptation for this stream.
Restore native geometry before idle capture and on teardown. Each attempt
is limited to 1 s, so a blocked renderer cannot hold up a tab switch. JPEG retains
the screencast size caps and native geometry throughout.

Resize: a lone SIGWINCH (font size change) is handled at once, bursts are
debounced; an unchanged geometry is skipped (kitty signals twice). Text is
erased with ED 0, which keeps the old image (ED 2 deletes images), and the
screencast restarts in motion mode, so the old frame stays until the first
new one replaces it (kitty: ~270 -> ~80 ms from the font change, no black). The erase,
the redrawn bars and that first frame share one synchronized update (DEC 2026,
ended after 300 ms without a frame; not under tmux, where the graphics bypass
tmux's own redraw). Measured in Ghostty on a photo-like page
(`npm run bench:transport`): 5.5 -> 20 fps while scrolling, click lag while
scrolling 170 -> 32 ms, a single wheel notch after idle 149 -> 116-122 ms.
Chrome's native scale is fixed at launch. Startup and resize use the same
viewport update: emulation scale is current DPR / native DPR, and visible size
is the floored CSS viewport multiplied by that scale. This matches screenshot
capture geometry and prevents hover from shifting during capture. Screenshot
capture, pointer input, and viewport changes are serialized.
On fullscreen entry or exit, headless Chrome can reset the visible widget
while keeping the emulated CSS viewport. Compare screencast metadata with
the committed widget size, allowing two DIPs for rounding. Reapply the size
once per unexpected geometry and skip a queued repair if a resize won the race.

### Startup

The window enables the optional Node module compile cache before importing
the browser graph. Respect explicit cache settings and V8 coverage. Keep
help and version paths free of cache writes. Check for the function at
runtime because the minimum Node version predates it.

Automatic appearance asks the immediate terminal for CSI ?996n and OSC 11
within the existing startup deadline. Explicit reports take precedence over
background brightness. Mode 2031 notifications update each connected target
and redraw the tab strip in this window. Its lazy RGBA masks and text use
the same palette. If the terminal reports no scheme, tabs retain the light
palette. Fixed appearance skips both queries and notifications.

`casty doctor` reuses startup probes and executable discovery without
connecting to the browser host or running the installer. Only managed
downloads are probed with `--version`. The result describes the selected
executable on disk, which can differ from the running browser. If neither file
nor shm is confirmed, query one inline pixel after remote tmux detection.
Only a successful reply confirms graphics. Redirecting stdin or stdout
skips terminal probes. The command exits with status 1 for skipped probes,
an invalid external shell, a rejected transport or disabled tmux passthrough.
Optional capabilities and missing replies are advisory.

- Terminal size query (CSI 16t/14t) is followed by DA1 (CSI c). Terminals reply
  in order and practically all answer DA1, so its reply ends the wait instead of
  the 1 s timeout. A 50 ms grace covers out-of-order replies and terminals that
  skip DA1 (a received cell size is always kept). tmux answers DA1 itself, so
  there the sentinel (startup only) is wrapped in passthrough for the outer terminal.
  Keep stdin raw while Chrome starts so a late reply cannot echo onto the
  screen. The input handler resumes reading when the first tab is ready.
  The standalone doctor restores the previous mode after probing.
- Each terminal is a window. A detached host starts one Chrome per profile and assigns new page targets to their originating window. Each terminal streams its own active tab directly. Closing the last window shuts down Chrome.
- Profile claims name a PID, which an unrelated process can own after a crash
  or reboot. Check its command line. Do not compare start times: they shift
  with clock corrections and a paused VM, and a wrong guess would run two
  Chromes on one profile.
- If a managed shell is installed, the daily update check runs detached. Explicitly selected shells skip installation and updates.

### Stealth Patches

Injected via `Page.addScriptToEvaluateOnNewDocument` (no `Runtime.enable`).
Hides headless signals: plugins, mimeTypes, languages, window.chrome,
WebGL renderer, Permissions API, navigator.connection.
The UA and platform match the host OS (macOS or Linux, including WSL 2).

### Kitty Graphics

Three transfer modes:
- **Shared memory (t=s)**: POSIX shared memory on Linux and macOS.
- **File transfer (t=f)**: fast, sends file path only (bcon, kitty)
- **Inline (t=d)**: sends base64 data in 4096B chunks (SSH, others)

Herdr and Zellij read images locally and handle their own client links.
Only nonempty `HERDR_PANE_ID` or `ZELLIJ` (including `0`) override SSH detection.
Otherwise, SSH indicators (`SSH_CONNECTION`, `SSH_CLIENT`, `SSH_TTY`) force inline for
that window, including explicit file/shm settings. When these are absent in a
tmux pane, check the session's SSH_CONNECTION at startup to catch SSH attaches
to a pre-existing shell. The shared Chrome host does not decide the transport.

Locally `CASTY_TRANSPORT` overrides the saved setting. `auto` probes shm and
file using separate IDs before one DA1 sentinel (bcon assumes file support).
Prefer shm, then file, then inline. Linux file mode prefers a private directory
under /dev/shm on tmpfs. Probe both file locations when available, even for
forced file mode, except on bcon. Retry a failed tmpfs write in the system
temp directory and keep using that location without changing the transport.
Select the transport once at startup. Explicit modes
never fall back. Forced shm requires a successful probe before Chrome starts.
On macOS load only the architecture-specific optional Koffi prebuild when
probing shm. Never invoke a compiler during install.

Include XTVERSION in the startup size query to identify the terminal that
draws images, even if WSL or SSH lost TERM_PROGRAM. Use passthrough for
this query and the layer probes in local tmux. Keep the usual 50 ms size
grace, including when tmux is the only responder. For a split version or
graphics reply, or a point-based cell measurement outside tmux awaiting
XTVERSION, keep the original 1 s deadline until the reply or sentinel.
Over SSH without a local tmux socket, a tmux
reply enables passthrough for graphics and clipboard writes. Ask for the
outer terminal version and layers with the first cursor probe at startup
(with the inline probe in doctor). Ignore the inner layer replies.
Keep inline transfer and pane-local keyboard negotiation. At startup
and resize, sample the outer cursor through passthrough
after moving the pane cursor to two known positions. Accept the offset only
if the outer cursor follows both moves. This requires the active pane.

tmux (needs `allow-passthrough on`): graphics, the probe and its sentinel go
through DCS passthrough, and tmux delivers the outer terminal's replies, so
local tmux gets file transfer (inline through tmux stalls for seconds on busy
pages). Each frame carries its own cursor move inside the passthrough, in outer
coordinates from local `tmux display` or the SSH probe (pane offset, top status line), refreshed on
resize. Equal-sized pane swaps can skip SIGWINCH. With a local tmux socket
and pane ID, poll the pane coordinates and window activity asynchronously
every 500 ms. Include client PID and terminal type in the same poll.
Repaint on movement, return from a hidden window or client replacement.
Reevaluate layers on a new client, even without a resize. This requires
no tmux hooks. OSC 52 writes also go
through passthrough (tmux drops them by default); reads stay plain, since tmux
consumes the outer reply. With `set-clipboard on`, tmux 3.3–3.6 returns its paste
buffer. On tmux 3.7+, add `get-clipboard request` to query the outer terminal.

Adaptive format: JPEG during rapid updates, PNG refinement after idle (bcon file/shm transfer).
Other terminals and inline transfers always use PNG (Kitty protocol has no JPEG format code).
Alternate image IDs preserve the old frame until the new frame is transferred.
The old frame loses only its placement (`d=i`); the next transmit of that id
replaces its data. Rio lowers its image memory count only on such a
replacement: freeing with `d=I` made it evict the new frame after ~320 MB.
For recurring PNG states (e.g. a blinking caret), compare the exact Base64
against the preceding state as well. Keep one extra frame up to 512 KiB and
up to two sets of 64 KiB of crop payloads. Expire them after 5 s of idle.
Only replay crops against the same visible base. An empty set removes the
overlays. Scroll and forced repaints bypass this shortcut.
With confirmed shm outside tmux and working DA1 replies, a full image or
a single crop can be placed again using `a=p`. Require an OK with the matching image
and placement IDs before DA1. On eviction, missing OK or timeout, send the
latest complete frame and disable placement reuse for that window.
Slow output retains only the latest pending frame.
Pack all inline chunks in a single final buffer, including mixed-size crops
and tmux envelope splits. Keep a single acknowledgement per complete update.
On a POSIX TTY, write large inline buffers (64 KiB or more) in 16 KiB
slices. After 2 ms yield to input between writes. A single blocking write
can take longer. Cork terminal output during yields so UI and diagnostic
text cannot bisect a Kitty command. Finish the buffer before resize, clear
or exit and restart the reply timeout after writing the final query.
Reuse the packed frame buffer only on this sliced path. Ordinary stream
writes can retain their buffer. Release the allocation after 5 s idle.
The PNG worker uses native CRC-32 when available and a local table on
Node 22.0–22.1.

For PNGs of at least 8 KiB in base64 inline or 32 KiB over file/shm, a
worker compares each candidate to the last full frame. File/shm requires
frame acknowledgements for partial updates. With confirmed shm outside
tmux, a full-frame reply taking at least 5 ms lowers the cutoff to 8 KiB
once there is a worker or a previous state to compare against. Start a
synchronized update just before posting the comparison to overlap the
terminal input delay with PNG work. End it with the frame, on cancellation
or after 16 ms. Resize retains its own 300 ms deadline.
The first paint, JPEGs and
unsupported PNGs go through whole. `CASTY_PARTIAL=0` disables comparisons.
The base alternates IDs 1–2. Three opaque overlay slots independently alternate
IDs 3/4, 5/6 and 7/8. Across updates, retain a visible slot
when its cached PNG bytes and cell rectangle still match exactly, even
if it moved in the list or became the only crop. The 64 KiB crop budget
also applies above the 512 KiB previous-frame limit. When only some crops
fit, match them against visible images but never replay them as a complete
frame. Reserve surviving
slots before assigning new images. Replaying a lone shm placement keeps
its slot. Never place and retire the same image in one update.
Send all new placements before retiring the old ones
in a single write with one DA1. Returning to the base only removes overlays.
Count a deletion-only write as a `frame-sent` patch with zero images and
zero payload bytes so the trace includes the corresponding visible change.
A cache reset cancels outstanding comparisons.

Accept opaque RGB8 with uniform None or Up filters and at most 32 MiB
inflated. Sample the left, center and right of four
bands of up to eight rows. Only use sampling to reject broad changes.
When neither axis splits into whole cells, a single exact comparison
decides between removing overlays and replacing the full image.
Compare other candidates exactly with native Buffer comparisons
in 16-row strips, then individual rows. For Up, accumulate differences
modulo 256 so a persistent change survives matching filtered rows. For
spans over 1024 bytes skip identical 512-byte blocks before adding. Split
at gaps of two cell rows once all differences cancel. When a band must
span the full width, consecutive changed cell rows cannot split. Stop
comparing if they already exceed the area limit even after excluding
the last cell row, which could merely cancel an Up delta. Collect up to 16
bands and, if more than three, minimize cell-aligned area over all pairs
of cut points (at most 105). The final band absorbs any overflow. With
placements remaining, look for clear vertical strips at the midpoint
and then the thirds. Try the larger remaining area first. Keep an
entire axis if the pixels do not divide evenly across the grid.

Send the original PNG above 50% combined cell-aligned area inline or
25% over file/shm (37.5% when the image does not divide evenly into
the grid and the last full reply took at least 16 ms), or if estimated savings fall below 10% including
96 bytes per image. When a single crop exceeds the compressed size of a solid-color base,
send the full image to replace that base. This avoids resending the
static editor after a blank startup frame.
Reconstruct only the first row of each crop using
cached spans of up to three preceding base rows. For Up, reuse the last
row only when it covers the whole missing span on the same base and is
closer than the top. Add or subtract four rows at a time modulo 256.
Reuse the decode buffer
for packing crops. On a multi-crop update the Worker can save the largest
crop's filtered rows and zlib stream together in at most 64 KiB per base.
Fill this cache once, then only reuse the stream on an exact byte match. Transfer the resulting PNG buffers directly to the
file/shm writer and encode only inline patches as base64.

For comparison candidates up to 2 MiB of compressed PNG, decode base64
into a dedicated buffer on the input thread and transfer ownership to the
worker. Return it with the result for reuse, including on decode errors.
For larger local candidates, use the same transfer only if the existing
file/shm output buffer has room. A superseding write can replace that
buffer while the worker owns it. Keep the replacement on a late reply.
Keep the original string for full output. Seeds and other large inputs
use worker-side base64 decoding. PNG inflation stays in the worker.

Reset on top-level navigation or document.open(), tab switch and resize.
Bypass comparison for a frame whose CDP root scroll offsets, top offset,
page scale or device dimensions changed. Carry this flag forward when a
queued frame is replaced. The first stationary frame is eligible again.
Input still starts motion capture. Nested scrolling, canceled input and
autonomous changes remain eligible, including video in a small area.
During continuous motion, retry after 500, 1000 and then 2000 ms when
a patch fails or three consecutive comparisons are superseded or cost
more time than the estimated transfer savings. After three misses, a
further expensive retry advances the backoff. A cheap result clears it.
The estimate scales the last full-frame acknowledgement
time by the fraction of bytes saved and includes round-trip latency.
A gap of at least 250 ms between distinct frames from Chrome resets the
backoff. Count changes even when a newer frame replaces them in the queue.
Draining the queue and receiving duplicates do not count as new changes.
On inline links with a full reply time of at least 30 ms, allow one
early comparison after a failed patch per retry interval. A transition
to a matching 4096-character base64 prefix can trigger it. In intervals
of at least one second, also allow it after the greater of 200 ms and
20 times the last comparison duration, covering top-row changes. Always
compare the entire candidate for correctness. A miss keeps the original
deadline. Expensive successful crops retain their normal cooldown.
Measure fast output separately. After six gaps below 100 ms between frames
ready for output, skip comparisons if the last full frame was acknowledged
in under 8 ms inline or 5 ms over file/shm and no reply is pending.
When a newer frame arrives during comparison on an idle link, allow half
the last full-frame reply time for the comparison. If the last inline
update was a patch, allow the full reply time. Until then keep only the
newest pending frame. If comparison finishes within budget but cannot
produce a patch, skip the obsolete full write when a different pending
frame is ready. Discard the unseen Worker base before draining the queue.
Once over budget, send the newest image immediately.
Discard the stale result and base, then reuse the worker with the latest
full image as seed. An isolated miss adds no retry delay. Viewport movement
always cancels the comparison without counting as a miss. Trace
`frame-skipped` with reason `superseded` for missed deadlines and
`patch-backoff` for the reason and duration of each pause. Ignore
replies from retired workers immediately. Ask them to close between
operations to avoid interrupting zlib initialization on Node 24.
LayerTree paint events can miss visible changes (see test/README.md).

Large CDP messages reuse one receive buffer, released after 5 s without
one. This wraps `consume` of the pinned ws receiver. Check it when updating
ws: a test fails if reuse stops. Freed frame memory stays in the macOS
malloc cache, so avoiding allocations matters more than collecting sooner:
`malloc_zone_pressure_relief` returned nothing on macOS 27.2.

Flow control: each frame is followed by DA1 (`CSI c`), and the next frame
waits for its reply (file/shm: 1 in flight, inline: 2, so SSH is not capped at one
frame per round trip; 1 s timeout). After 3 unanswered, or when startup saw
no DA1 reply, frames stop waiting and DA1 is only a probe every 2 s; any reply
resumes waiting. A size query holds frames and skips the replies of frames
already in flight before taking a DA1 reply as its sentinel.
WezTerm decodes and SHA-256-hashes every PNG on its parser thread (~70 ms
per Retina frame) and sends no OK for `a=T,i=`, so without this frames queued
for seconds. Quit collects the last reply while stdin is still raw.

iTerm2: CSI 16t/14t are in points. `OSC 1337;ReportCellSize` (sent to every
terminal; iTerm2 and WezTerm answer) adds the scale, applied only when CSI 16t
equals the reported points. For point-based replies outside tmux, check
XTVERSION once at startup. [iTerm2 3.7.10 added the left margin to image
placement](https://github.com/gnachman/iTerm2/commit/7aca7c555), so clicks
use the text grid directly from that version onward. For older or unknown
versions, shift clicks by half the difference between the window width and
the text grid width. Keep the last plausible margin (at most two cells)
when a narrower PTY leaves extra space.

### Input

- The terminal owns IME composition. Restore its hidden cursor after each
  frame so candidates follow the field. Use the effective image layer
  to handle same-row page moves. In background mode, send the latest
  position with the next frame or separately after 16 ms. In normal
  mode the anchor stays at the first URL cell, so skip redundant moves.
  Send the first position, row changes and tint changes immediately.
  Keep IME coordinates local to the pane under tmux.
  `lib/ime.js` watches focus, selection and scrolling in the top document
  and along the focused path through open shadow roots. Watch readonly
  and type changes on the focused control and style changes on one-pixel
  editor textareas, even off screen. Each caret or tab metadata watch
  keeps its reader and last value in a CDP object. Retain the previous
  icon on both sides when only the title changes. Release the object
  on exit and fall back to direct evaluation if the handle fails.
  Only coordinates and focus state return from the field. Native
  controls use estimated text widths, so wrapping and complex layouts can
  shift the anchor. A selected URL anchors at the start of the edit area.
  `document.open()` clears window listeners but preserves pending evaluations
  and mutation observers. Reuse the caret and metadata watches and reattach
  their listeners when the document root changes.
- Page search queries and scroll restoration belong to one search and
  one document. Discard queued queries on cancellation. Enter keeps
  the final query unless another search or document supersedes it.
- Windows default to `normal` regardless of locale or committed text.
  Only `auto` probes layer support at startup. `--image-layer` takes
  precedence over `CASTY_IMAGE_LAYER`, then the saved `imageLayer`.
  In `auto`, send [Kitty feature queries](https://sw.kovidgoyal.net/kitty/graphics-protocol/#querying-support-for-protocol-features)
  for the base (-1073741826) and crop (-1073741825) before the existing
  DA1. Require matching IDs, actions and z values for transmit and display
  (`e=T`) and, with confirmed shm outside tmux, placement (`e=p`).
  An explicit but incomplete feature report selects `normal`. If no action
  was echoed, fall back to XTVERSION then TERM_PROGRAM. A transfer OK
  alone cannot confirm the drawing order. The fallback selects `background`
  for kitty, Ghostty, iTerm2 and WezTerm to keep non-default cell
  backgrounds, including kitty’s contrasting preedit background, visible.
  For other terminals, including Rio 0.5.32 and 0.6.0, use `normal` (default z for the
  base and z=1 for crops). Restore the hidden cursor at the first URL
  cell while a page field has focus so the page cannot cover preedit.
  Both modes apply to reused placements too.
  When auto detects background support, use normal until a page caret
  has a visible anchor. For an English browser language, first wait for
  typed Han, kana, Hangul or Bopomofo unless LC_ALL, LC_CTYPE, LC_MESSAGES
  or LANG indicates Japanese, Chinese or Korean. Until then, use the URL
  cell for preedit. Bracketed paste does not opt in. Keep the decision
  across tabs in the same window. Switch to background while a page
  caret is visible once enabled. A change
  invalidates the patch and placement caches and replays the newest
  complete frame through normal flow control. If the cache expired,
  request a fresh frame on focus. Explicit settings stay fixed.
  The doctor reports the negotiated composition layer.
  bcon draws an opaque preedit overlay after foreground images. Select
  `native` for it in both `normal` and `auto` regardless of negative z support. Other
  terminals can explicitly select `native` when the system IME draws its
  own overlay. Use normal placements and restore the hidden cursor at
  the field even before the first CJK input. Keep the original colors
  and placements through focus changes. No IME state probe is needed.
  bcon also keeps its own foreground in explicit background mode.
  On other terminals outside tmux, query OSC 10 at startup. With a valid
  RGB reply in background mode, use #757575 for the default foreground while a page field has
  a visible caret. Refresh the saved color when the terminal reports a new
  color scheme. If the terminal still reports the tint or does not respond,
  keep the last known color. Restore it on blur, address editing, dialogs
  and exit. The gray contrasts with black and white but can blend into
  midtone backgrounds.
- Headless Shell can commit a blank Chrome error document. Match
  `Page.navigate` errors and document `Network.loadingFailed` events to
  the failed loader, even when the host and page sockets deliver them in
  reverse order. Chrome uses the loader ID as the navigation request ID.
  Before continuing an existing top-level Fetch pause, enable Network on
  the direct socket without awaiting a reply. Stop at response headers or
  when loading stops. This also covers link clicks without collecting
  ongoing page traffic. Leave requests, DNS and proxy settings unchanged.
- For certificate diagnostics on shells without Network events, observe
  `Security.certificateError` on the host's Page session and match the
  top-level loader and failed URL for display only. The event identifies
  neither the presented certificate nor whether Chrome would allow an
  exception (e.g. HSTS). Never use the URL and error code as a trust key.
- SGR 1006 mouse reports for clicks, drag and scroll. Outside tmux,
  ask the immediate terminal about mode 1016 (DECRQM) before the startup
  DA1. Use pixel coordinates for set, reset or permanently set replies.
  If there is no reply, retain the Ghostty fallback. Ignore late replies
  and keep tmux in cell coordinates even if its client supports pixels.
- After 100 ms without a hover dispatch, allow one follow-up at 8 ms.
  Sustained hover stays at 16 ms with one command in flight. A press
  still flushes the final pending position before the button event.
- Preserve one intermediate position for consecutive unmodified left drag
  reports. Keep the earlier timestamp across reads. Within a millisecond,
  retain report 2, 4, 8 and so on when a later endpoint arrives. Submit at
  most two distinct moves on the same viewport. Blink may deliver one
  pointermove with both samples available through getCoalescedEvents().
- Ignore vertical wheel releases before merging queued deltas.
- Pending motion and wheel reports are coalesced (same-direction wheel deltas add up, max 300 px); stale wheel reports are discarded
- A wheel report scrolls 100 CSS px (a notch), or one terminal row (config `scrollStep`,
  `auto` = row when macOption):
  trackpads send one report per line of travel (Ghostty ~300/s on a flick,
  iTerm2 ~110/s, WezTerm at most one per frame, its delta dropped)
- Axis lock: within a gesture (250 ms gap) only the axis most of its reports
  use passes; WezTerm and Ghostty interleave stray sideways reports
- On macOS, `:where(:root) { overscroll-behavior-y: none }` (adopted sheet,
  top frame) stops the rubber band, which bounced on every wheel past an edge
- Query Kitty keyboard support (`CSI ? u`) before the startup DA1. Only after a
  reply, push 31, query the active flags and pop in one write before a second
  DA1. Use the reported subset for the window and pop on exit. Keep all-key
  reporting (8) even without associated text (16), as in bunterm's mask 11.
  Drop 16 when 8 is missing. Prefer associated text, then shifted and base
  layout information (4). Reconstruct missing text from key codes, Shift and
  Caps Lock using US punctuation when the layout is unknown.
- With flag 2, track physical presses across tabs. Normalize duplicate presses
  before resolving shortcuts and keep repeats with the original input owner.
  With one UTF-16 unit send keyDown with text. Blink dispatches keypress
  after an uncanceled keydown. Keep rawKeyDown plus char for U+F700–F7FF,
  reserved by macOS Blink, and rawKeyDown alone for non-text presses.
  Send longer associated text via Input.insertText between key events.
  Release held keys on terminal blur, deactivation and
  switches to casty UI. Navigation drops the previous document's keys.
  Unencoded text and legacy keys keep their immediate key-up.
- Ask only the immediate terminal. In tmux without a keyboard reply, request
  modifyOtherKeys mode 1 and accept both CSI u and xterm extended keys.
  Passing a keyboard mode through to the outer terminal affects other panes.
- Quit bypasses the input queue; page clicks cancel address-bar editing
- A page can block its renderer for as long as it likes. A browser command (tabs,
  address bar, history) that waited while one input ran for 1 s abandons
  that input and drops the ones queued before the command. A crashed page
  receives no input at all until it is reloaded.
- Mac Option key: Unicode chars and legacy ESC b/f arrows are mapped via rawBindings.
  Explicit key bindings take priority when the terminal sends identical bytes for
  Option+F and Option+Right. These fallbacks are enabled on macOS by default.
  Use `--mac-option` over SSH from a Mac.
- Each casty window decodes its stdin stream once, across tab switches. Legacy Esc
  prefixes have a single 50 ms deadline. With encoded Escape (flag 1 or 8),
  wait up to 1 s for split Esc and CSI prefixes.
  Pending keystrokes belong to the document, editor, menu or dialog that received them.
  A focus change invalidates the old keystroke while the decoder still consumes the
  complete sequence. A mouse release finishes the original press. Paste stays attached
  to the field or document where it began.
- Merge wheel deltas only within the same terminal cell, modifier state and age limit.
  While input is blocked, identical unmodified vertical wheel ticks can
  merge across up to four plain letter releases. Deliver the releases
  first, retaining key order. Presses and shortcuts remain barriers.
  Queue the final throttled hover before a page mouse press.
  Count clicks at arrival so CDP stalls cannot manufacture double clicks.
  Request focus events independently of keyboard flags. Terminal blur resets
  the wheel gesture and cancels drags, including those owned by hidden tabs.
- A trusted main-frame click allows one text copy within 500 ms via
  `writeText` or a trusted `copy` event. Collect it asynchronously after
  activation, discard late results on focus changes and send OSC 52.
  Page scripts have no access to terminal clipboard reads.
- OSC 52 clipboard reads allow time for terminal permission prompts without blocking input.
- Printable ASCII is sent as key events (US-layout virtual key codes) so page
  shortcuts see keydown; other text uses `Input.insertText`
- Command choices share the address row so they remain visible over Kitty
  images. Keep the typed text separate from the highlighted command and
  the history preview. A terminal process retains up to 100 recent HTTP(S)
  addresses from committed main-frame and same-document navigation. Skip
  userinfo, strip queries and fragments, and require a path prefix before
  previewing a path. Completion performs no CDP calls or disk reads.
- Page search (Alt+S) is append-only editing in the address bar with a drawn
  caret, since frames keep arriving and move the terminal cursor. Each change
  runs `window.find()` from the start of the current match (headless has no
  find UI); an implicit end such as a page click keeps the match
- Headless cancels every file chooser, so `Page.setInterceptFileChooserDialog`
  is on: the address bar asks for a path (a casty-owned dialog, like media
  permission) and `DOM.setFileInputFiles` supplies it. Chrome accepts a missing
  path as an empty file, so casty checks it first. `showOpenFilePicker()` is
  not intercepted
- `/pdf` reads `Page.printToPDF` as a stream and counts page objects for the
  status line (CDP reports no page count; headless has no PDF viewer for a
  preview). `/shot` uses `captureBeyondViewport` through the viewport queue,
  with rendering paused. `/mhtml` writes the complete `Page.captureSnapshot`
  response to a newly claimed file. Large archives consume memory in one go.
- `/touch` uses single-touch emulation per page. Scale touch points like
  mouse coordinates. Cancel a held gesture on tab, focus or geometry changes.
- `/drop` asks for a target and then a single path. Drag events take CSS
  pixels directly. Recheck the hit node before drag entry and drop. Navigation,
  hiding the tab or resizing cancels the prompt. A changing page may reject
  the drop, and CDP does not atomically bind a drop to a DOM node.
- `/stop` calls `Page.stopLoading`. On `Inspector.targetCrashed`, discard
  pending input and offer `/reload`. The existing stream resumes after reload.
- Esc also calls `exitFullscreen` (headless has no browser UI to do it)
- The emulated screen equals the viewport (headless default screen is tiny,
  which breaks fullscreen players and looks like headless)

## Usage

```bash
casty https://google.com
```

## Browser quality references

Start with [TWeb](https://github.com/keyolk/tweb) for tmux visibility,
input, form controls and performance comparisons. Also check
[terminal-browser](https://github.com/zenbu-labs/terminal-browser) for
rendering and terminal integration and [kittybrowser](https://github.com/graiz/kittybrowser)
for CDP, zoom and color schemes. Record equivalent test conditions and
unmeasured cases. See [the 2.x plan](docs/quality-2.x.md).

### Background rendering

With `minimizeBackgroundTabs` enabled, only after a successful switch or a
background open, the terminal asks the host to minimize the inactive page.
Skip dialogs and shared Chrome windows. The host checks ownership and the
selected target, and only restores windows it minimized. Restore before
activation so viewport setup and the first frame use a visible page.
Unsupported minimize requests leave normal rendering enabled.

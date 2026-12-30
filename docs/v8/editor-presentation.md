# Monaco through kitty, 2026-12-30

Input to the first visible matching pixels on X11. Linux x64 WSL,
Xvfb 1440×990×24, software GL, kitty 0.41.1 (1440×900, no config),
local direct connections. No SSH, physical display scanout or real GPU.
Use [the comparison launchers](../../test/README.md#click-to-display-comparison-on-linux)
with casty 80b82c9, Node 24.18.0, Headless Shell 159.0.8154.59,
terminal-browser 0.19.0 and TWeb 0.1.57 (headless, GPU disabled).
Keep each client's default zoom, frame limit and layer settings.
The same 40 CSS px line measured 45, 40 and 32 terminal pixels
respectively. These are user-facing comparisons, with different raster
workloads and possible scaling costs. No attribution to CDP alone.

## Reproduction

Serve Monaco 0.52.2 min/vs on loopback with the absolute AMD path
from [the editor fixture](../../scripts/e2e/monaco.mjs). Place the editor
4% from the left, 16% from the top, 90% wide and 52% high. Set font size
28, line height 40, solid cursor width 4, no minimap, line numbers,
folding, quick suggestions or word-based suggestions. Use vs-dark
with green text (#00ff00), a magenta caret (#ff00ff), ochre selection
(#997700) and blue suggest background (#0033ff). Start focused after
one m on line one. Use 300 lines of abcd below it.

Use the XTest and XGetImage setup in [compare.py](../../scripts/e2e/compare.py).
Send XTestFakeKeyEvent press and release, flush, poll the visible
line with 1 ms sleeps. Start just before the press. For typing, left
and Shift+Right require the rightmost matching pixel of the glyph,
caret or selection to move over 6 px in the expected direction.
Exclude two warmup m keys. Send 24 m keys, 18 Left and 12 Shift+Right.
Wait at least 60 ms after presentation and target 165 + (13i mod 21)
ms between key presses in each series. Verify the first line has
27 m characters before moving left. Each workload gets a fresh profile.

For the large model replace the filler with 100,000 copies of
`function example() { return 1234; }\n` in plaintext. For motion pan
a random RGB texture 8 px per requestAnimationFrame on a 960×224 canvas
scaled to the bottom 30% of the page, below the editor. This exercises
frame contention without a video decoder. The TWeb motion page appeared
offset and clipped. Treat that result as illustrative only.

For fixed cadence send 24 more m presses at 100 ms intervals regardless
of display. Use the total change in rightmost ink position divided by 24
as the advance. Count a glyph when the right edge reaches 60% of that
advance into its column. Check the final text separately. For this trial
use 300 lines of d with lengths cycling from 2 to 30, then send 12
PageDown keys about 310 ms apart. Detect the first width change on the
third visible row. This measures the start of scrolling.

For completion open a fresh JavaScript model with the following content
and put the cursor after settings. Allow the worker to load before typing.

```js
const settings = {width: 10, height: 12};
settings
```

Measure period to the blue suggestion widget. Dismiss with Escape, delete
the dot, repeat six times. Finally type w and press Tab. Measure Tab to
widget disappearance and verify settings.width in the model. Do not
compare to cold language service startup. Discard initial pilots with
a relative AMD path, a model switch or Backspace alone (the list could
stay open). The widget timer does not identify the first fully populated
row. Verify the list by screenshot.

## Japanese input

On a separate Xvfb display, use Fcitx5 with its IBus frontend and Mozc,
kitty with GLFW_IM_MODULE=ibus, and the same plain Monaco page.
Wait for IBus, activate Mozc, type nihongo with 115 ms spacing, press
Space and then Enter. Inspect the window before and after conversion
and check the model after committing. All three produced m日本語.
In this run casty showed にほんご and 日本語 near the caret, TWeb at
the top left of the window. For terminal-browser neither was visible
at the editor caret. The change between preedit and conversion was by
the right edge of the window. One observation each. Do not infer IME
support on other systems. Exclude latency from these functional checks.

## Input to display

Milliseconds, median / interpolated p95. Plain and large typing pool
two passes in opposite client order, casty → terminal-browser → TWeb
and back. Some separate IME checks overlapped the first pass on the
same machine. Other rows use one run each. No CPU, transfer volume or
maximum throughput measurements. Differences of a few ms can be noise.

| Operation | n per client | terminal-browser | casty auto | TWeb |
|---|---:|---:|---:|---:|
| Typing at 10 keys/s | 24 | 31.1 / 32.8 | 52.0 / 77.6 | 83.9 / 100.2 |
| PageDown | 12 | 58.3 / 73.8 | 76.2 / 103.1 | 75.7 / 89.4 |
| Typing with motion | 24 | 93.8 / 117.1 | 144.1 / 170.9 | 173.0 / 224.8 |
| Typing | 48 | 33.0 / 51.7 | 71.4 / 113.9 | 79.9 / 86.4 |
| Left | 36 | 30.0 / 36.6 | 66.2 / 87.1 | 79.9 / 86.6 |
| Shift+Right | 24 | 30.2 / 32.9 | 70.0 / 88.4 | 83.8 / 121.3 |
| Typing above 100k lines | 48 | 33.6 / 42.1 | 85.4 / 110.0 | 79.7 / 97.6 |

All clients displayed 24 distinct advances for the 24 fixed-cadence
keys. A single median hides substantial variation. Plain typing pass
medians were 46.0 then 30.9 for terminal-browser, 50.8 then 85.6 for
casty, 79.3 then 80.3 for TWeb. The pooled casty median is between two
clusters. Avoid treating it as the expected time of every keystroke.

As an exploratory control repeat plain editing with CASTY_IMAGE_LAYER=normal.
Median / p95 for typing was 37.8 / 60.0 and 45.0 / 64.1 ms. Left was
37.2 / 73.3 and 45.5 / 74.8. Xvfb exited before the first selection
series completed. The second gave 57.8 / 98.2 and overlapped a TWeb
completion retry on another display. These were separate runs after
the auto trials, not a randomized estimate of the layer effect. With
normal placement casty parks preedit at the address row.

## JavaScript suggestions

The first dot on the loaded model took 85.8 ms in terminal-browser,
125.4 ms in casty and 120.9 ms in TWeb (one first measurement each).
Six reopens had medians of 52.8 and 85.2 ms for terminal-browser
and casty respectively. Tab to dismissal took 35.3 and 88.6 ms.
TWeb accepted width in the Backspace pilot (60.2 ms to dismiss).
On TWeb the list stayed visible with Backspace alone. The Escape retry
returned to an opening screen and Left then Delete did not yield a
reliable close and reopen either. Omit the TWeb reopen metric.
Later first-dot samples in these retries were 135.3 and 207.4 ms,
the latter overlapping the normal-layer control. Keep these checks
separate from full VS Code, extension host or remote language server
latency. No production setting changes.

## English sessions before the first CJK input

On 3a0318c plus this change, repeat plain typing with LANG=en_US.UTF-8,
LC_ALL, LANGUAGE and LC_CTYPE unset. Use fresh kitty windows in order
background, auto, auto, background. Keep the caret visible throughout.
Fixed background reproduces the old focused placement. This comparison
does not measure the extra frame previously sent on focus. Use the
same XTest glyph edges, 24 measured keys per run after two warmups.
All four first lines contained the expected 27 m characters.

| Layer | Run medians (ms) | Pooled median / p95 (ms) |
|---|---:|---:|
| Background | 92.3, 54.2 | 82.4 / 98.6 |
| Auto | 38.5, 41.5 | 40.9 / 44.3 |

The control varied considerably. Both auto runs had lower medians,
but this does not predict a fixed saving on other machines. No change
to compression, thresholds or transport. No CPU or byte comparison.

[Kitty's IME handling](https://github.com/kovidgoyal/kitty/blob/v0.41.1/kitty/keys.c)
updates its own overlay on preedit and sends the commit to the child.
There is no advance notice here to move the first composition. Keep
it visible on the address row while waiting. With the same Fcitx5
setup as above on a fresh display, repeat nihongo, Space, Enter twice
without moving focus. Verify both intermediate strings by screenshot
and the final line m日本語日本語 via the loopback server. With English
LANG the first pair appeared on the address row, the second near
the caret. With ja_JP.UTF-8 both appeared near the caret. The second
session used a different terminal cell size. No timing comparison
between locales. The session remembers the first typed CJK signal
until exit. Unmarked pasted text can look like typing. For other
scripts on English systems use explicit background to compose in
the field. No new check on macOS, Ghostty or over SSH in this trial.

## Native IME overlays

Starting at 04b3808, isolate placement order from cursor position. A
control checkout forces normal z values in selectLayers with the cursor
still at the field. Compare with fixed background, then repeat with
`--image-layer native` on the candidate. This mode keeps the cursor at
the page caret even in English and leaves terminal colors alone.
`--image-layer normal` still puts composition on the address row.

### Where composition is drawn

* [bcon 1.12.0](https://github.com/sanohiro/bcon/blob/v1.12.0/src/main.rs#L7721-L7729)
  renders nonnegative image placements before its
  [preedit overlay](https://github.com/sanohiro/bcon/blob/v1.12.0/src/main.rs#L7971-L8037).
  The same order exists in 1.11.0. Use the existing bcon identification
  for automatic native placement. No negative z capability is required.
* [Kitty](https://github.com/kovidgoyal/kitty/blob/v0.41.1/kitty/keys.c)
  can consume composition updates locally. A visible candidate popup
  alone does not establish that the reading is visible.
* [WezTerm](https://wezterm.org/config/lua/config/ime_preedit_rendering.html)
  can delegate composition to the system on X11. Its
  [composition status](https://wezterm.org/config/lua/window/composition_status.html)
  belongs to the terminal's Lua environment. No portable notification of
  the start of composition was found for a PTY application over SSH.

### Desktop checks

Use Xvfb 1320×840, software GL, Headless Shell 159.0.8154.59 and
Fcitx5/Mozc in a private D-Bus session and profile. Open a loopback page
with two inputs (white autofocus, then black, 24 px text). Activate
Mozc, type nihongo at 105 ms intervals, Space then Enter. Tab to the
second field and repeat. Capture the X root during reading, conversion
and after commit. Check both values in the local HTTP log.

| Terminal | Observed with normal z and field anchor |
|---|---|
| kitty 0.41.1, IBus | Default inline preedit hidden. The separate candidate list could still appear. |
| Ghostty 1.4.0, GTK fcitx | Default inline preedit hidden. With external preedit, reading and conversion appeared near both fields. |
| WezTerm 20240203-110809-5046fc22, XIM | Builtin showed boxes in this setup. System showed the reading and conversion in an external window. |

Both fields received 日本語 for all three. Kitty and Ghostty rendered
inline preedit with background placement. For the external trial set
`PreeditEnabledByDefault=False` in the isolated Fcitx5 Behavior section.
For WezTerm also use `ime_preedit_rendering="System"`. Kitty's external
window started at the top left. Sending Left after focus moved it to
the first field, but Tab to the next field left the popup behind. Do
not inject keys to reposition it. Keep native opt-in outside bcon.
No system IME settings are changed by casty. No macOS or SSH test.

### bcon on QEMU/KVM

Use the sibling bcon apps overlay, release bcon 1.12.0, Node 24.18.0,
Chromium Headless Shell 156.0.8078.149, Fcitx5 5.1.12 and Mozc
2.29.5160.102. At 1024×768 use 10×20 cells, zoom 1.25. Place 270×46
inputs with 5 px padding at CSS (156,90) and (288,250). Click each,
activate Mozc with Ctrl+Space, type nihongo, Space, Enter and deactivate.
Match the reading and conversion glyphs at cells (20,8) and (36,18),
zero based. Repeat at (3,0) after Alt+L. Cancel URL editing, submit
and check both query values.

In an initial auto trial, shm, inline and auto passed. File transfer
once put the second preedit and conversion at (0,1). The form received
both values. The cause remains unresolved. After retaining the actual
page anchor across layer changes, repeat file, shm, file, inline,
auto and file in fresh casty windows. All six passed all positions
and values. This does not prove the initial offset is fixed.

For a separate focus control use inline transport, Japanese locale,
transparent CSS carets and no focus outlines. Wait 2.6 s after the
first page paint. Alternate clicks at (240,170) and (900,600) six times
with 320 ms after each release. Count frame-sent from the first press
until quit. Sum the trace bytes field, including any unrelated frames.

| Mode | Sends | Payload bytes |
|---|---:|---:|
| Auto at 04b3808 | 12 | 216192 |
| Auto with native bcon overlay | 1 | 18016 |
| Fixed background control | 1 | 18016 |

One trial each. This isolates redundant sends when focus changes
without changing pixels. Real typing and blinking carets still generate
frames. A separate two-field inline edit run sent 110292 bytes before
and 119164 after. No general bandwidth, CPU or typing latency gain
is established by these trials.

## Near-edge clicks and IME placement on bcon

At 86be47d repeat the two-field test above with borderless inputs using
border-box sizing. In QEMU click at (230,190) and (400,390). Each point
is inside the corresponding field. Log click targets in the test page.
With SGR cells on file and shm, Chrome received (180,136) and (316,296).
Both y values are exactly the exclusive bottom edges. The target was the
body, and preedit appeared at (0,1). Centre clicks worked in six windows.
This explains a reproducible miss. The earlier incident submitted both
values and has no click trace, so its cause is still unknown.

[bcon reports mode 1016](https://github.com/sanohiro/bcon/blob/v1.12.0/src/terminal/parser.rs)
and sends [grid-relative pixels](https://github.com/sanohiro/bcon/blob/v1.12.0/src/main.rs).
With DECRQM at startup, the same clicks reached the inputs at (178,129)
and (314,289). In four fresh windows (file, shm, inline, file), both
readings, conversions and submitted values matched. Run
`npm run e2e:bcon -- --ime file shm` to repeat the field checks.
The regression uses bcon's Mozc glyph matching and checks a new HTTP
request for each window. The earlier URL conversion check is separate.
No change to IME placement or drawing order.

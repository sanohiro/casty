# Editing and drawing in web apps

Linux x64, Chrome Headless Shell 159.0.8154.59. The browser is real.
The terminal reports are synthetic. No physical IME, tablet, SSH
connection, native ARM64 or terminal presentation measurements.

## Japanese text and JavaScript completion

Baseline `8423e92`. Inspect monaco-editor 0.52.2 under
`esm/vs/editor/browser/controller/textAreaHandler.js` (649–706).
On this platform Monaco moves a one-pixel textarea to the visible
cursor. Its position already determines both clamped coordinates.
Skip the computed style, value read, newline scan and canvas measurement
for that size. Watch the field's style while waiting so delayed editor
layout can move the anchor without another input event. The ordinary
measurement path still handles larger fields.

Start Monaco as in [the editor check](../../test/README.md#monaco-editor).
Use font size 18, no minimap, a plaintext model containing six repeats
of 日本語の編集, and a cursor at line 1 column 15. Loop 1,000 calls of
nextCaret(null) within one Runtime.evaluate and time with performance.now.
Node 24 ABBA runs took 93.2/95.7 ms before and 2.3/2.1 ms after. Every
run returned [332, 0]. This measures the page-side lookup only.

With the screencast running, each version delivered all 70 Japanese
commits and ten newlines. The final IME anchor [80, 240] matched the
editor. One run per version, milliseconds.

| Node | First dot to suggestions | Ctrl+Space to suggestions | Model edit median / p95 |
|---|---:|---:|---:|
| 22.24.0 | 378 | 115 | 2 / 4 |
| 24.18.0 | 380 | 127 | 2 / 4 |
| 26.15.1 | 383 | 119 | 2 / 4 |

The first trigger includes language service initialization. The two
triggers exercise different states and are not a before/after comparison.
The completion key bindings are in the package's
`esm/vs/editor/contrib/suggest/browser/suggestController.js` (654–707).
With default word suggestions, repeating Japanese phrases made some
Enter presses accept a visible suggestion. All ten keydowns reached
the page. Disable word and automatic typing suggestions in the fixture
to isolate plain newlines, and test deliberate acceptance separately.
Leave application settings and key routing unchanged in casty.

### Filtering and accepting a suggestion

After 636d909, enable default suggestions until the newline trial.
Monaco 0.52.2 suggestModel.js (138–149, 292–299) refilters on model
changes outside composition and rechecks at composition end.
suggestController.js (689–706) accepts Tab with a focused suggestion.
Reopen the list, filter with `wi`, then send Tab immediately followed
by `; //日本語`. Check for `settings.width; //日本語` in the model.

Use the editor check in separate Node 24 processes, ABBA BAAB with
B passing `--direct-dot`. This bypasses input routing for both dots
but keeps the same CDP key phases, motion signal and screencast.
Measure from before submission, polling every 5 ms. First-dot median
379 ms in both paths. Second-dot median 123 ms (111–128) through
the queue and 114.5 ms (112–123) directly. Both include the language
service and browser. The direct trial awaits the key reply before
its first poll. Four observations per path with overlapping ranges
give little reason to bypass ordering guarantees in production.

Normal path medians for Ctrl+Space, filtering and the complete Tab
burst were 121, 12 and 22 ms. All eight trials and one normal run
each on Node 22 and 26 passed, including the Japanese text and caret.

## Canvas strokes and SVG drags

Compare 8423e92 and the drag change following 8c2fc14 using the
[drawing check](../../test/README.md#canvas-and-svg). Excalidraw 0.18.0
App.tsx (8585–8606) records distinct freehand positions. tldraw 3.15.3
Drawing.ts (75–90) also distinguishes mouse and pen input. A terminal
doesn't supply a pen's pressure or intermediate positions lost upstream.
Preserve one earlier real position in adjacent left drag reports with
matching modifiers and different arrival times. Submit it together with
the latest one on a single viewport. Await both before the release.
Blink can still combine them. Serial waits in exploratory runs delayed
release to about 47 ms. Pairing within the same millisecond doubled
commands for batches of eight for little gain (RMS 19.70 to 19.39 px).

Node 24.18.0, separate processes ABBA BAAB, median of four per version.
Each pair is baseline / candidate. CPU covers Node including measurement,
excluding Chrome. Bytes count serialized move parameters only. Time to
acknowledge release and the following key starts at the same stdin write.

| Reports/read | Page moves | RMS y error px | Release ms | Key ms | CPU ms | Move bytes | Frames / duration ms (before → after) |
|---:|---:|---:|---:|---:|---:|---:|---|
| 1 | 32.5 / 61 | 5.31 / 3.11 | 26.38 / 12.48 | 27.78 / 13.72 | 33.11 / 44.70 | 2598 / 6797 | 32 / 571 → 31 / 557 |
| 4 | 30 / 30 | 5.15 / 5.15 | 1.71 / 1.66 | 2.94 / 3.09 | 25.22 / 25.52 | 2400 / 2400 | 30 / 540 → 30 / 542 |
| 8 | 15 / 15 | 19.70 / 19.70 | 1.80 / 1.83 | 3.13 / 3.14 | 18.45 / 17.96 | 1200 / 1200 | 15 / 538 → 15 / 536 |

Keep the trade for stroke fidelity. At one report per read, 85 move
commands yielded 61 visible-to-script positions, at about 56 screencast
frames/s in both versions. Release depends on frame phase (15.5–29.8 ms
before and 2.0–17.5 ms after). No general latency or FPS guarantee.

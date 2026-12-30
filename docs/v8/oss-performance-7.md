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

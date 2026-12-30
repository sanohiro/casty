# Input, capture and presentation, 2026-12-30

Linux x64 WSL, Node 24.18.0, Headless Shell 159.0.8154.59,
casty 86be47d with normal layers, kitty 0.41.1 on a dedicated
1440×990 Xvfb display, software rendering. The video trial includes
the pixel negotiation in 8321552. No physical panel, hardware GPU,
ARM64, WAN or macOS claim. These are exploratory runs on a shared host.
Some overlap with QEMU or test processes, especially the last compositor
trial. Compare ranges and counterexamples before changing a default.

## From dispatch to a matching Chrome PNG

Set CASTY_TEST_HEADLESS_SHELL to the executable. Run
`node scripts/e2e/key-frame.mjs` in a new process per flag, first in
table order and then in reverse. Each key sets the first pixel's red
channel to a new ID. Match it after timing by inflating each PNG.
Use 26 keys spaced about 99–115 ms apart per scene. Exclude the first
two from latency. No missed markers in these runs. The first scene has
a stationary textured canvas, the second pans it at every animation frame.
The CDP reply measures completion of both key commands. PNG arrival
includes rendering, encoding, transport and Node handling. No terminal.

| Chrome argument | Static median ms | Pan median ms | Pan p95 ms | Pan frames/s | Pan PNG MB | Pan Node CPU ms |
|---|---:|---:|---:|---:|---:|---:|
| Default | 23.7 / 22.7 | 62.0 / 66.0 | 70.6 / 96.6 | 52.5 / 45.4 | 14.2 / 12.2 | 262 / 249 |
| --disable-frame-rate-limit | 23.4 / 21.0 | 60.9 / 48.5 | 91.3 / 67.7 | 62.8 / 75.1 | 17.0 / 20.3 | 392 / 340 |
| --run-all-compositor-stages-before-draw | 33.6 / 32.7 | 49.0 / 61.8 | 58.8 / 108.3 | 53.5 / 48.0 | 14.5 / 13.0 | 280 / 252 |
| --disable-gpu | 21.0 / 20.2 | 57.0 / 53.3 | 67.8 / 75.0 | 52.3 / 53.1 | 14.1 / 14.4 | 271 / 279 |

Bytes and CPU include warmup keys and 150 ms drain, exclude offline
decoding and Chrome CPU. Static runs delivered about 8.9 frames/s and
2.4 MB each. Default dispatch reply medians were 1.7–1.9 ms static and
1.4–1.9 ms panning. Most of the time to the first matching image is
still outstanding when dispatch completes.

Keep default scheduling. Uncapping adds bandwidth and CPU. Running all
stages regressed static use. It also lost on static clicks through kitty
(44–49 vs 35–39 ms in a separate wrapper/default/default/wrapper pass,
20 clicks per run). Software rendering cannot justify disabling real GPU
acceleration for WebGL and video users.

## Click to a visible colour change

Use [the Linux comparison setup](../../test/README.md#click-to-display-comparison-on-linux)
with PIXEL_DISABLE_GPU=1, a fresh home per client and the same X server.
Use `python3 scripts/e2e/compare.py --large --fine --reps 22 --patch casty terminal-browser terminal-browser casty`.
Repeat with --pan replacing --patch, then --video movie.webm and 20 reps.
Generate the local silent fixture with
`ffmpeg -f lavfi -i testsrc2=s=1280x720:r=30 -t 4 -c:v libvpx -deadline realtime -cpu-used 6 -b:v 2M -threads 4 movie.webm`.
The green marker advances on video frame callbacks. Its visible change
rate over three seconds after clicks is a proxy for presentation.

| Scene | casty medians ms | terminal-browser 0.19.0 medians ms | Visible changes/s respectively |
|---|---:|---:|---|
| Patch | 35.4 / 33.9 | 28.2 / 27.4 | On demand |
| Panning texture | 129.7 / 137.7 | 120.3 / 116.2 | 36–40 vs 36–38 |
| VP8 video | 78.4 / 95.5 | 52.9 / 52.2 | 29–30 vs 29–30 |

The [Electron client](https://github.com/zenbu-labs/terminal-browser/tree/v0.19.0)
handles paint events with a dirty rectangle and a texture, software
frame or bitmap (distribution browser/dist/main.js, lines 11301–11313).
[Chrome's CDP path](https://github.com/chromium/chromium/blob/159.0.8154.59/content/browser/devtools/protocol/page_handler.cc#L2099-L2126)
posts a bitmap encode before delivering the event. Casty receives the
full encoded image before it can compute a crop. Different client
versions, zoom and rendering paths prevent assigning the entire gap to
that encode. These click tests do not replace [stroke timing](drawing-pipeline.md).

## SSH and inline transfer

Repeat the patch and pan trials with 20 clicks, first through OpenSSH,
then CASTY_TRANSPORT=inline locally. Use a disposable local sshd -i
over ProxyCommand pipes with a PTY, fresh home and the same executable
and shell. This includes encryption and PTY handling without a network
hop. One pair gave 49.7 vs 36.8 ms static and 179.7 vs 146.1 ms
panning. Repeat pan over SSH in default, -C, -C, default order.
Default medians were 164.7 and 140.2 ms at 23.7 and 24.3 changes/s.
Compression gave 148.3 and 172.3 ms at 22.7 and 23.3 changes/s.
No consistent benefit. Bandwidth-limited links may differ.

## Monaco JavaScript completion

Run [editor.mjs](../../test/README.md) with Monaco 0.52.2 in normal,
--direct-dot, --direct-dot, normal order. In the package's
esm/vs/editor/contrib/suggest/browser/suggestModel.js, typing a trigger
character starts completion providers. In suggestWidget.js, _show
schedules the visible class after 100 ms. The previous test waited for
that class. Now also poll for a focused row with layout and matching text.

| Trial | Cold row ms | Reopened row ms | Reopened visible class ms | Filter ms | Accept and type ms |
|---|---:|---:|---:|---:|---:|
| Normal | 338 | 24 | 114 | 13 | 28 |
| Direct | 663 | 31 | 125 | 13 | 31 |
| Direct | 652 | 31 | 123 | 15 | 29 |
| Normal | 505 | 41 | 131 | 12 | 35 |

All four runs received all 80 Japanese edits and newlines with a 2 ms
median model change. Direct dispatch showed no consistent warm win.
Keep normal key ordering. DOM layout, CSS state and [terminal pixels](editor-presentation.md)
are separate milestones. These checks do not measure a VS Code extension host.

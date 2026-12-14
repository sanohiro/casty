# WezTerm on Windows with WSL 2

[日本語](README.ja.md) · [ConPTY setup](../../README.md#windows-with-wsl-2)

With the ConPTY bundled with WezTerm 20240203, casty showed the address bar but the page stayed blank. A `wezterm record` capture of a small image sent through `wsl.exe` showed that the Kitty graphics command disappeared while the surrounding text survived. After we replaced `conpty.dll` and `OpenConsole.exe` in a separate copy of WezTerm, the recording contained the command and the page rendered. The updated setup passed **40 of 40 checks** with this update.

## Test setup

- 2026-12-12, Windows x64, WezTerm 20240203-110809-5046fc22, Microsoft.Windows.Console.ConPTY 1.25.261109001
- WSL 2 (WLinux) via `wsl.exe`, casty 1.5.0 (`8757797`), Chrome Headless Shell 159.0.8154.59
- 110 columns by 32 rows, font size 14, 11 × 25 px cells, 1210 × 800 px grid, inline PNG

We adapted a local copy of the [macOS tests](../../scripts/e2e) to launch Windows WezTerm and capture its client area with PrintWindow. The tests used isolated profiles and local HTTP pages. We injected keys and mouse reports through a PTY and resized the child PTY. We expected inline transfer because the Windows terminal cannot use the WSL file paths in this setup. Physical mouse mapping, IME composition, the system clipboard, OSC 52 and file transfer were outside the test scope.

## Display and input

- [6 display checks](wezterm-report.json) passed. All three samples taken during scrolling showed page content. After Enter in the address bar, the first capture showing the destination arrived at 170 ms.
- [34 functional checks](wezterm-checks.json) passed, including selection, dragging, hints, navigation, address editing, Japanese text input, tabs and dialogs.
- We clicked six targets located in window captures under each of five conditions. The maximum error along either axis was 0.5 CSS px at rest, during motion, after scrolling and after going back, and 0.2 CSS px with a smaller PTY.

![Test page in the second casty tab, with the address bar above and tab bar below](tabs.png)

## Scrolling under load

The [scroll test](wezterm-bench.json) sent wheel reports every 50 ms for four seconds over a synthetic, photo-like canvas. The median encoded frame was 1,970 KiB. FPS counts frames written by casty. Wheel times measure the delay to the next frame write. Click times measure the delay from input injection to casty processing the mouse report during scrolling.

| Run | FPS | Wheel after idle (ms) | Wheel after pointer movement (ms) | Median click (ms) | p95 click (ms) | Lost clicks |
|---|---:|---:|---:|---:|---:|---:|
| 1 | 11.9 | 141 | 141 | 144 | 196 | 0 |
| 2 | 12.9 | 124 | 124 | 153 | 197 | 0 |

WezTerm answered the DA1 queries following all 114 frames across both runs, including the warm-up periods. These replies confirm terminal processing. Visible updates can take longer.

## Action timings

[Median milliseconds to the first frame write](wezterm-actions.json) after injected input, with three repetitions per action and six for typing. When a page event was available, the test waited for a frame at least 8 ms after the event. Continuous animation can produce an unrelated frame.

| Action | Light | Photo-like | Photo-like with animation |
|---|---:|---:|---:|
| Hover | 32 | 72 | 67 |
| Click | 16 | 56 | 43 |
| Click after idle | 15 | 62 | 77 |
| Typing | 15 | 52 | 50 |
| PageDown | 38 | 82 | 69 |
| PageUp | 37 | 75 | 54 |
| Hints (Alt+F) | 14 | 55 | 11 |
| Link click | 28 | 58 | 133 |
| Back (Alt+Left) | 29 | 93 | 93 |
| Address bar Enter | 31 | 54 | 41 |

## Terminal responses

The counts include warm-up frames. Wait times come from casty's frame acknowledgement trace.

| Test | Frames sent | DA1 replies | Median wait (ms) | Max wait (ms) |
|---|---:|---:|---:|---:|
| Functional checks | 84 | 84 | 20.5 | 41 |
| Scrolling 1 | 55 | 55 | 53 | 107 |
| Scrolling 2 | 59 | 59 | 48 | 107 |
| Light | 97 | 97 | 15 | 35 |
| Photo-like | 88 | 88 | 38.0 | 80 |
| Animation | 1370 | 1370 | 40.0 | 98 |
| Display checks | 13 | 13 | 20 | 29 |

# Rio on Windows with WSL 2

[日本語](README.ja.md) · [Choosing a terminal for WSL 2](../../README.md#windows-with-wsl-2)

**Rio 0.5.32 passed all 40 display and input checks with its bundled ConPTY.** We extracted [the official Windows x64 package](https://github.com/raphamorim/rio/releases/tag/v0.5.32) (`rio-installer-x86_64.msi`) into a separate folder and launched casty through `wsl.exe`. No ConPTY update was needed.

## Test setup

- 2026-12-13, WSL 2 (WLinux), casty 1.5.0 (`2e839a3`), Chrome Headless Shell 159.0.8154.59
- 111 columns by 32 rows, 8 × 16 px cells, 888 × 512 px grid, inline PNG

We adapted a local copy of the [macOS tests](../../scripts/e2e) to start Windows Rio and capture its window with PrintWindow. We used isolated profiles and local HTTP pages, injected keys and mouse reports through a PTY and resized the child PTY. Physical mouse mapping, IME composition and file transfer were outside the test scope. We tested Windows wheel input and clipboard access separately.

## Display and input

- All [6 display checks](rio-report.json) passed. All four captures during scrolling showed page content. The first capture showing the destination arrived 172 ms after Enter in the address bar.
- All [34 functional checks](rio-checks.json) passed, including drag selection, hints, navigation, Japanese text input, tabs and dialogs.
- We clicked six targets in each of five conditions — at rest, during motion, after scrolling, after shrinking the PTY and after going back. The maximum difference between the expected cell-center coordinates and those reported by the page was 0 CSS px.

[Tab screenshot](tabs.png) · [Continuous rendering samples](rio-long.json) · [Final capture](animation.png)

To check for disappearing images during repeated updates, we moved an orange rectangle across a green background. Both colors appeared in all five captures taken around frames 4, 101, 222, 332 and 442.

## Windows wheel input and paste

For a [separate follow-up](rio-windows-input.json) to the 40 checks, we used Rio 0.5.32 installed via winget on Windows x64 and casty (`1d1d712`) in WSL 2. We sent input to Rio from Windows and compared the sequences received in WSL with changes on the test page.

- **Mouse wheel** — Windows was set to scroll three lines and casty used the default `scrollStep: auto`. We simulated one notch (±120) at a time with eight `WM_MOUSEWHEEL` messages and two `SendInput` events. Each of the five steps in each direction produced one SGR mouse report and moved the page by 100 CSS px. We kept the default for this setup. We did not test physical wheel or touchpad hardware.
- **Ctrl+V** — We put a test string containing Japanese characters on the Windows clipboard and sent Ctrl+V to Rio. We observed casty's OSC 52 read request and Rio's reply. The text in the page's input field matched the test string exactly. We restored the original clipboard text afterward.

## Scrolling under load

The test sent wheel reports every 50 ms for four seconds over a synthetic photo-like canvas. FPS counts frames written by casty. Click latency measures the time from input injection to casty processing the mouse report. No clicks were lost in any run.

| Grid (px) | Run | FPS | Median click (ms) | p95 click (ms) |
|---|---:|---:|---:|---:|
| 888 × 512 | 1 | 18.4 | 38 | 45 |
| 888 × 512 | 2 | 18.4 | 38 | 45 |
| 1208 × 800 | 1 | 13.7 | 116 | 158 |
| 1208 × 800 | 2 | 12.9 | 101 | 151 |

[Standard grid](rio-bench.json) · [Larger grid](rio-bench-large.json). The larger grid approximates the 1210 × 800 px [WezTerm test](../wezterm-wsl/README.md). Cell size, zoom, transfer volume and casty revision differed, so these measurements cannot establish a performance ranking.

## Action timings

[Median milliseconds from input to frame write](rio-actions.json) over three repetitions per action and six for typing. Visible updates also depend on terminal processing. Continuous animation can produce frames unrelated to input.

| Action | Light | Photo-like | Photo-like with animation |
|---|---:|---:|---:|
| hover | 26 * | 45 | 33 |
| click | 11 | 29 | 14 |
| click (cold) | 10 | 31 | 56 |
| type | 509 * | 29 | 27 |
| PageDown | 45 | 49 | 43 |
| PageUp | 33 | 52 | 42 |
| hints (Alt+F) | 9 | 29 | 18 |
| link click | 23 | 30 | 43 |
| back (Alt+Left) | 24 | 53 | 53 |
| address bar Enter | 22 | 29 | 29 |

\* On the light page, the test missed one of three hover samples. It excludes frames written within 8 ms of a page event, so the 509 ms typing result likely captured a later frame.

In a [follow-up without the exclusion](rio-typing.json), the first frame write took 9–10 ms for all six keystrokes and 26–30 ms for all three hovers. We started capturing 50 ms after detecting each write and verified each [typed character](typing.png) and hover color change.

## Terminal responses

DA1 replies confirm that the terminal processed the control sequences. They do not measure when the image became visible.

| Test | Frames sent | Replies | Median wait (ms) | Max (ms) |
|---|---:|---:|---:|---:|
| Functional checks | 88 | 88 | 3.0 | 6 |
| Scrolling 1 | 81 | 81 | 24 | 29 |
| Scrolling 2 | 81 | 81 | 24 | 28 |
| Light | 103 | 103 | 3 | 5 |
| Photo-like | 101 | 101 | 14 | 17 |
| Animation | 2958 | 2958 | 14.0 | 20 |
| Display checks | 13 | 13 | 3 | 5 |
| Continuous rendering | 453 | 453 | 3 | 9 |

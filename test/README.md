# Testing casty

Use Node.js 22 or later. Run `npm install` from the repository root, then run the test suite.

```sh
npm test
```

For release testing, run the suite on Node.js 22, 24 and 26 with the browser and Kitty checks enabled as described below.

The hover integration tests automatically use an installed casty-managed headless
shell. To select another shell, set `CASTY_TEST_HEADLESS_SHELL`:

```sh
CASTY_TEST_HEADLESS_SHELL=/path/to/chrome-headless-shell node --test test/hover.test.js
```

Set an explicit shell path to include navigation, hints, tabs, multi-window
and media integration tests.

```sh
CASTY_TEST_HEADLESS_SHELL=/path/to/chrome-headless-shell npm test
```

On macOS and Linux, browser tests skip when their required shell is unavailable.
The tests do not download a browser. To include the native Kitty parser test,
set `CASTY_TEST_KITTY` to the kitty executable. For example, on macOS run

```sh
CASTY_TEST_KITTY=/Applications/kitty.app/Contents/MacOS/kitty \
CASTY_TEST_HEADLESS_SHELL=/path/to/chrome-headless-shell npm test
```

The parser test checks six chunked transfers, one visible image after each
transfer, reuse of two image IDs and release of both images on screen clear.
It runs without opening a terminal window.

The hover tests feed synthetic SGR pixel and cell reports into the production
input handler, run the production CDP command queue and capture loop against a
real Chromium process, and inspect the pixels in the emitted Kitty frames.
Both inline and file transfers are exercised. Cases cover enlarged startup,
shrinking and restoring cell sizes, stationary and continuous hover, delayed
hover painting, split mouse reports, clicks, drag selection, and wheel scrolling
in both directions without changing the scroll distance. Screencast
notifications are also suppressed to check that input-driven refreshes work.
The native Ghostty motion code `34` is exercised without a preceding press,
alongside standard code `35`; input tests preserve real button holds and releases.
Stationary hover is checked on rows 2 and 5 of a seven-row list through repeated
captures after enlargement, shrinkage, and reset. Compositor metadata is checked
as well as image pixels: taking a screenshot must not switch the viewport size.
Viewport queue tests also check that input waits for both metrics and visible
size updates, and that navigation restores the complete viewport.

With an explicit shell, the tab regression also runs the CLI in an isolated
profile. It decodes every inline page frame while opening, switching and
closing two solid-color pages, and checks for a cleared display or an
intermediate blank frame. The test also exercises background links, tabs
opened by Chrome, per-tab confirmations, favicons, and bottom-row clicks.

The multi-window regression starts two CLIs simultaneously with the same
profile. It checks site storage, popup ownership, simultaneous middle-clicks
on identical links, conflicting bookmark edits, and Chrome's lifetime when
a terminal quits or disconnects unexpectedly.

These tests check the input-to-image bridge. Native terminal mouse reporting and
Kitty rendering still require a check in the target terminal on its actual OS.

To diagnose a native hover failure, launch the local build with:

```sh
CASTY_TRACE_MOUSE=1 ./bin/casty https://github.com/sanohiro/casty
```

The startup message shows a temporary `casty-mouse-*.jsonl` file. It records
terminal mouse reports, mapped pointer coordinates, CDP completion, capture
timings, and frame transmission. Keyboard input and page contents are not
recorded. Reproduce the problem, including font-size changes, then quit with
Ctrl+Q before inspecting the log. Tracing is disabled by default.

To save diagnostics in a shared checkout, create a log directory and select it
with `CASTY_TRACE_DIR`:

```sh
mkdir -p .local-logs
CASTY_TRACE_MOUSE=1 CASTY_TRACE_DIR="$PWD/.local-logs" ./bin/casty https://github.com/sanohiro/casty 2>.local-logs/bcon.log
```

The stderr log and `casty-mouse-*.jsonl` trace are both saved in `.local-logs/`,
which is ignored by Git. Standard output remains attached to the terminal.

## End-to-end check in a real terminal (macOS)

```sh
npm run e2e -- [--terminal NAME] [outDir]
npm run bench:transport -- [--terminal NAME] [--runs N] [outDir]
npm run bench:actions -- [--terminal NAME] [--reps N] [outDir]
npm run e2e:checks -- [--terminal NAME] [--only name,...] [outDir]
```

Choose `ghostty` (default), `kitty`, `wezterm`, `iterm` or `rio`. Install the
managed headless shell first by running `./bin/casty` once. The local harness
links to `~/.casty/browsers`. For example, run `npm run e2e:checks -- --terminal kitty`.

`e2e` opens a terminal window running casty on a local test page and checks,
from captures of that window only: the startup frame and file transfer, a
click, scrolling without blank frames, resize, address-bar navigation, and
quit. `bench:transport` runs casty with `CASTY_TRANSPORT=inline` and `file`
alternately on a photo-like page and reports idle wheel-to-frame time, frame
rate, and input lag while scrolling. `bench:actions` times hover, clicks,
typing, PageUp/PageDown, hints, link navigation and back on a light, a
photo-like and a busy (animated) page, split into input delivery (the page
reports its event handler time) and the first frame after it.
`e2e:checks` checks correctness: clicks land where targets are drawn (located
in a capture of the window; error in CSS px) when idle, while frames come from
the motion stream, after scrolling, resizing, kitty font size changes and
back; drag selection, double click, copy, OSC 52 paste, a slider; hints
(including more than 49 links, input focus and Esc); and the address bar
(search, Japanese, long URLs, bookmarks, edit keys, click to place the cursor,
paste/copy, emoji, resize while editing). In kitty it also reads the screen
text over remote control.

Local runs serve test pages locally and use a throwaway HOME with a separate
profile, configuration and bookmarks. The checks save and restore clipboard
text. OSC 52 reads depend on the terminal and its permissions.

Input is injected through a pty relay (`scripts/e2e/relay.py`), so no
Accessibility permission is needed and no keystrokes reach other apps. The
terminal running the script needs the Screen Recording permission. The window
takes focus while the check runs. Screenshots and reports go to `outDir`.

### Inside tmux

`--wrap tmux` (checks and actions) runs casty in a private tmux server with
`allow-passthrough on`; `--tmux-conf 'set -g x y; ...'` adds options, e.g.
`set -s set-clipboard on; set -s get-clipboard request` for OSC 52 reads on
tmux 3.7 or later. See [tmux setup](../README.md#tmux) for earlier versions.
Verified: Ghostty and kitty, status line off or at the bottom. A status line
on top draws correctly, but the checks' screen analysis does not handle it.

### Over SSH

`--wrap ssh` runs casty on another machine (`--wrap ssh-tmux`: inside tmux
there), configured by `CASTY_E2E_SSH`, `CASTY_E2E_SSH_KEY`,
`CASTY_E2E_SSH_KNOWN_HOSTS`, `CASTY_E2E_SSH_SHARE=/local=/remote` (a folder
both sides see, for logs and traces), optional `CASTY_E2E_SSH_WORK` (a folder
inside it) and `CASTY_E2E_SSH_HOSTIP` (this machine as the remote sees it; the
test pages are served there). The remote HOME is a copy in its /tmp. Alt goes
as an ESC prefix (a terminal set to send Option as Alt).

## bcon in a Parallels VM (manual driver)

The guest mounts `~/Projects` as `~/prj`, so it runs this working tree.
Keys come from the host via `prlctl send-key-event` (see bcon's
`tests/automation/prl_checks.py`); screens via `prlctl capture`.

To check history navigation through the VM window, use a bcon build with
side-button and horizontal scroll support. Open three linked pages so a
double navigation is visible. For example, start with the command below,
follow “Browse the first website”, then “hypermedia”.

```sh
CASTY_TRANSPORT=inline ./bin/casty http://info.cern.ch/
```

From the third page, the mouse's Back button should show “World Wide Web”,
and Forward should return to “What is HyperText”. Repeat with a horizontal
scroll over the page and over the address bar. Check both the URL and the
heading after each gesture. Right-click the address bar and select Back to
check the menu. macOS-generated scroll events exercise the Parallels input
path. Use a physical trackpad to check how finger lift and momentum feel.

For the mouse, `scripts/e2e/bcon-mouse.py` runs in the guest and creates a
uinput absolute pointer, which bcon reads through libinput like a real mouse.
Start it once on the bcon VT (root only to create the device, then it drops to
the invoking user):

```sh
sudo -b python3 -I -B ~/prj/casty/scripts/e2e/bcon-mouse.py ~/prj/bcon/work/prl/mouse
```

The host appends commands (`move X Y`, `down`, `up`, `wheel N`, `sleep MS`,
`quit`) to `mouse/cmd` and waits for the count in `mouse/ack`. Page state can
be read with a second CDP client started in the guest next to casty, and
timings from `CASTY_TRACE_MOUSE=1`.

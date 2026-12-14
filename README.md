# casty

Run a real Chrome browser inside your terminal.

**[Japanese](README.ja.md)**

casty is not a text-mode browser like w3m or lynx. It launches headless Chrome, grabs the rendered frames over CDP, and draws them in your terminal via Kitty graphics protocol. Think of it as a remote desktop for Chrome that fits in a terminal window.

![casty running on Ghostty](docs/screenshot-ghostty.png)

<video src="https://github.com/user-attachments/assets/552f1972-bb53-481e-9516-c36b7e5085d8" autoplay loop muted playsinline></video>

[Watch the demo as an animated GIF](https://raw.githubusercontent.com/sanohiro/casty/main/docs/casty-demo.gif)

## How It Works

```
Terminal (you)          casty               Chrome (headless)
┌──────────────┐      ┌──────────────┐      ┌──────────────┐
│  Kitty       │ ←──  │  Screencast  │ ←──  │  Full web    │
│  graphics    │      │  + hi-res    │      │  rendering   │
│  display     │      │  capture     │      │  JS, CSS,    │
│              │ ──→  │  Input       │ ──→  │  Canvas,     │
│  Mouse/KB    │      │  bridge      │      │  WebGL       │
└──────────────┘      └──────────────┘      └──────────────┘
```

Chrome renders each page. casty streams the frames to your terminal and sends keyboard and mouse input back to Chrome over CDP.

Since it's real Chrome, JavaScript, CSS, Canvas, and WebGL all work. Google login works too (stealth patches bypass bot detection). Mouse clicks, scrolling, dragging, typing — everything you'd expect.

## Why use this?

If you're working over SSH on a headless server and need to check a web page, your options are usually `curl`, `lynx`, or forwarding X11. casty gives you an actual browser without leaving the terminal. No X11, no VNC, no Wayland — just a Kitty-compatible terminal.

### Google Meet with camera & mic (experimental)

![Google Meet on casty](docs/screenshot-meet.png)

Camera and microphone can be streamed to WebRTC sites (Google Meet, Zoom, …) through ffmpeg. Install `ffmpeg` and enable `media` in [Configuration](#configuration). Background effects are not available.

When a site asks for a device, the address bar prompts: **F2** allows, **Esc** denies. An allowed device stays allowed for that site until the last window closes. While capturing, **[Mic]**, **[Cam]** or **[Mic+Cam]** appears before the URL.

<p><img src="docs/screenshot-media-permission.png" alt="Address bar asking whether to allow a site to use the microphone" width="780"></p>

<p><img src="docs/screenshot-camera-and-microphone-active.png" alt="Camera and microphone indicator" width="780"></p>

## Installation

```bash
npm install -g @sanohiro/casty
casty
```

Or from source:

```bash
git clone https://github.com/sanohiro/casty.git
cd casty && npm install
./bin/casty
```

Chrome Headless Shell is auto-installed to `~/.casty/browsers/` on first run.

To use an existing standalone headless shell instead (not a desktop Chrome), pass `--headless-shell PATH` or set `"headlessShellPath"` in `~/.casty/config.json`. casty then skips its own download and updates. On Debian: `apt install chromium-headless-shell fonts-noto-cjk fonts-noto-color-emoji`, then use `/usr/bin/chromium-headless-shell`.

### Requirements

- macOS, Linux, or Windows via WSL 2 (native Windows is not supported)
- A terminal with **Kitty graphics protocol** support (tested on Ghostty, kitty, Rio 0.5, iTerm2 3.7, WezTerm 20240203, bcon)
- Node.js >= 18
- `unzip` (for Chrome auto-install)

### Windows with WSL 2

**We recommend Rio for running casty in WSL 2.** The [official Rio 0.5.32 Windows x64 installer](https://github.com/raphamorim/rio/releases/tag/v0.5.32) (`rio-installer-x86_64.msi`) includes a version of ConPTY that supports page graphics out of the box. See the [Rio test report](docs/rio-wsl/README.md).

If you use WezTerm 20240203 on Windows, [update ConPTY](#updating-conpty). The bundled version drops Kitty graphics commands sent through `wsl.exe`, leaving only the address bar visible.

### tmux

casty runs inside tmux **3.3 or later** (`allow-passthrough` is needed for
Kitty graphics). Add to `~/.tmux.conf`:

```tmux
set -g allow-passthrough on      # required: images (tmux >= 3.3)
set -g set-clipboard on          # Ctrl+V paste reads the clipboard
set -g get-clipboard request     # paste from the system clipboard (tmux >= 3.5)
```

- Without `allow-passthrough on` no page is shown.
- Copy (Alt+C) works with passthrough alone.
- If swapping two equally sized tmux panes leaves the image in its old position, resize the pane to refresh it.
- Paste (Ctrl+V) needs `set-clipboard on`. On tmux 3.3–3.4, which lack
  `get-clipboard`, it pastes the tmux buffer instead of the system clipboard.
- Over SSH, tmux on the server needs your terminal's terminfo. For Ghostty
  (`TERM=xterm-ghostty`), copy it once:
  `infocmp -x xterm-ghostty | ssh SERVER -- tic -x -`.

## Usage

```bash
casty https://google.com
casty https://youtube.com
casty   # opens home page
```

### Keybindings

| Key | Action |
|-----|--------|
| Alt+L | Address bar |
| Alt+F | Hint mode (Vimium-style) |
| Alt+Left / Right | Back / Forward |
| Ctrl+T / Ctrl+W | Open a new tab / Close the current tab |
| Alt+Up / Alt+Down | Previous tab / Next tab (also Ctrl+PageUp / Ctrl+PageDown) |
| Alt+C | Copy selected text |
| Ctrl+V | Paste |
| Ctrl+Q | Close the window |
| Ctrl+C | Close the window, or cancel the address bar, hints, menu or dialog |

Bindings are configurable in `~/.casty/keys.json`; set `"ctrl+c": "none"` to pass Ctrl+C to the page.

On macOS, Option works as Alt; use `--no-mac-option` to type characters such as **ç** with Option instead.

### From a Mac over SSH

A Mac sends Option as characters (Option+L is `¬`), which casty on a remote host cannot tell apart from typing. Run it with `--mac-option` there, or set your terminal to send Option as Alt.

### Hint Mode

**Alt+F** shows labels on clickable elements. Type the label to click. Labels use home-row keys (`a s d f j k l`).

### Address Bar

**Alt+L** edits the URL; anything that is not a URL is searched. `/b` lists bookmarks, `/b query` opens the first match. Copy and paste work as usual (Alt+C / Ctrl+V; in WezTerm paste with Cmd+V). Right-click the bar for Back, Forward, Reload and Home.

<p><img src="docs/screenshot-address-menu.png" alt="Address bar menu with Back, Forward, Reload, and Home" width="780"></p>

### Mouse and trackpad navigation

Mouse side buttons go back and forward. A horizontal swipe or tilt-wheel over the address bar, or past the edge of the page, does too.

### Tabs

![Field Notes selected between Reading List and Reference](docs/screenshot-tabs.png)

- **Ctrl+T** new tab, **Ctrl+W** close, **Alt+Up / Alt+Down** (or Ctrl+PageUp / PageDown) previous / next.
- The tab row appears at the bottom once a second tab opens: click a title to switch, **+** for a new tab, **×** or a middle click to close, **‹ / ›** to reach hidden tabs. **!** marks a tab waiting on a dialog.
- **Ctrl-click** or **middle-click** a link opens it in a background tab; add **Shift** to switch to it. On bcon, Ctrl-click copies URLs, so use the middle button.
- Each terminal running `casty` is a separate window with its own tabs. Windows share one Chrome and its site data.

### Page dialogs

`alert`, `confirm`, `prompt` and unsaved-change warnings appear in the address bar.

<p><img src="docs/screenshot-alert.png" alt="An alert that Enter or Esc dismisses" width="780"></p>

<p><img src="docs/screenshot-confirm.png" alt="A confirmation asking whether to discard a draft, with Enter and Esc key hints" width="780"></p>

| Dialog | Enter | Esc |
|--------|-------|-----|
| Alert (`alert`) | Dismiss | Dismiss |
| Confirmation (`confirm`) | OK | Cancel |
| Text input (`prompt`) | Submit the edited text | Cancel |
| Unsaved changes (`beforeunload`) | Leave the page | Stay on the page |

<p><img src="docs/screenshot-prompt.png" alt="Display name prompt with the default value Guest selected" width="780"></p>

<p><img src="docs/screenshot-beforeunload.png" alt="Confirmation before leaving a page with unsaved changes" width="780"></p>

Long messages scroll with **← / →**.

### Downloads

Files are saved to `~/Downloads`. An existing file is never replaced: the new one gets a number (`report (1).pdf`).

### Bookmarks

`casty://bookmarks` (or `/b`) manages bookmarks, stored in `~/.casty/bookmarks.json`:

![Bookmarks page with a search field, saved links, and Edit and Delete buttons](docs/screenshot-bookmarks.png)

```json
{
  "GitHub": "https://github.com",
  "YouTube": "https://youtube.com"
}
```

### Configuration

`casty://settings` edits `~/.casty/config.json` (editing the file directly works too, and open settings pages follow). Most changes apply at once; language, camera/microphone and the Chrome path need all windows closed first. If pages stay blank over SSH, set image transfer to **Inline**.

![Settings page with home page, search URL, browser language, and camera and microphone controls](docs/screenshot-settings.png)

Site data persists in `~/.casty/profile`. **Clear cache…** removes only the HTTP cache.

```json
{
  "homeUrl": "https://github.com/sanohiro/casty",
  "searchUrl": "https://www.google.com/search?q=",
  "transport": "auto",
  "format": "auto"
}
```

| Key | Description | Default |
|-----|-------------|---------|
| `homeUrl` | Start page | `https://github.com/sanohiro/casty` |
| `headlessShellPath` | Explicit path to an external standalone headless shell | Empty (managed download) |
| `searchUrl` | Search engine URL | `https://www.google.com/search?q=` |
| `language` | Browser language, such as `ja-JP` | System locale |
| `transport` | Image transfer: `auto`, `file`, `inline` | `auto` (bcon→file; others→file if a startup probe succeeds, e.g. local kitty or Ghostty, else inline) |
| `format` | Capture format: `auto`, `png`, `jpeg` (JPEG requires bcon file transfer; otherwise PNG) | `auto` (bcon file→jpeg adaptive, others→png) |
| `mouseMode` | Report pointer movement on hover and drag (`1003`) or only while dragging (`1002`). Both modes support clicks and scrolling. | `1003` |
| `scrollStep` | Distance per scroll report: `line` (one terminal row, suits trackpads), `notch` (100 px, suits mouse wheels), `auto` | `auto` (`line` on macOS or with `--mac-option`, else `notch`) |
| `media` | Enable camera/mic for WebRTC (experimental, requires `ffmpeg`) | `false` |

## Comparison

| | casty | Browsh | w3m/lynx |
|---|---|---|---|
| Engine | Chrome | Firefox | Custom parser |
| Rendering | Pixel-perfect | Text approximation | Text only |
| JavaScript | Yes | Yes | No |
| Display | Kitty graphics | Character cells | Character cells |
| Dependencies | Node.js + Chrome | Go + Firefox | Standalone |

<details>
<summary>Technical Details</summary>

- Launches chrome-headless-shell and talks to it via raw CDP WebSocket
- `Runtime.enable` is never sent (it breaks Google login — discovered the hard way)
- Stealth patches are injected via `Page.addScriptToEvaluateOnNewDocument` before any page loads
- Frame capture is hybrid: low-res Screencast triggers change detection, then `Page.captureScreenshot` grabs hi-res frames with proper DPR
- bcon file transfer uses adaptive JPEG→PNG: fast JPEG during scrolling/video, crisp PNG after things settle
- Cell size is detected via CSI 16t (CSI 14t as a fallback) for auto-zoom

See [CLAUDE.md](CLAUDE.md) for the source layout and implementation notes.

</details>

## Troubleshooting

### Updating ConPTY

On Windows x64, we verified that WezTerm 20240203 displays pages through `wsl.exe` with [Microsoft.Windows.Console.ConPTY 1.25.261109001](https://www.nuget.org/packages/Microsoft.Windows.Console.ConPTY/1.25.261109001). To try it without changing your installation, copy the WezTerm folder and extract these two files from the NuGet package (a ZIP archive) into the copy, next to `wezterm-gui.exe`, replacing both bundled files.

- `runtimes/win-x64/native/conpty.dll`
- `build/native/runtimes/x64/OpenConsole.exe`

Run `.\wezterm-gui.exe start --always-new-process` from the copy to avoid reusing an existing WezTerm process. Open WSL and run casty as usual.

[Windows WezTerm and WSL 2 test report](docs/wezterm-wsl/README.md)

### Only the address bar appears in bcon

bcon 1.7.1 supports local file transfer with its default settings, including in the systemd login console. If your bcon version or configuration blocks file transfer, try inline images for one session. [bcon 1.7.1 release notes](https://github.com/sanohiro/bcon/releases/tag/v1.7.1)

```sh
CASTY_TRANSPORT=inline casty http://info.cern.ch/
```

### Videos fail to load on ARM64 Linux

Codec support depends on the headless-shell build. Some ARM64 Linux builds do
not support H.264 video or AAC audio, even when AV1/VP9 video and Opus audio work.
A video that fails to load or reports a duration of zero can be affected by this
limitation. Changing the terminal's image transfer format does not add codecs.

To inspect playback from a source checkout, keep casty open on the affected page
and run this in another terminal as the same user:

```bash
node scripts/diagnose-playback.mjs
```

The script records the browser version, codec support, media errors, playback
state, and Linux audio output information in `.local-logs/playback-*.json`.
It observes the existing session without navigating the page.

### No audio on YouTube (Ubuntu Server)

Chrome plays audio directly through the system audio server. If there's no sound:

```bash
sudo apt install pulseaudio
sudo usermod -aG audio $USER
# Log out and back in, then:
pulseaudio --start
```

### Chrome crashes

If casty fails to start or Chrome crashes, try removing the browser cache:

```bash
rm -rf ~/.casty/browsers
casty  # re-downloads Chrome automatically
```

To reset all settings and profile data:

```bash
rm -rf ~/.casty
```

## Acknowledgments

Thanks to **@vroby65** for the original address-bar confirmation dialog and for the Chrome tab tracking and keyboard navigation adapted into casty's bottom tab row. [Confirmation dialogs](https://github.com/sanohiro/casty/pull/13) · [Browser tabs](https://github.com/sanohiro/casty/pull/14)

Input and navigation fixes were adapted from [jjtseng93's fork](https://github.com/jjtseng93/casty),
shared in [issue #5](https://github.com/sanohiro/casty/issues/5).

## License

MIT

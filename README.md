# casty

Run a real Chrome browser inside your terminal.

**[Japanese](README.ja.md)** · [Installation](#installation) · [Keybindings](#keybindings) · [Configuration](#configuration) · [Troubleshooting](#troubleshooting)

casty is not a text-mode browser like w3m or lynx. It launches headless Chrome, grabs the rendered frames over CDP, and draws them in your terminal via Kitty graphics protocol. Think of it as a remote desktop for Chrome that fits in a terminal window.

🚀 **casty 2.0** lets you play DOOM in your terminal! [See what’s new →](#whats-new-in-casty-20)

![casty running on Ghostty](docs/screenshot-ghostty.png)

<video src="https://github.com/user-attachments/assets/552f1972-bb53-481e-9516-c36b7e5085d8" autoplay loop muted playsinline></video>

[Watch the demo as an animated GIF](https://raw.githubusercontent.com/sanohiro/casty/main/docs/casty-demo.gif)

## What's new in casty 2.0

In [our tests with kitty](test/README.md#doom), we could turn and fire at the same time in [browser-based DOOM](https://js-dos.com/games/doom.exe.html).

- **[Keyboard input](#keybindings)** — With Kitty Keyboard Protocol (KKP) key events, pages can track held keys, simultaneous presses and releases.
- **[Partial updates](#image-transfer)** — Small edits can send just the changed parts of a PNG. Scrolling the page uses full frames.
- **[Adaptive resolution](#image-transfer) (on by default)** — If image transfer falls behind, casty can temporarily lower resolution to keep motion smooth.
- **[Address bar](#address-bar)** — Complete recent URLs, type `/` to find commands and use `/zoom` to change the zoom level per tab.

Features introduced in casty 2.0 are marked ![NEW][new] below.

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

Chrome handles JavaScript, CSS, Canvas and WebGL. You can click, scroll, drag and type. Sign-in behavior varies by site and environment.

## Why use this?

For example, use casty over SSH to interact with a web app running on a headless server. A terminal with Kitty graphics support can display the page without X11 forwarding or VNC.

### Google Meet with camera & mic (experimental)

![Google Meet on casty](docs/screenshot-meet.png)

To use a camera or microphone on WebRTC sites such as Google Meet, install `ffmpeg` on the machine running casty, enable `media` in [Configuration](#configuration), then close all casty windows and reopen casty. Over SSH, the devices are on the remote host. Background effects are unavailable.

When a top-level page on HTTPS or a loopback address such as localhost requests a device, press **F2** to allow it or **Esc** to deny it. Windows share grants per origin and device until the last window closes. During capture, **[Mic]**, **[Cam]** or **[Mic+Cam]** appears before the URL.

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

After upgrading, close all casty windows and reopen casty so the shared browser host also runs the new version.

Chrome Headless Shell is auto-installed to `~/.casty/browsers/` on first run.

To use an existing standalone headless shell instead (not a desktop Chrome), pass `--headless-shell PATH` or set `"headlessShellPath"` in `~/.casty/config.json`. casty then skips its own download and updates. On Debian: `apt install chromium-headless-shell fonts-noto-cjk fonts-noto-color-emoji`, then use `/usr/bin/chromium-headless-shell`.

### Requirements

- macOS, Linux, or Windows via WSL 2 (native Windows is not supported)
- A terminal with **Kitty graphics protocol** support (tested on Ghostty, kitty, Rio 0.5, iTerm2 3.7, WezTerm 20240203, bcon)
- Node.js 22 or later. We recommend Node.js 24 or 26 LTS.
- Bash. Automatic browser installation uses `curl` and `unzip` on macOS and x64 Linux, or `npx` on ARM64 Linux.

### Windows with WSL 2

Install Node.js and casty inside WSL 2. Rio and WezTerm on Windows can only use `inline` image transfer because they cannot access WSL shared memory or open files using Linux paths.

For potentially faster transfers via shared memory or files, install a Linux terminal that supports Kitty graphics, such as Ghostty, kitty, or Rio, in the same WSL distribution as casty. Launch it with [WSLg](https://learn.microsoft.com/en-us/windows/wsl/tutorials/gui-apps) and run casty there.

[Rio test report](docs/rio-wsl/README.md) · [Blank pages in WezTerm](#blank-pages-in-wezterm-on-windows)

### Terminal multiplexers

| Multiplexer | Page displayed | Notes (tested in kitty) |
|---|:---:|---|
| [tmux](#tmux) 3.5a, 3.7c | Yes | Enable passthrough. ![NEW][new] When starting SSH inside tmux, keep the pane active at startup and during resize. |
| [Zellij](https://zellij.dev/documentation/options.html#support_kitty_graphics_protocol) 0.46.1 | Yes | When Zellij runs on the SSH server, casty uses local transfers. We observed file transfer. Linux prefers memory-backed temporary storage (tmpfs). **On macOS, file transfer may increase SSD writes.** |
| [Herdr](https://herdr.dev/tui/docs/configuration/#kitty-graphics) 0.9.5 | Yes | When Herdr runs on the SSH server, casty uses local transfers. |
| [zmx](https://zmx.sh/) 1.0.2 | Yes | No extra setup needed. |
| GNU Screen 4.9.1 | No | casty does not support GNU Screen’s passthrough mechanism. |

#### tmux

For tmux 3.3 or later, add these settings to `~/.tmux.conf`.

```tmux
set -g allow-passthrough on  # Display images

# casty 2.0
set -s extended-keys on      # Distinguish Shift+Enter and Ctrl+Enter
set -s focus-events on       # Cancel drags when switching panes
```

> ![NEW][new] **Upgrading to casty 2.0?** Enable `extended-keys` to distinguish Shift+Enter from Ctrl+Enter and `focus-events` to cancel drags when switching panes.

**Clipboard (optional)**

Copying with **Alt+C** requires a terminal that accepts OSC 52 writes. For **Ctrl+V**, check `tmux -V` and add the block for your version.

**3.7 or later** — Paste from the system clipboard. Allow OSC 52 reads in your terminal.

```tmux
set -s set-clipboard on
set -s get-clipboard request
```

**3.3–3.6** — Paste from the latest tmux buffer. Use your terminal’s paste shortcut for the system clipboard.

```tmux
set -s set-clipboard on
```

**How to start tmux in your terminal**

On **bcon, WezTerm and Ghostty**, you need to start tmux with `-T extkeys` to distinguish **Shift+Enter** from **Ctrl+Enter**.

| Terminal | Terminal settings before launch | New session | Reattach |
|---|---|---|---|
| bcon and WezTerm | No extra setup | `tmux -T extkeys` | `tmux -T extkeys attach` |
| Ghostty | `keybind = ctrl+enter=unbind` | `tmux -T extkeys` | `tmux -T extkeys attach` |
| kitty and Rio | Add the mappings below | `tmux` | `tmux attach` |

If you’re already in tmux, run `tmux source-file ~/.tmux.conf`, detach and use the command under **Reattach**.

<details>
<summary>Ghostty — <code>config.ghostty</code></summary>

If Ctrl+Enter toggles fullscreen, add this line to your [Ghostty configuration file](https://ghostty.org/docs/config). This disables the shortcut for other applications too.

```conf
keybind = ctrl+enter=unbind
```

</details>

<details>
<summary>kitty — <code>~/.config/kitty/kitty.conf</code></summary>

Add these two lines. Use a dedicated configuration for casty to avoid changing key input in other applications.

```conf
map shift+enter send_text all \x1b[13;2u
map ctrl+enter send_text all \x1b[13;5u
```

</details>

<details>
<summary>Rio — <code>~/.config/rio/config.toml</code></summary>

If `[bindings]` already exists, add the two entries to its `keys` array. In Rio 0.5.32, use `control` because `ctrl` also turns plain Enter into Ctrl+Enter.

```toml
[bindings]
keys = [
    { key = "Enter", with = "shift", esc = "\u001b[13;2u" },
    { key = "Enter", with = "control", esc = "\u001b[13;5u" },
]
```

</details>

<details>
<summary>Pane switching and SSH</summary>

- When casty can query tmux, it follows equal-sized pane swaps and pauses capture in hidden panes. Audio continues.
- If you start SSH inside tmux and the image stays in its old position, resize the pane.
- If tmux on the SSH server lacks Ghostty’s terminfo, copy it with `infocmp -x xterm-ghostty | ssh SERVER tic -x -`.
- Restart casty when switching between local and SSH connections.

</details>

## Usage

```bash
casty https://google.com
casty https://youtube.com
casty   # opens home page
```

![NEW][new] If images or keys do not work, run `casty doctor` in the same terminal and pane. It checks the Chrome executable, image transfer, keyboard, color scheme and tmux settings without starting the browser or changing settings. `unconfirmed` means the terminal did not acknowledge the probe.

### Keybindings

| Key | Action |
|-----|--------|
| Alt+L | Address bar |
| Alt+F | Hint mode (Vimium-style) |
| Alt+S | Search the page |
| Alt+Left / Right | Back / Forward |
| Ctrl+T / Ctrl+W | Open a new tab / Close the current tab |
| Alt+Up / Alt+Down | Previous tab / Next tab (also Ctrl+PageUp / Ctrl+PageDown) |
| Alt+C | Copy selected text |
| Ctrl+V | Paste |
| Ctrl+Q | Close the window |
| Ctrl+C | Close the window, or cancel the address bar, search, hints, menu or dialog |

Bindings are configurable in `~/.casty/keys.json`; set `"ctrl+c": "none"` to pass Ctrl+C to the page.

![NEW][new] Supported terminals let pages distinguish **Shift+Enter**, **Ctrl+Enter** and **Enter**. Pages can also track held keys, repeats and releases, including over SSH. For games that need simultaneous keys, run outside tmux. See [tested terminals](test/README.md#held-keys) and the settings for [tmux](#tmux), [WezTerm](#wezterm) and [Ghostty](#ghostty).

On macOS, Option works as Alt; use `--no-mac-option` to type characters such as **ç** with Option instead.

### From a Mac over SSH

A Mac sends Option as characters (Option+L is `¬`), which casty on a remote host cannot tell apart from typing. Run it with `--mac-option` there, or set your terminal to send Option as Alt.

### Hint Mode

**Alt+F** labels up to 300 visible links, fields and other interactive elements. Type a label using `a s d f j k l` to select it, or press **Esc** to cancel.

![NEW][new] Hints include open shadow roots and same-origin frames. Selecting a cross-origin frame focuses it.

### Page Search

**Alt+S** searches the page as you type, in the style of Emacs. **Ctrl+S** and **Ctrl+R** move to the next and previous match, **Enter** stays on the match, and **Esc** or **Ctrl+G** returns to where the search began. A capital letter makes the search case-sensitive. **Ctrl+S** on an empty search repeats the last one. For Emacs's own key, add `"ctrl+s": "search"` to `keys.json`. Text inside frames is not searched.

### Address Bar

**Alt+L** edits the URL. Other text becomes a search. `/b` lists bookmarks and `/b query` opens the first bookmark whose name or URL contains the query. Right-click the bar for Back, Forward, Reload and Home.

![NEW][new] **Commands and URL completion**

Press **Alt+L** and type `/` to list commands. Keep typing to filter, use **↑/↓** to select, then **Enter** to run or **Esc** to cancel. **Tab** or a click fills in a command. Type `/zoom` followed by a space for zoom levels.

**→** or **Tab** accepts a faint address suggestion. **Enter** alone uses only what you typed. Suggestions come from recent HTTP(S) pages in this window and disappear when you close it. Type the start of a path to suggest it. Credentials, queries and fragments are excluded.

Use `/stop` to stop loading or `/reload` to reload the tab. After a page crash, casty waits for you to reload.

Use `/touch` to toggle single-finger taps and drags with the left mouse button in this tab. Modified clicks and the wheel keep their usual behavior.

Type `/zoom 125` for 125% tab zoom (50–200%). Use `/zoom +`, `/zoom -`, or `/zoom reset` to step or reset. `/zoom` shows the current level. Optional key actions are `zoom_in`, `zoom_out`, and `zoom_reset`.

<p><img src="docs/screenshot-address-menu.png" alt="Address bar menu with Back, Forward, Reload, and Home" width="780"></p>

### Mouse and trackpad navigation

Mouse side buttons go back and forward. A horizontal swipe or tilt-wheel over the address bar, or past the edge of the page, does too.

![NEW][new] On supported Chrome versions, click a single-select dropdown to see its options inside the page.

### Tabs

![Field Notes selected between Reading List and Reference](docs/screenshot-tabs.png)

- **Ctrl+T** new tab, **Ctrl+W** close, **Alt+Up / Alt+Down** (or Ctrl+PageUp / PageDown) previous / next.
- The tab row appears at the bottom once a second tab opens: click a title to switch, **+** for a new tab, **×** or a middle click to close, **‹ / ›** to reach hidden tabs. **!** marks a tab waiting on a dialog.
- **Ctrl-click** or **middle-click** a link opens it in a background tab; add **Shift** to switch to it. On bcon, Ctrl-click copies URLs, so use the middle button.
- Each terminal running `casty` is a separate window with its own tabs. Windows share one Chrome and its site data.

### Page dialogs

`alert`, `confirm`, `prompt` and unsaved-change warnings appear in the address bar. You can also click the dialog buttons with the mouse.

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

### Saving a page

Type `/pdf` or `/shot` in the address bar to save the whole page to `~/Downloads` as a PDF or a PNG image, named after the page title. The PDF uses the page's print layout. Parts that a page loads only when scrolled into view may be missing.

![NEW][new] Use `/mhtml` to save a single-file archive of the page and its loaded resources. The archive can contain private page content.

### Uploads

When a page opens a file chooser, the address bar asks for the path. **Tab** completes it and, pressed again, steps through the matches, **Enter** uploads and **Esc** cancels. You can also paste a path, or drop a file on the terminal. Where the page accepts several files, a `*` in the file name selects every match (`~/Pictures/*.png`); casty shows the count and asks for **Enter** again, and refuses more than 200 files. The path is on the machine running casty, which matters over SSH.

![NEW][new] For a drag-and-drop area, enter `/drop`, click the target, then enter one file path and press **Enter**. **Esc** cancels. The page may upload the file immediately.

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

Open `casty://settings` or edit `~/.casty/config.json` directly. Open settings pages follow file changes.

| When changes take effect | Settings |
|---|---|
| Next use in any open window | Home page, search URL, PDF paper size |
| Next launch of a casty window | Language, page and tab appearance, image transfer, capture format, adaptive resolution, background tab behavior, mouse tracking, scroll step |
| After closing all casty windows and reopening casty | Camera and microphone, Chrome Headless Shell path |

![Settings page with home page, search URL, browser language, and camera and microphone controls](docs/screenshot-settings.png)

Site data persists in `~/.casty/profile`. **Clear cache…** removes only the HTTP cache.

```json
{
  "homeUrl": "https://github.com/sanohiro/casty",
  "searchUrl": "https://www.google.com/search?q=",
  "transport": "auto",
  "format": "auto",
  "adaptiveResolution": true
}
```

| Key | Description | Default |
|-----|-------------|---------|
| `homeUrl` | Start page | `https://github.com/sanohiro/casty` |
| `headlessShellPath` | Explicit path to an external standalone headless shell | Empty (managed download) |
| `searchUrl` | URL prefix to which casty appends the encoded search terms | `https://www.google.com/search?q=` |
| `pdfPaper` | Paper size for `/pdf`: `a4`, `letter` | `a4` |
| `language` | Browser language, such as `ja-JP` | System locale |
| `appearance` ![NEW][new] | Choose `light` or `dark` for pages and the tab bar. `auto` follows the terminal. Without a theme report, tabs use light colors and pages use the browser default. | `auto` |
| `transport` | Image transfer: `auto`, `shm`, `file`, `inline` | `auto` |
| `format` | Capture format: `auto`, `png`, `jpeg` (JPEG requires bcon file or shared memory transfer; otherwise PNG) | `auto` (bcon file/shm→jpeg adaptive, others→png) |
| `adaptiveResolution` ![NEW][new] | Temporarily lower resolution at terminal scales of 1.5× or higher when transfer falls behind. Full resolution returns when motion stops. | `true` |
| `minimizeBackgroundTabs` ![NEW][new] | Pause animations by hiding inactive tabs from sites. Some sites may pause media, calls or games. Applies to new windows (experimental). | `false` |
| `mouseMode` | Report pointer movement on hover and drag (`1003`) or only while dragging (`1002`). Both modes support clicks and scrolling. | `1003` |
| `scrollStep` | Distance per scroll report: `line` (one terminal row, suits trackpads), `notch` (100 px, suits mouse wheels), `auto` | `auto` (`line` with Mac Option handling enabled, otherwise `notch`. Enabled by default on macOS) |
| `media` | Enable camera/mic for WebRTC (experimental, requires `ffmpeg`) | `false` |

### Image transfer

At startup, `auto` selects the first available mode in the order shown below.

| Mode | Description |
|---|---|
| `shm` | Uses shared memory. |
| `file` | Uses temporary files. On Linux, casty prefers memory-backed files (tmpfs). |
| `inline` | Sends images directly to the terminal. |

- SSH forces `inline` unless casty runs inside Zellij or Herdr on the server. [SSH test results](test/README.md#ssh-and-multiplexers)
- ![NEW][new] Videos and games keep streaming while the screen changes rapidly, even without input. This works with adaptive resolution off, including over SSH.
- ![NEW][new] `inline`, `file` and `shm` can send only the changed areas of a PNG when that saves work. If you see stale images, try `CASTY_PARTIAL=0 casty`. [Test results](test/README.md#partial-png-updates)
- ![NEW][new] At a terminal scale of 1.5× or higher (cells at least 12 px wide), text may briefly soften during motion. Page layout and zoom stay fixed. To prioritize sharpness, uncheck **Advanced settings → Adaptive resolution** in `casty://settings`. Use `CASTY_ADAPTIVE_RESOLUTION=0` (off) or `1` (on) for one window.
- `CASTY_TRANSPORT` overrides the saved setting. Explicit modes never fall back.
- If casty fails to start, run `CASTY_TRANSPORT=auto casty casty://settings` to change the saved mode.

If bcon has shared memory disabled, set `allow_kitty_remote = true` under
`[security]` in its config only for trusted sessions. This lets terminal output
request access to local files and removal of shared memory objects.

[Linux terminal tests](test/README.md#linux-desktop-terminals-in-qemu) · [M1 Mac terminal tests and benchmarks](test/README.md#apple-m1-terminal-results)

## Comparison

| | casty | Browsh | w3m/lynx |
|---|---|---|---|
| Engine | Chrome | Firefox | Custom parser |
| Rendering | Chrome-rendered images | Text approximation | Text only |
| JavaScript | Yes | Yes | No |
| Display | Kitty graphics | Character cells | Character cells |
| Dependencies | Node.js + Chrome | Go + Firefox | Standalone |

[Source layout and implementation notes](CLAUDE.md) · [Running the tests](test/README.md)

## Troubleshooting

### Only the address bar appears

Check that your terminal supports the Kitty graphics protocol. If you use [tmux](#tmux), try running casty outside tmux first.

If the terminal cannot read casty’s temporary files, for example over SSH, try sending images directly for one session.

```sh
CASTY_TRANSPORT=inline casty https://example.com
```

If this works, open `casty://settings`, select **Advanced settings → Image transfer → Inline**, save and open a new window. For Windows WezTerm, also [check ConPTY](#blank-pages-in-wezterm-on-windows).

### WezTerm

![NEW][new] If Shift+Enter sends Enter outside tmux, set `enable_kitty_keyboard = true` in the configuration table in `~/.wezterm.lua` and restart casty. Inside tmux, check the [tmux settings](#tmux).

### Ghostty

![NEW][new] If Ctrl+Enter toggles fullscreen, Ghostty consumes the keystroke. To send it to the page, add `keybind = ctrl+enter=unbind` to your Ghostty configuration. This disables the fullscreen shortcut for other applications too.

### Ctrl+V does not paste

**Ctrl+V** uses OSC 52 to request clipboard contents from your terminal. If the terminal does not support reads, use its paste shortcut (usually **Cmd+V** on macOS). Check the [tmux settings](#tmux) if applicable.

### casty fails to start or Chrome crashes

If you use `--headless-shell` or `headlessShellPath`, check the executable path and permissions. Close all casty windows before switching browsers.

If the managed browser installation is damaged, close all casty windows, then move the installation aside and download a fresh copy. This keeps settings, bookmarks and sign-ins.

```bash
mv ~/.casty/browsers ~/.casty/browsers.backup-$(date +%s) && casty
```

To try a fresh profile and default settings, close all windows and rename the entire `~/.casty` directory. Your original bookmarks and sign-ins stay in the renamed directory.

### No audio

Chrome plays audio on the machine running casty. SSH does not forward it to your terminal. Check the output device and volume on the host. On Linux with PulseAudio, run `pactl info` as the user running casty to check connectivity to the audio server.

### Videos fail to load on ARM64 Linux

If a video fails to load or shows a duration of zero, your headless-shell build may lack H.264 or AAC support.

Keep only the affected tab open in casty. From the repository root, run this command as the user running casty.

```bash
node scripts/diagnose-playback.mjs
```

The script records the browser version, codec support, media errors, playback
state, and Linux audio output information in `.local-logs/playback-*.json`.
It observes the existing session without navigating the page.

### Blank pages in WezTerm on Windows

On Windows x64, WezTerm 20240203’s bundled ConPTY dropped graphics commands from WSL 2, leaving only the address bar. To reproduce the [tested setup](docs/wezterm-wsl/README.md), copy WezTerm to a separate folder. Next to `wezterm-gui.exe` in that copy, replace `conpty.dll` and `OpenConsole.exe` with the x64 files from [Microsoft.Windows.Console.ConPTY](https://www.nuget.org/packages/Microsoft.Windows.Console.ConPTY) 1.25.261109001. Launch the copy to test it.

## Acknowledgments

Thanks to **@vroby65** for the original address-bar confirmation dialog and for the Chrome tab tracking and keyboard navigation adapted into casty's bottom tab row. [Confirmation dialogs](https://github.com/sanohiro/casty/pull/13) · [Browser tabs](https://github.com/sanohiro/casty/pull/14)

Input and navigation fixes were adapted from [jjtseng93's fork](https://github.com/jjtseng93/casty),
shared in [issue #5](https://github.com/sanohiro/casty/issues/5).

## License

MIT

[new]: docs/new.svg

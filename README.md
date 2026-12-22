# casty

Run a real Chrome browser inside your terminal.

**[Japanese](README.ja.md)** · [Install and run](#installation) · [Keybindings](#keybindings) · [Configuration](#configuration) · [Platform and terminal setup](#platform-and-terminal-setup) · [Troubleshooting](#troubleshooting)

Use your mouse and keyboard on JavaScript and WebGL pages in any terminal with Kitty graphics support. Run casty over SSH to use remote web apps without X11 forwarding or VNC.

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

## Installation

```bash
npm install -g @sanohiro/casty
casty https://google.com
```

Run `casty` without a URL to open your home page. The first launch installs Chrome Headless Shell in `~/.casty/browsers/`.

After upgrading, close all casty windows and restart casty.

<details>
<summary>Install from source or use an existing Headless Shell</summary>

```bash
git clone https://github.com/sanohiro/casty.git
cd casty && npm install
./bin/casty
```

To use an existing standalone headless shell instead (not a desktop Chrome), pass `--headless-shell PATH` or set `"headlessShellPath"` in `~/.casty/config.json`. casty then skips its own download and updates. On Debian: `apt install chromium-headless-shell fonts-noto-cjk fonts-noto-color-emoji`, then use `/usr/bin/chromium-headless-shell`.

</details>

### Requirements

- macOS, Linux, or Windows via [WSL 2](#windows-with-wsl-2) (native Windows is not supported)
- A terminal with **Kitty graphics protocol** support (tested on Ghostty, kitty, Rio 0.5, iTerm2 3.7, WezTerm 20240203, bcon)
- Node.js 22 or later. We recommend Node.js 24 or 26 LTS.
- Bash. Automatic browser installation uses `curl` and `unzip` on macOS and x64 Linux, or `npx` on ARM64 Linux.

## Usage

### Keybindings

| Key | Action |
|-----|--------|
| Alt+L | [Address bar](#address-bar) |
| Alt+F | [Hint mode](#hint-mode) (Vimium-style) |
| Alt+S | [Search the page](#page-search) |
| Alt+Left / Right | Back / Forward |
| Ctrl+T / Ctrl+W | Open a new tab / Close the current tab |
| Alt+Up / Alt+Down | Previous tab / Next tab (also Ctrl+PageUp / Ctrl+PageDown) |
| Alt+C | Copy selected text |
| Ctrl+V | Paste |
| Ctrl+Q | Close the window |
| Ctrl+C | Close the window, or cancel the address bar, search, hints, menu or dialog |

Edit `~/.casty/keys.json` to change shortcuts. Set `"ctrl+c": "none"` to pass Ctrl+C to the page. Bind `search`, `zoom_in`, `zoom_out` or `zoom_reset` for search and zoom shortcuts.

![NEW][new] [Supported terminals](test/README.md#held-keys) report held keys, simultaneous presses and releases over SSH too. Run games that require simultaneous keys outside [tmux](#tmux).

On macOS, **Option** acts as **Alt**. Run `casty --no-mac-option` to type special characters. [Using SSH from a Mac](#from-a-mac-over-ssh)

### Address Bar

Press **Alt+L** to enter a URL or search query. Right-click for Back, Forward, Reload and Home.

![NEW][new] Type `/` to list commands and keep typing to filter. **↑/↓** selects, **Tab** or a click completes, **Enter** runs and **Esc** cancels.

| Command | Action |
|---|---|
| `/b`, `/b query` | List bookmarks or open the first matching name or URL |
| `/stop`, `/reload` | Stop loading or reload, including after a crash |
| `/touch` | Toggle taps and swipes with left-click and drag |
| `/zoom`, `/zoom 125` | Show or set tab zoom (50–200%) |
| `/zoom +`, `/zoom -`, `/zoom reset` | Zoom in, out or reset to 100% |
| `/pdf`, `/shot`, `/mhtml` | [Save the page](#saving-a-page) |
| `/drop` | [Drop a file](#uploads) |

**URL completion** — **→** or **Tab** accepts a suggestion. **Enter** opens only what you typed. Suggestions use this window’s HTTP(S) history and expire when it closes. casty skips URLs with credentials and strips queries and fragments.

<p><img src="docs/screenshot-address-menu.png" alt="Address bar menu with Back, Forward, Reload, and Home" width="780"></p>

### Hint Mode

**Alt+F** labels up to 300 visible links, fields and other interactive elements. Type a label using `a s d f j k l` to select it, or press **Esc** to cancel.

![NEW][new] Hints include open shadow roots and same-origin frames. Selecting a cross-origin frame focuses it.

### Page Search

Press **Alt+S** to search. Uppercase letters make the search case-sensitive. Search skips frames.

| Action | Key |
|---|---|
| Next / previous match | Ctrl+S / Ctrl+R |
| Repeat last search | Ctrl+S with an empty search |
| Stay on match | Enter |
| Return to starting position | Esc or Ctrl+G |

### Mouse and trackpad navigation

Mouse side buttons go back and forward. A horizontal swipe or tilt-wheel over the address bar, or past the edge of the page, does too.

![NEW][new] On supported Chrome versions, click a single-select dropdown to see its options inside the page.

### Tabs

![Field Notes selected between Reading List and Reference](docs/screenshot-tabs.png)

- The tab bar appears with the second tab. Use **+** to open, **×** or middle-click to close and **‹ / ›** to scroll. **!** marks a pending dialog.
- **Ctrl-click** or **middle-click** a link opens it in a background tab; add **Shift** to switch to it. On bcon, Ctrl-click copies URLs, so use the middle button.
- Each terminal has its own tabs. All windows share Chrome and site data.

### Page dialogs

Click buttons in the address bar or use the keys below. Scroll long messages with **← / →**.

| Dialog | Enter | Esc |
|--------|-------|-----|
| Alert (`alert`) | Dismiss | Dismiss |
| Confirmation (`confirm`) | OK | Cancel |
| Text input (`prompt`) | Submit the edited text | Cancel |
| Unsaved changes (`beforeunload`) | Leave the page | Stay on the page |

### Downloads

Downloads go to `~/Downloads`. Duplicate names get a number, such as `report (1).pdf`.

### Saving a page

Enter a command with **Alt+L**. Files go to `~/Downloads`. Content loaded only on scroll may be missing.

- `/pdf` — PDF using the print layout
- `/shot` — Full-page PNG
- ![NEW][new] `/mhtml` — Single file with loaded resources. May include private content from signed-in pages.

### Uploads

Type or paste a path into the file chooser, or drop a file on the terminal. **Over SSH, use a path on the remote host.**

- **Tab** cycles through completions, **Enter** uploads and **Esc** cancels.
- For multiple uploads, use a pattern such as `~/Pictures/*.png` (up to 200 files). Check the count and press **Enter** again.
- ![NEW][new] `/drop` → click a drop area → enter one file path → **Enter**. The page may upload immediately.

### Bookmarks

`casty://bookmarks` (or `/b`) manages bookmarks, stored in `~/.casty/bookmarks.json`:

![Bookmarks page with a search field, saved links, and Edit and Delete buttons](docs/screenshot-bookmarks.png)

### Google Meet with camera & mic (experimental)

1. Install `ffmpeg` on the casty host. Over SSH, the camera and mic are on the remote host.
2. Enable `media` in [settings](#configuration), close all windows and restart casty.
3. Press **F2** to allow a request or **Esc** to deny it.

Only HTTPS and loopback pages such as localhost can request access. All windows share permissions per origin and device until the last window closes. Background effects are unavailable.

<p><img src="docs/screenshot-media-permission.png" alt="Address bar asking whether to allow a site to use the microphone" width="780"></p>

![Google Meet on casty](docs/screenshot-meet.png)

<p><img src="docs/screenshot-camera-and-microphone-active.png" alt="Camera and microphone indicator" width="780"></p>

## Configuration

Open `casty://settings` or edit `~/.casty/config.json` directly. Open settings pages follow file changes.

| When changes take effect | Settings |
|---|---|
| Next use in any open window | Home page, search URL, PDF paper size |
| Next launch of a casty window | Language, page and tab appearance, image transfer, capture format, adaptive resolution, background tab behavior, mouse tracking, scroll step |
| After closing all casty windows and reopening casty | Camera and microphone, Chrome Headless Shell path |

![Settings page with home page, search URL, browser language, and camera and microphone controls](docs/screenshot-settings.png)

Site data persists in `~/.casty/profile`. **Clear cache…** removes only the HTTP cache.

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

## Platform and terminal setup

### From a Mac over SSH

Run `casty --mac-option` on the remote host or configure your terminal to send Option as Alt.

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

> ![NEW][new] **Upgrading to casty 2.0?** Add the last two lines above.

**Clipboard (optional)**

**Alt+C** requires OSC 52 writes. For **Ctrl+V**, check `tmux -V` and add the matching block.

**3.7 or later** — Paste from the system clipboard. Allow OSC 52 reads in your terminal.

```tmux
set -s set-clipboard on
set -s get-clipboard request
```

**3.3–3.6** — Paste from the latest tmux buffer. Use your terminal’s paste shortcut for the system clipboard.

```tmux
set -s set-clipboard on
```

**Starting tmux with Shift+Enter and Ctrl+Enter support**

| Terminal | Terminal settings before launch | New session | Reattach |
|---|---|---|---|
| bcon and WezTerm | No extra setup | `tmux -T extkeys` | `tmux -T extkeys attach` |
| Ghostty | `keybind = ctrl+enter=unbind` | `tmux -T extkeys` | `tmux -T extkeys attach` |
| kitty and Rio | Add the mappings below | `tmux` | `tmux attach` |

> [!TIP]
> Always use `-T extkeys`? Add this alias to `~/.zshrc` or `~/.bashrc`.
>
> ```sh
> alias tmux='tmux -T extkeys'
> ```

In an existing session, run `tmux source-file ~/.tmux.conf`, detach and reattach.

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

When casty can query tmux, the image follows equal-sized pane swaps. In hidden panes, capture pauses while audio continues.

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

![NEW][new] For display or keyboard issues, run `casty doctor` in the affected pane. `unconfirmed` means the terminal didn’t confirm support.

### Only the address bar appears

Check that your terminal supports the Kitty graphics protocol. If you use [tmux](#tmux), try running casty outside tmux first.

If the terminal cannot read casty’s temporary files, for example over SSH, try sending images directly for one session.

```sh
CASTY_TRANSPORT=inline casty https://example.com
```

If this works, open `casty://settings`, select **Advanced settings → Image transfer → Inline**, save and open a new window. For Windows WezTerm, also [check ConPTY](#blank-pages-in-wezterm-on-windows).

### tmux and SSH

- **No image after reattaching over SSH** — Restart casty in that pane to refresh the transfer mode.
- **Image out of place after starting SSH inside tmux** — Select and resize the casty pane.
- **Missing Ghostty terminfo on the server** — Run this locally in Ghostty with your SSH destination in place of `SERVER`.

  ```sh
  infocmp -x xterm-ghostty | ssh SERVER tic -x -
  ```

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

Check the output device and volume on the casty host. SSH does not forward audio. For PulseAudio, run `pactl info` on the host.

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

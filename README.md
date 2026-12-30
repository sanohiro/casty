# casty

Run a real Chrome browser inside your terminal.

**[Japanese](README.ja.md)** · [Installation](#installation) · [Usage](#usage) · [Keybindings](#keybindings) · [Configuration](#configuration) · [Terminals](#platform-and-terminal-setup) · [Troubleshooting](#troubleshooting)

Use your mouse and keyboard on interactive sites, including WebGL apps, in a [terminal with Kitty graphics support](#platform-and-terminal-setup). Browse over SSH without X11 forwarding or VNC.

🚀 **casty 2.x** lets you play DOOM and draw in web apps right in your terminal. [See what’s new →](#whats-new-in-casty-2x)

![casty running on Ghostty](docs/screenshot-ghostty.png)

[▶ Browser demo · 41s](https://github.com/user-attachments/assets/552f1972-bb53-481e-9516-c36b7e5085d8) &nbsp; [▶ DOOM · 13s](https://github.com/user-attachments/assets/73ffc41d-2dc1-4708-b22d-79d70341eeaf) &nbsp; [▶ Web apps · 17s](docs/casty-web-apps.mp4)

## What's new in casty 2.x

<p align="center">
  <img width="46%" src="docs/casty-doom.gif" alt="Turning and firing together in DOOM with casty in kitty">
  <a href="docs/casty-web-apps.mp4"><img width="46%" src="docs/casty-web-apps.gif" alt="Drawing in Excalidraw, completing code in Monaco and moving shapes in tldraw"></a>
</p>

Both demos run in kitty. Turn and fire in [DOOM](https://js-dos.com/games/doom.exe.html), draw in Excalidraw, complete code in Monaco and move shapes in tldraw.

- **[Keyboard](#keybindings)** — On supported terminals, pages can track held keys, simultaneous presses and releases.
- **[Address bar](#address-bar)** — Complete recent URLs, find commands with `/` and zoom individual tabs with `/zoom`.
- **Partial updates** — Small changes such as typing can use less bandwidth.
- **Adaptive resolution** — When transfers fall behind, casty briefly lowers resolution to keep motion smooth. Enabled by default.

![NEW][new] marks features introduced in 2.x.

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

<br>

## How casty compares to other terminal browsers

Here’s how casty and other TUI browsers display web pages and whether they support JavaScript.

| Browser | Terminal display | JavaScript |
|---|---|---|
| casty | Chrome rendered with Kitty graphics | Yes |
| Browsh | Firefox rendered as characters | Yes |
| w3m / Lynx | Text | No |

<br>

## Installation

```bash
npm install -g @sanohiro/casty
```

<br>

### Requirements

- macOS, Linux or Windows via [WSL 2](#windows-with-wsl-2). Native Windows is unsupported.
- [A terminal with Kitty graphics support](#platform-and-terminal-setup). [Set up passthrough for tmux](#tmux).
- Bash and Node.js 22 or later (24 or 26 LTS recommended)
- For automatic browser installation, `curl` and `unzip` on macOS and x64 Linux, or `npx` on ARM64 Linux

On **Linux (including WSL 2)**, casty disables Chrome’s sandbox (`--no-sandbox`) for compatibility. This increases the security risk compared with Chrome’s default settings.

<details>
<summary>Update casty or run from source</summary>

To update, run `npm install -g @sanohiro/casty` again, close all casty windows and restart casty.

**Run from source**

```bash
git clone https://github.com/sanohiro/casty.git
cd casty && npm install
./bin/casty
```

</details>

<details>
<summary>Use an existing Chrome Headless Shell</summary>

Close all casty windows and run `casty --headless-shell PATH`. To keep using it, save the path under **Advanced settings → Chrome Headless Shell path** in [settings](#configuration).

Use a standalone Headless Shell. Desktop Chrome is unsupported. Specifying a path disables automatic browser installation and updates.

Example for Debian

```bash
sudo apt install chromium-headless-shell fonts-noto-cjk fonts-noto-color-emoji
casty --headless-shell /usr/bin/chromium-headless-shell
```

</details>

<br>

## Usage

```bash
casty https://google.com
```

Run `casty` without a URL to open your home page. The first launch installs Chrome Headless Shell automatically.

Press **Alt+L**, type a URL or search query and press **Enter**. Press **Ctrl+Q** to quit.

<br>

### Keybindings

| Key | Action |
|-----|--------|
| Alt+L | [Address bar](#address-bar) |
| Alt+F | [Hint mode](#hint-mode) (Vimium-style) |
| Alt+S | [Search the page](#page-search) |
| Alt+← / Alt+→ | Back / Forward |
| Ctrl+T / Ctrl+W | Open / close a [tab](#tabs) |
| Alt+↑ / Alt+↓ | Previous / next tab (also Ctrl+PageUp / Ctrl+PageDown) |
| Alt+C / Ctrl+V | Copy selection / [paste](#ctrlv-does-not-paste) |
| Ctrl+Q | Close the window without checking for unsaved changes |
| Ctrl+C | Cancel the address bar, search, hints, menu or dialog. Otherwise close the window. |

On macOS, use **Option** for **Alt**. [Option settings and SSH](#option-key-on-mac)

![NEW][new] For held or simultaneous keys, run casty outside tmux in a [supported terminal](test/README.md#held-keys).

<details>
<summary>Customize shortcuts in <code>~/.casty/keys.json</code></summary>

This example passes Ctrl+C to the page and binds F5 to reload.

```json
{
  "ctrl+c": "none",
  "f5": "reload"
}
```

You can also bind `search`, `zoom_in`, `zoom_out` and `zoom_reset`. Open a new window to try your changes.

</details>

<br>

### Address bar

For single-label intranet hosts, include the scheme, as in `http://devbox/`, to avoid a search.

Press **Alt+L**. Use **→** or **Tab** to accept a suggested URL, or **Enter** to use only what you typed.

Suggestions come from this window’s history. URLs with credentials are excluded. Queries and fragments are stripped.

Right-click the address bar for Back, Forward, Reload and Home.

<p><img src="docs/screenshot-address-menu.png" alt="Address bar menu with Back, Forward, Reload, and Home" width="780"></p>

<br>

#### Commands

![NEW][new] Press **Alt+L**, type `/` and keep typing to filter commands. **↑/↓** selects, **Tab** or a click completes, **Enter** runs and **Esc** cancels.

| Command | Action |
|---|---|
| `/bookmark` ![NEW][new] | Bookmark the current page or file by title. Duplicate URLs are skipped. |
| `/b` | Open [bookmarks](#bookmarks) |
| `/b query` | Open the first bookmark whose name or URL contains the query |
| `/stop` | Stop loading the page |
| `/reload` | Reload the page, including after a tab crash |
| `/reload!` | Reload without using the HTTP cache |
| `/touch` | Toggle touch mode in this tab. Click to tap, drag to swipe. |
| `/zoom`, `/zoom 125` | Show or set tab zoom (50–200%) |
| `/zoom +`, `/zoom -`, `/zoom reset` | Zoom in, out or reset to 100% |
| `/pdf`, `/shot`, `/mhtml` | [Save the page](#downloads-and-page-saves) |
| `/drop` | [Drop a file](#uploads) |

<br>

### Hint Mode

**Alt+F** labels up to 300 visible links, fields and other interactive elements. Type a label using `a s d f j k l` to select it, or press **Esc** to cancel.

![NEW][new] Hints work inside same-origin frames. A cross-origin frame gets a label to focus the frame.

<br>

### Page Search

Press **Alt+S** to search. Include an uppercase letter for a case-sensitive search. Search skips frames.

| Action | Key |
|---|---|
| Next / previous match | Ctrl+S / Ctrl+R |
| Repeat last search | Ctrl+S with an empty search |
| Stay on match | Enter |
| Return to starting position | Esc or Ctrl+G |

<br>

### Mouse and trackpad

Mouse side buttons go back and forward. A horizontal swipe or tilt-wheel over the address bar, or past the edge of the page, does too.

<br>

### Tabs

<p><img src="docs/screenshot-tabs.png" alt="Field Notes selected between Reading List and Reference" width="720"></p>

- The tab bar appears with the second tab. Use **+** to open a tab, **×** or middle-click to close it and **‹ / ›** to scroll. **!** marks a pending dialog.
- Middle-click or Ctrl-click a link to open a background tab. Hold **Shift** to switch to it.
- Each terminal has its own tabs. All windows share Chrome and site data.

<br>

### Dialogs and menus

A flashing **!** in the address bar means casty is waiting for a response. Click buttons in the address bar or use the keys below. Scroll long messages with **← / →**.

| Dialog | Enter | Esc |
|--------|-------|-----|
| Alert | Dismiss | Dismiss |
| Confirmation | OK | Cancel |
| Text input | Submit the edited text | Cancel |
| Unsaved changes | Leave the page | Stay on the page |

![NEW][new] For HTTP Basic authentication, check the host in the address bar. Enter your username and password in turn, pressing **Enter** after each. **Esc** cancels. On HTTP, credentials travel unencrypted.

![NEW][new] On supported Chrome versions, single-select menus open inside the page.

<br>

### Downloads and page saves

Downloads and saved pages go to `~/Downloads` on the machine running casty. Duplicate names get a number.

To save a page, press **Alt+L**, type a command and press **Enter**.

- `/pdf` — PDF using the print layout
- `/shot` — Full-page PNG
- ![NEW][new] `/mhtml` — A single file with the page and its loaded resources. It may include private content from signed-in pages.

If the page loads content as you scroll, scroll through it before saving.

<br>

### Uploads

When a site asks for a file, type or paste its path in the address bar, or drop it on the terminal. **Over SSH, use a path on the remote host.**

- **Tab** completes the path and cycles through matches. **Enter** confirms and **Esc** cancels.
- If the site accepts multiple files, try `~/Pictures/*.png` (up to 200 files). For multiple matches, check the count and press **Enter** again.
- ![NEW][new] For a drop area, run `/drop`, click the target, enter one file path and press **Enter**. The site may upload immediately.

<br>

### Bookmarks

![NEW][new] Press **Alt+L**, type `/bookmark` and press **Enter** to bookmark the current page.

Use `/b` or `casty://bookmarks` to manage bookmarks stored in `~/.casty/bookmarks.json`.

<p><img src="docs/screenshot-bookmarks.png" alt="Bookmarks page with a search field, saved links, and Edit and Delete buttons" width="620"></p>

<br>

### Google Meet with camera & mic (experimental)

<p><img src="docs/screenshot-meet.png" alt="Google Meet video call in casty running in Ghostty" width="720"></p>

1. Install `ffmpeg` on the casty host. Over SSH, the camera and mic are on the remote host.
2. Open `casty://settings`, check **Enable camera and microphone for WebRTC** and click **Save changes**.
3. Close all casty windows and restart casty.
4. Press **F2** to allow a request or **Esc** to deny it.

<p><img src="docs/screenshot-media-permission.png" alt="Address bar asking whether to allow a site to use the microphone" width="780"></p>

When both devices are active, `[Mic+Cam]` appears before the URL.

<p><img src="docs/screenshot-camera-and-microphone-active.png" alt="Camera and microphone indicator" width="780"></p>

Only HTTPS and loopback pages such as localhost can request access. All windows share permissions per origin and device until the last window closes. Background effects are unavailable.

<br>

## Configuration

Open `casty://settings` in the address bar and click **Save changes** after editing.

<p><img src="docs/screenshot-settings.png" alt="Settings for the home page, colors, PDF paper size, language, camera and microphone" width="620"></p>

| Setting | When it takes effect |
|---|---|
| Home page, search URL, PDF paper size | Next use |
| Camera and microphone, Chrome Headless Shell path | After you close all casty windows and restart |
| Other settings | When you open a new window. Opening a tab is not enough. |

![NEW][new] In **Site data**, enter a URL or use **Recent sites** to pick one from this window’s history.

| Action | Example of what gets cleared across all windows |
|---|---|
| **Clear cache…** | Cached files only. Logins and bookmarks stay intact. |
| **Site data** → **Stored data** | Data stored by `https://www.example.com:8080` only |
| **Site data** → **Cookies** | Cookies for `www.example.com` only, across all ports |
| **Cookies by domain** | Choose cookies for `example.com` alone or those shared with its subdomains. |

<details>
<summary>Settings and defaults in <code>~/.casty/config.json</code></summary>

| Key | Purpose | Default |
|---|---|---|
| `homeUrl` | Page shown at startup and in new tabs | `https://github.com/sanohiro/casty` |
| `searchUrl` | URL prefix for search queries | `https://www.google.com/search?q=` |
| `appearance` ![NEW][new] | Page and tab colors. Use `auto` to follow the terminal, or choose `light` or `dark`. | `auto` |
| `pdfPaper` | Paper size for `/pdf`, either `a4` or `letter` | `a4` |
| `language` | Language requested from sites, such as `ja-JP` | System locale |
| `media` | Allow camera and microphone requests (experimental) | `false` |
| `headlessShellPath` | Path to a standalone Headless Shell | Empty (automatic download) |
| `transport` | [Image transfer](#image-transfer) | `auto` |
| `imageLayer` | [Page image layer](#ime-text-appears-on-the-address-bar). On bcon, **Normal** already shows IME composition at the field. On other supported terminals, **Automatic** can slow rendering while the caret is in a text field. | `normal` |
| `format` | `auto`, `png` or `jpeg`. JPEG is available during motion in bcon with `file` or `shm`. | `auto` |
| `adaptiveResolution` ![NEW][new] | Temporarily reduce resolution when transfers fall behind at terminal scales of 1.5× or higher | `true` |
| `minimizeBackgroundTabs` ![NEW][new] | Reduce background rendering (experimental). May pause video, calls or games. | `false` |
| `mouseMode` | Track hover and drag with `1003` or drag only with `1002` | `1003` |
| `scrollStep` | `line` moves one terminal row, `notch` moves 100 px. `auto` uses `line` with Mac Option handling and `notch` otherwise. | `auto` |

</details>

<br>

### Image transfer

This setting controls how casty sends images of the Chrome window to your terminal. **Leave it on Automatic for most setups.**

| Mode | When to use it |
|---|---|
| Automatic (`auto`) | Let casty choose a supported mode at startup. |
| Shared memory (`shm`) | Use when casty and your terminal can access the same shared memory. |
| File (`file`) | Use when your terminal can read casty's temporary files. |
| Inline (`inline`) | Send images directly to the terminal. Try this if only the address bar appears locally. |

To try a mode once, run a command such as `CASTY_TRANSPORT=inline casty`. To keep using it, open `casty://settings`, select the mode under **Advanced settings → Image transfer** and click **Save changes**.

**Over SSH**

- **Direct connection or tmux** — casty always uses **Inline** because your terminal can't read temporary files or shared memory on the remote host.
- **Zellij or Herdr on the remote host** — The multiplexer receives images on the same machine as casty and forwards them to your terminal. You can leave casty on **Automatic**.

<br>

## Platform and terminal setup

If your terminal needs extra setup, follow the links in the **Setup and limitations** column.

| Terminal | Page display verified on | Setup and limitations |
|---|---|---|
| Ghostty | macOS, Linux | [If Ctrl+Enter toggles fullscreen](#shiftenter-or-ctrlenter-does-not-work) |
| kitty | macOS, Linux | [Key mappings for tmux](#tmux) |
| Rio | macOS (0.5), Linux (0.5.32, 0.6.0), WSL 2 (0.5.32) | [IME text appears on the address bar](#ime-text-appears-on-the-address-bar) |
| WezTerm 20240203 | macOS, Linux, WSL 2 | [Update ConPTY](#blank-pages-in-wezterm-on-windows) on Windows. [Shift+Enter and Ctrl+Enter settings](#shiftenter-or-ctrlenter-does-not-work) |
| iTerm2 3.7 | macOS | — |
| bcon | Linux | Middle-click for a background tab. Ctrl-click copies the URL. |

<br>

### Option key on Mac

- **Type special characters locally** — Run `casty --no-mac-option`.
- **Use Option as Alt over SSH** — Run `casty --mac-option` on the remote host unless the terminal already sends Alt.

<br>

### Windows with WSL 2

Install Node.js and casty **inside WSL 2**. Windows terminals use `inline` image transfer.

For `shm` or `file`, install a Linux terminal in the same WSL distribution and launch it with [WSLg](https://learn.microsoft.com/en-us/windows/wsl/tutorials/gui-apps).

<br>

### Terminal multiplexers

| Multiplexer | Display | Notes (tested in kitty) |
|---|:---:|---|
| tmux 3.5a, 3.7c | Yes | [Enable passthrough](#tmux). When starting SSH inside tmux, keep that pane active during launch and resize. |
| Zellij 0.46.1 | Yes | No extra setup. May increase SSD writes on macOS. |
| Herdr 0.9.5 | Yes | No extra setup |
| zmx 1.0.2 | Yes | No extra setup |
| GNU Screen 4.9.1 | No | Image passthrough unsupported |

<br>

#### tmux

For tmux 3.3 or later, add these lines to `~/.tmux.conf`.

```tmux
set -g allow-passthrough on # Images

# casty 2.0
# Distinguish Shift/Ctrl+Enter
set -s extended-keys on
# End drags when switching panes
set -s focus-events on
```

> ![NEW][new] **Upgrading to casty 2.0?** Add the `extended-keys` and `focus-events` lines.

<br>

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

<br>

**Starting tmux with Shift+Enter and Ctrl+Enter support**

In an existing session, run `tmux source-file ~/.tmux.conf`, detach and reattach.

| Terminal and setup | Start | Reattach |
|---|---|---|
| bcon and WezTerm | `tmux -T extkeys` | `tmux -T extkeys attach` |
| Ghostty (unbind Ctrl+Enter) | `tmux -T extkeys` | `tmux -T extkeys attach` |
| kitty and Rio (add mappings below) | `tmux` | `tmux attach` |

> [!TIP]
> Always use `-T extkeys`? Add this alias to `~/.zshrc` or `~/.bashrc`.
>
> ```sh
> alias tmux='tmux -T extkeys'
> ```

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

If `[bindings]` exists, add just the two entries to its `keys` array. Rio 0.5.32 needs `control` instead of `ctrl`.

```toml
[bindings]
keys = [
    { key = "Enter", with = "shift", esc = "\u001b[13;2u" },
    { key = "Enter", with = "control", esc = "\u001b[13;5u" },
]
```

</details>

<br>

## Troubleshooting

![NEW][new] Run `casty doctor` in the affected terminal or pane. It checks the terminal and settings and shows the installed Chrome version and last successful update check for managed downloads. A running session may still use an older version. `unconfirmed` means the terminal didn’t confirm support.

<br>

### casty fails to start or Chrome crashes

- **After changing image transfer** — Run `CASTY_TRANSPORT=auto casty casty://settings` and reset **Advanced settings → Image transfer** to **Automatic**.
- **Using an external Headless Shell** — Check the path and executable permissions for `--headless-shell` or `headlessShellPath`. Close all windows before switching browsers.

<details>
<summary>Reinstall the managed browser or try a fresh profile</summary>

If the managed browser is damaged, close all casty windows and run this command. It backs up the browser and downloads a fresh copy, keeping settings and sign-ins.

```bash
mv ~/.casty/browsers ~/.casty/browsers.backup-$(date +%s) && casty
```

To try a fresh profile and default settings, close all windows and rename `~/.casty`. Bookmarks and sign-ins stay in the renamed directory.

</details>

<br>

### Only the address bar appears

- **Red `!`** — Check the error beside the URL. For `ERR_NAME_NOT_RESOLVED`, check the hostname and DNS. For `ERR_CONNECTION_REFUSED`, check the server and port.
- **`ERR_CERT_…`** — Chrome rejected the site's certificate. Check the hostname and system clock. casty has no certificate bypass.
- **tmux** — Try outside tmux first. If the page appears, check [passthrough](#tmux). [Reattached over SSH?](#tmux-and-ssh)
- **WezTerm on Windows** — [Update ConPTY](#blank-pages-in-wezterm-on-windows).
- **Page image layer** — Try `casty --image-layer normal`. If the page appears, save **Normal** under **Advanced settings → Page image layer**.
- **Local terminal** — Try `CASTY_TRANSPORT=inline casty`. If that works, save **Inline** under [Image transfer](#image-transfer) and open a new window.

<br>

### IME text appears on the address bar

On most terminals, text like **日本語** appears over the URL during conversion. When you confirm it, the text goes into the focused page field. On bcon, keep **Normal** for composition at the field.

| Normal (default) · Address bar | Automatic · At the field in kitty |
|---|---|
| ![Japanese text being converted over the URL while the Search articles field has focus](docs/screenshot-ime-normal.png) | ![The same Japanese text being converted inside the focused search field](docs/screenshot-ime-auto.png) |

**To show composition at the field**

1. Enter `casty://settings` in the address bar and expand **Advanced settings**.
2. Set **Page image layer (IME composition)** to **Automatic**.

   <img width="540" src="docs/screenshot-ime-settings.png" alt="Page image layer (IME composition) with Automatic selected">

3. Click **Save changes** at the top of the page and open a new casty window.

In an English environment, confirm some Japanese, Chinese or Korean text once. On supported terminals the next composition in that window appears at the field. In Japanese, Chinese or Korean environments this works from the first character.

| Symptom | What to try |
|---|---|
| Typing feels slower with Automatic | Choose **Normal**. Automatic can slow updates while the field has a caret, even when typing English. |
| You want the first composition at the field in an English environment | Try **Background**. It keeps background drawing on even outside fields, which can slow the whole page. |
| Only the candidate list appears, or the page disappears | Try `casty --image-layer normal`, then save **Normal**. **Native IME overlay** keeps normal drawing and positions the IME at the field, but requires an IME that can draw over images. |

<details>
<summary>Example of a visible candidate list with hidden text</summary>

In this kitty setup, **Native IME overlay** shows candidates below the field, but the reading にほんご is hidden. Switch to **Automatic** to see it at the field.

<img width="480" src="docs/screenshot-ime-hidden.png" alt="An empty search field with a Japanese candidate list but no visible reading">

</details>

<br>

### Stale images or blurry text

| Symptom | What to try |
|---|---|
| Parts of the page don’t update | Disable partial updates with `CASTY_PARTIAL=0 casty` |
| Text blurs while scrolling | Disable adaptive resolution with `CASTY_ADAPTIVE_RESOLUTION=0 casty` |

<br>

### Shared memory is disabled in bcon

Only for trusted sessions, set `allow_kitty_remote = true` under `[security]` in bcon’s configuration. This lets terminal output request access to local files and removal of shared memory objects.

<br>

### tmux and SSH

- **No image after reattaching over SSH** — Restart casty in that pane. It selects the transfer mode at startup.
- **Misplaced image after starting SSH inside tmux** — Select and resize the casty pane.
- **Missing Ghostty terminfo on the server** — Run this locally in Ghostty with your SSH destination in place of `SERVER`.

  ```sh
  infocmp -x xterm-ghostty |
    ssh SERVER tic -x -
  ```

<br>

### Shift+Enter or Ctrl+Enter does not work

| Symptom | Fix |
|---|---|
| tmux sends plain Enter | Reattach using the [command for your terminal](#tmux). |
| WezTerm sends plain Enter outside tmux | Add `enable_kitty_keyboard = true` to the configuration table in `~/.wezterm.lua` and restart casty. |
| Ctrl+Enter toggles fullscreen in Ghostty | Add `keybind = ctrl+enter=unbind` to your [Ghostty configuration](https://ghostty.org/docs/config). This disables the shortcut for other applications too. |

<br>

### A page’s Copy button does nothing

Text copy buttons and **Alt+C** need a terminal that allows OSC 52 writes. For buttons inside embedded frames, select the text and press **Alt+C**.

<br>

### Ctrl+V does not paste

Use the terminal’s paste shortcut (usually **Cmd+V** on macOS). **Ctrl+V** needs a terminal that allows OSC 52 reads. Check [tmux clipboard settings](#tmux) if applicable.

<br>

### No audio

Check the output device and volume on the machine running casty. SSH does not forward audio to your terminal.

<br>

### Videos fail to load on ARM64 Linux

If the duration shows zero, your Headless Shell build may lack H.264 or AAC support. [Check playback and codec support](test/README.md#video-playback-diagnostics).

<br>

### Blank pages in WezTerm on Windows

We tested this fix with WezTerm 20240203 on Windows x64.

1. Copy WezTerm to a separate folder.
2. In the copy, replace `conpty.dll` and `OpenConsole.exe` next to `wezterm-gui.exe` with the x64 files from [Microsoft.Windows.Console.ConPTY 1.25.261109001](https://www.nuget.org/packages/Microsoft.Windows.Console.ConPTY/1.25.261109001).
3. Launch the copy and run casty inside WSL 2.

<br>

## Acknowledgments

Thanks to **@vroby65** for the original address-bar confirmation dialog and for the Chrome tab tracking and keyboard navigation adapted into casty's bottom tab row. [Confirmation dialogs](https://github.com/sanohiro/casty/pull/13) · [Browser tabs](https://github.com/sanohiro/casty/pull/14)

Input and navigation fixes were adapted from [jjtseng93's fork](https://github.com/jjtseng93/casty),
shared in [issue #5](https://github.com/sanohiro/casty/issues/5).

<br>

## License

MIT

---

[Source layout and implementation notes](CLAUDE.md) · [Running the tests](test/README.md) · [V8 experiments](docs/v8/README.md)

[new]: docs/new.svg

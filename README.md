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

Camera and microphone can be streamed to WebRTC sites like Google Meet, Zoom, etc. via ffmpeg. Requires `ffmpeg` installed. Background effects are not available since the video is captured directly from the device. See [Configuration](#configuration) to enable.

When a site requests a camera or microphone, the address bar shows the site and requested devices. Press **F2** to allow or **Esc** to deny, or click the displayed action. casty remembers each allowed device for that site across windows until the last window closes.

<p><img src="docs/screenshot-media-permission.png" alt="Address bar asking whether to allow a site to use the microphone" width="780"></p>

While a device is in use, **[Mic]**, **[Cam]**, or **[Mic+Cam]** appears before the URL, even in another tab.

<p><img src="docs/screenshot-microphone-active.png" alt="Address bar while only the microphone is active" width="780"></p>

<p><img src="docs/screenshot-camera-and-microphone-active.png" alt="Camera and microphone indicator after switching tabs" width="780"></p>

Editing the URL with **Alt+L** hides the indicator while capture continues. Navigating to a new page ends the previous page’s capture and dismisses any pending request. Following a same-page link (`#`) keeps capture running. Other tabs keep any devices they are using.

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

To use an existing standalone headless shell, select its executable explicitly:

```bash
casty --headless-shell /usr/bin/chromium-headless-shell https://example.com
```

You can also set `"headlessShellPath": "/usr/bin/chromium-headless-shell"` in
`~/.casty/config.json`. The command-line option overrides the config. An explicit
path skips managed downloads and update checks; an invalid path reports an error.
Without a path, casty uses its managed headless shell and does not select a system
Chrome/Chromium automatically. External executables must be standalone headless
shells, not full desktop browsers.

On a minimal Debian installation, the optional external shell and fonts can be
installed with `apt install chromium-headless-shell ca-certificates fonts-noto-cjk
fonts-noto-color-emoji`. Then select `/usr/bin/chromium-headless-shell` as above.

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
| Ctrl+Q | Close this casty window and its tabs immediately |
| Ctrl+C | Close the window while browsing, or cancel the current editor, hint, menu, or dialog |

To send Ctrl+C to a page, such as a shell running in a browser tab, set `"ctrl+c": "none"` in `~/.casty/keys.json`. Ctrl+Q still closes the window.

On macOS, use `--no-mac-option` to type characters such as **ç** and **ƒ** with Option. If the terminal sends `Esc f` for both Option+F and Option+Right, the Alt+F binding takes precedence. For Forward, use a terminal binding that sends the Alt+Right arrow sequence (`CSI 1;3C`).

### From a Mac over SSH

When you use casty on a Linux server over SSH from a Mac, some keys stop
working: Alt+L, Alt+F, Alt+C and Alt+Left / Right. The Mac sends the
Option key as characters (Option+L is `¬`), and casty on the server cannot
tell that the keyboard is a Mac's. Start casty with `--mac-option` there:

```bash
casty --mac-option https://google.com
```

If that is tedious, add an alias on the server, for example in `~/.bashrc`:

```bash
alias mcasty='casty --mac-option'
```

Running casty on the Mac itself needs nothing. Neither does a terminal set
to send Option as Alt (Ghostty `macos-option-as-alt = true`, kitty
`macos_option_as_alt yes`).

### Hint Mode

**Alt+F** shows labels on clickable elements. Type the label to click. Labels use home-row keys (`a s d f j k l`).

### Address Bar

Press **Alt+L** to enter a URL or search query. While editing, Ctrl+W deletes the word to the left of the cursor. A multiline terminal paste stays in the address bar as one edit. Press Enter to submit it. Enter `/b` to browse your bookmarks, or `/b query` to open the first match.

Ctrl+V shows “Waiting for clipboard…” in the address bar while the terminal processes the request. It allows up to a minute for a permission prompt. You can keep typing or press Esc to cancel the pending paste.

Ctrl+V reads the clipboard with OSC 52. WezTerm does not support OSC 52 reads, so paste with the terminal's own shortcut (Cmd+V) there.

On terminals without bracketed paste, a carriage return or a single trailing line feed can also mean Enter. Use **Ctrl+V** to paste multiline text as one edit on those terminals.

If a terminal paste stalls for a second, **Esc** discards it and leaves the address bar. **Ctrl+Q** can still close the window, even while you move the pointer or scroll.

Right-click the address bar to show **Back**, **Forward**, **Reload**, and **Home** on the same row. Home opens your configured home page. Click an item, or select it with **← / →** and press **Enter**. **Esc** closes the menu.

<p><img src="docs/screenshot-address-menu.png" alt="Address bar menu with Back, Forward, Reload, and Home" width="780"></p>

### Mouse and trackpad navigation

Use the mouse's Back and Forward buttons to move one history entry at a time in terminals that report side buttons. If your terminal reports horizontal scrolling, you can also use a trackpad or tilt wheel. Scroll horizontally over the address bar to navigate history. Over the page, the content scrolls first. Continuing in the same direction at its edge can navigate history.

A long swipe can move more than one history entry. Use the side buttons or **Alt+Left / Alt+Right** to move one entry at a time.

### Tabs

Run `casty` in another terminal tab, window, or tmux pane to open a second browser window. An invocation without an explicit headless shell joins the shell already running for that profile. Each invocation has its own active tab, viewport, and keyboard and mouse input. Windows using the same profile on this computer share one Chrome process and the same site data. Ctrl+Q closes the current window. Closing the last tab with Ctrl+W also closes that window. Chrome exits when the last window closes.

The terminal window title shows `Page title | casty` for the active page. On exit, casty restores the previous title on terminals with a title stack and resets to the terminal default elsewhere. Opening a second tab shows a single tab row at the bottom. If more tabs are open than fit on the row, click **‹** or **›** to select the first hidden tab on that side. Click a title to switch tabs, **+** to open your home page in a new tab, or **×** to close the selected tab. Middle-click any tab to close it. A **!** before a background tab’s title means that the page is waiting for a dialog response. An underlined arrow points toward a waiting tab outside the visible row.

![Field Notes selected between Reading List and Reference](docs/screenshot-tabs.png)

Press **Ctrl+T** to open a tab, **Alt+Up** or **Alt+Down** to switch to the previous or next tab, and **Ctrl+W** to close the current tab.

Keystrokes typed as a new tab opens go to its home page once it is ready. Closing a popup returns to its opener if that tab is still open. Ctrl+W, the ×, and a middle-click on a tab let the page ask about unsaved changes before closing, including on the last tab. You can open or switch tabs while a close is pending. A delayed confirmation stays on the tab being closed.

Each tab has its own history. When space permits, a favicon appears beside the title. A gray globe takes its place while the favicon loads or if the site has no usable icon. After a failed lookup, casty tries again when you reload or reopen the page, or when the page changes its icon URL. When Chrome opens a page through a link or form with `target="_blank"`, or through `window.open()`, casty selects the new tab in the originating window. Popups use that terminal's viewport even when the site requests a specific size. A page created by an external CDP client without an opener goes to the window that most recently created or selected a tab. Ctrl-click or middle-click a regular web link to open it in the background. Hold Shift as well to select the new tab. These mouse shortcuts require a terminal that forwards the button and modifiers.

**bcon** reserves Ctrl-click for copying URLs in terminal text. To open a link in a background tab, point to it and press the middle mouse button (usually the scroll wheel). On a trackpad that supports three-finger taps, leave the pointer over the link and tap with three fingers. This uses tap-to-click, which bcon enables by default.

### Page dialogs

Page alerts, confirmations, text prompts, and unsaved-change warnings appear in the address bar at the top of the terminal. Press a displayed key or click its name to respond.

<p><img src="docs/screenshot-alert.png" alt="An alert that Enter or Esc dismisses" width="780"></p>

<p><img src="docs/screenshot-confirm.png" alt="A confirmation asking whether to discard a draft, with Enter and Esc key hints" width="780"></p>

| Dialog | Enter | Esc |
|--------|-------|-----|
| Alert (`alert`) | Dismiss | Dismiss |
| Confirmation (`confirm`) | OK | Cancel |
| Text input (`prompt`) | Submit the edited text | Cancel |
| Unsaved changes (`beforeunload`) | Leave the page | Stay on the page |

Ctrl+C has the same effect as Esc in a page dialog. Ctrl+Q closes the current casty window.

In a text prompt, type to replace the selected default value. Ctrl+W deletes the word to the left of the cursor.

<p><img src="docs/screenshot-prompt.png" alt="Display name prompt with the default value Guest selected" width="780"></p>

<p><img src="docs/screenshot-beforeunload.png" alt="Confirmation before leaving a page with unsaved changes" width="780"></p>

Read long alert and confirmation messages one row at a time with **← / →**, or jump to the beginning or end with **Home / End**. When space permits, a counter such as `1/3 →` shows your place. **Enter** and **Esc** work from any page of the message.

### Bookmarks

Open `casty://bookmarks` (or enter `/b` in the address bar) to filter, add, edit, or delete bookmarks. The page uses the same `~/.casty/bookmarks.json` file you can edit by hand.

![Bookmarks page with a search field, saved links, and Edit and Delete buttons](docs/screenshot-bookmarks.png)

Click a bookmark's name or URL to open it. Use **Tab** or **Shift+Tab** to move between links and buttons, then **Enter** to activate one. Press **Esc** to cancel an edit. When deleting a bookmark, press **Enter** to confirm or **Esc** to cancel.

```json
{
  "GitHub": "https://github.com",
  "YouTube": "https://youtube.com"
}
```

### Configuration

Open `casty://settings` to change your home page, search URL, browser language, or camera and microphone access. Select **Save changes** to apply your edits. The home page and search URL update immediately. New casty windows use the saved language when requesting pages. To apply a camera or microphone change, close all casty windows and reopen casty.

![Settings page with home page, search URL, browser language, and camera and microphone controls](docs/screenshot-settings.png)

Under **Advanced settings**, the recommended setup is the browser casty installs, **Automatic** for image transfer and capture format, and **Hover and drag** for mouse tracking. If pages appear blank over SSH, try **Inline** image transfer. To switch Chrome executables, save the path, close all casty windows, then reopen casty. **Restore defaults** previews the default values before you save.

Open settings pages stay in sync across tabs and terminal windows using the same local profile, including when you edit `~/.casty/config.json` in a text editor. The host listens for filesystem notifications, so replacing the file or saving through a symlink also updates open settings pages. Changes to other fields leave your draft and keyboard focus in place. If the same field changes in both places, choose **Keep my edit** or **Use saved value** under that field before saving. If the JSON is invalid, casty keeps the last working home and search URLs until you fix the file.

If your config is a symlink and its target goes missing, the settings page keeps your edits. Restore the target to resume saving.

Under **Browser cache**, select **Clear cache…** to remove cached images and files for all sites. When the confirmation appears, press **Enter** to clear the cache, **Esc** to dismiss it, or **Tab** then **Enter** to select **Cancel**. Cookies, site storage, and bookmarks are kept.

When you reopen casty with the same profile (`~/.casty/profile`), sites keep their IndexedDB records, localStorage, and unexpired persistent cookies. Session cookies expire when the last casty window closes.

You can also edit `~/.casty/config.json` directly.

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

Ghostty uses pixel-level mouse coordinates for precise hover and clicks. Inside tmux, casty uses cell coordinates.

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
- Terminal pixel size is detected via CSI 14t for auto-zoom

```
bin/casty          Shell wrapper (Chrome install/update)
bin/casty.js       Entry point (terminal, zoom, resize)
lib/browser.js     CDP browser control, frame capture
lib/cdp.js         Lightweight CDP WebSocket client
lib/chrome.js      Chrome detection, launch, profile cleanup
lib/window-host.js Shared Chrome process, tab ownership and settings updates
lib/terminal-input.js  Terminal input decoding and clipboard replies
lib/kitty.js       Kitty graphics protocol (file/inline)
lib/input.js       Mouse/keyboard handling
lib/hints.js       Vimium-style hint mode
lib/urlbar.js      Address/search bar
lib/config.js      User configuration
lib/keys.js        Keybinding config
lib/bookmarks.js   Bookmark search
```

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

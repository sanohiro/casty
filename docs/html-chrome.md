# HTML chrome experiment

This fork experiment is based on upstream Casty **2.0.1**. The browser
chrome is HTML/CSS rendered by Chromium, not an ANSI text fallback. The
existing Casty CDP page and input machinery still handles navigation,
web content and JavaScript dialogs.

![Graphical tabs and toolbar in Kitilix](html-chrome-tabs.png)

![HTML browser chrome with an editable native prompt in Kitilix](html-chrome-demo.png)

- Top tab strip with close/new/select controls.
- Graphical Back, Forward, Reload, Home and address editing.
- Star button opens the bookmark manager; the right-hand drop-down menu
  includes Add bookmark, Settings, navigation, Find and Zoom. Use arrow keys
  and Enter or click a visible entry; Escape dismisses it.
- Local HTML modal for native alert, confirm, prompt, beforeunload and Casty's
  intercepted upload/media dialogs; keyboard actions still work.
- Separate terminal image placements for the browser chrome and site frames.
  No iframe and no privileged script injected into remote web pages.
- A separate Chromium browser context for the chrome target, with an opaque
  blank document and no external content or script execution; page-provided
  titles, URLs and prompt text are escaped. User actions are handled in Casty,
  not by the remote page or by an exposed bridge.
- The upstream text-based layout helpers remain for hit testing and unit
  coverage. Normal execution of this branch draws only the HTML chrome.

![Right-hand menu](html-chrome-menu.png)

![Bookmark manager](html-chrome-bookmarks.png)

## Run from the checkout

Node.js 22+ and a compatible terminal are required. On an existing installation
with an external Chrome headless shell, run:

```sh
npm install --ignore-scripts --omit=optional
node bin/casty.js https://example.com --headless-shell /absolute/path/to/chrome-headless-shell
```

For experiments alongside the original, give this checkout a **separate
HOME** (separate browser profile) and specify the existing headless shell
explicitly. Do not mix the two versions on the same live profile.

## Verification

Run the standard Node tests with `npm test`. The real X11 smoke test uses
Kitilix's actual executable and a disposable profile and configuration. It
serves only local synthetic pages. It requires Xvfb, xdotool, xclip,
ImageMagick's import, Python 3 and Tesseract.

```sh
KITILIX=/absolute/path/to/kitilix \
CASTY_HEADLESS_SHELL=/absolute/path/to/chrome-headless-shell \
scripts/e2e/html-chrome-x11.sh
```

The smoke test checks the top tabs, editing and mouse confirmation/cancellation
of a prefilled prompt, switching tabs through their visible strip, address
editing, Back, adding/listing bookmarks, the Settings menu, resizing and page hit testing. It does not establish a general
performance win or certify remote tmux, bcon, macOS, or every browser feature.
The UI is captured separately when its state changes rather than with every
web frame. More advanced graphical widgets and long-dialog layout can be
refined after hands-on testing.

// Read-only checks. Use the same browser lookup and negotiated terminal state as startup.
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { findChrome } from './chrome.js';
import { loadConfig } from './config.js';
import * as kitty from './kitty.js';
import { stripControls } from './terminal-text.js';

function chromeVersion(bin) {
  // Playwright directory names contain a build number, not the Chrome version.
  const result = spawnSync(bin, ['--version'], {
    encoding: 'utf8', timeout: 2000, killSignal: 'SIGKILL', maxBuffer: 4096,
  });
  if (result.status !== 0) return 'unknown';
  return result.stdout.match(/\b\d+\.\d+\.\d+\.\d+\b/)?.[0] ?? 'unknown';
}

function tmuxOption(name, server = false) {
  const args = server ? ['-sv'] : ['-Av', ...(process.env.TMUX_PANE ? ['-t', process.env.TMUX_PANE] : [])];
  const result = spawnSync('tmux', ['show-options', ...args, name], { encoding: 'utf8', timeout: 1000 });
  return result.status === 0 ? result.stdout.trim() || 'unknown' : 'unknown';
}

export function doctor({ term, keyboardFlags, scheme, headlessShellPath, inlineConfirmed }) {
  const env = process.env;
  const config = loadConfig();
  let status = 0;
  function report(label, value, failed = false) {
    if (failed) status = 1;
    console.log(label.padEnd(19) + stripControls(value));
  }
  report('Node.js', process.version);
  try {
    const bin = findChrome(headlessShellPath);
    report('Headless shell', bin ?? 'Not installed. Run casty to install it automatically.');
    if (bin && !headlessShellPath) {
      report('Installed Chrome', chromeVersion(bin));
      // The installer touches this stamp only after a successful check.
      let checked = 'unknown';
      try { checked = statSync(join(homedir(), '.casty', '.update-check')).mtime.toISOString(); } catch {}
      report('Last update check', checked);
    }
  } catch (err) {
    report('Headless shell', err.message + ' Check --headless-shell or headlessShellPath.', true);
  }
  const ssh = kitty.terminalContext === 'ssh';
  const mux = [kitty.tmux && 'tmux', env.ZELLIJ && 'Zellij', env.HERDR_PANE_ID && 'Herdr'].filter(Boolean);
  report('Terminal', env.TERM_PROGRAM || env.TERM || 'unknown');
  report('Multiplexer', mux.join(', ') || 'none detected');
  report('Image reader', ssh ? 'remote (SSH)' : 'local');
  if (!term) {
    report('Terminal probes', 'Skipped. Run casty doctor with stdin and stdout attached to a terminal.', true);
    return status;
  }

  report('Geometry', `${term.cols}x${term.rows} cells, ${term.cellWidth}x${term.cellHeight} px (${term.sizeSource}), zoom ${term.zoom}x`);
  report('Color scheme', scheme ? `${scheme} (${config.appearance === 'auto' ? 'terminal' : 'configured'})` : 'unknown (light tabs, browser default)');
  report('Kitty keyboard', keyboardFlags ? `flags ${keyboardFlags}` : 'legacy input');
  if (kitty.tmux && env.TMUX) {
    const pass = tmuxOption('allow-passthrough');
    const keys = tmuxOption('extended-keys', true);
    report('tmux passthrough', pass === 'off' ? 'off. Add set -g allow-passthrough on to ~/.tmux.conf.' : pass, pass === 'off');
    report('tmux extended keys', keys === 'off' ? 'off. Add set -s extended-keys on to ~/.tmux.conf for modified Enter.' : keys);
  }
  if (!(keyboardFlags & 2)) {
    report('Key releases', kitty.tmux ? 'Unavailable. Run outside tmux for held keys.' :
      /wezterm/i.test(env.TERM_PROGRAM || '') ? 'Unavailable. Set enable_kitty_keyboard = true in ~/.wezterm.lua.' :
      'Unavailable. Use a terminal with Kitty keyboard event reporting for held keys.');
  }
  try {
    kitty.finishTransportProbe();
    const confirmed = kitty.transport === 'inline' ? inlineConfirmed : kitty.transportConfirmed;
    report('Image transfer', kitty.transport + (confirmed ? ' (confirmed)' : ' (unconfirmed)'));
    const automatic = kitty.configuredLayer === 'auto';
    let detail = '';
    if (automatic && kitty.imageLayer === 'background') {
      detail = kitty.deferPageIme(config.language)
        ? ' at the page caret after CJK input, normal otherwise'
        : ' at the page caret, normal otherwise';
    }
    report('Page image layer', kitty.imageLayer + (automatic ? ' (automatic)' : ' (configured)') + detail);
    report('Capture format', kitty.selectCaptureFormat(config.format));
    if (!confirmed && inlineConfirmed) report('Tip', 'Try CASTY_TRANSPORT=inline casty if images are missing.');
  } catch (err) {
    report('Image transfer', err.message, true);
  }
  report('Kitty graphics', inlineConfirmed || kitty.transportConfirmed ? 'confirmed' :
    kitty.tmux ? 'No confirmation. Check allow-passthrough and test outside tmux.' :
    'No confirmation. Check that the terminal supports Kitty graphics.');
  return status;
}

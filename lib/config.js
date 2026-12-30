// Configuration
// Customizable via ~/.casty/config.json (falls back to defaults)

import { settingError } from './pages/validation.js';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// Safely load and parse a JSON file (returns fallback on parse error or missing file)
export function loadJsonFile(filePath, fallback) {
  try { return JSON.parse(readFileSync(filePath, 'utf8')); }
  catch { return fallback; }
}

export const configPath = join(homedir(), '.casty', 'config.json');

// Detect system locale (e.g. "en-US", "ja", "zh-CN")
function detectLocale() {
  // Environment variables first (Intl may lack ICU data and return en-US)
  const env = process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || '';
  const m = env.match(/^([a-z]{2,3})(?![a-z])(?:[_-]([A-Z]{2}))?/);
  if (m) return m[2] ? `${m[1]}-${m[2]}` : m[1];
  try {
    // V8 maps C and POSIX to en-US. Let Intl canonicalize other tags.
    if (globalThis.navigator?.language === 'en-US') return 'en-US';
    const locale = Intl.DateTimeFormat().resolvedOptions().locale;
    if (locale) return locale;
  } catch {}
  return 'en-US';
}

// These multiplexers read images locally and handle their own client links.
const localImageReaders = ['HERDR_PANE_ID', 'ZELLIJ'];

// Evaluate in the terminal process. Windows sharing a Chrome host can have
// different SSH environments.
export function transferContext(platform = process.platform, env = process.env) {
  const local = platform === 'darwin' ? 'mac-shm' : platform === 'linux' ? 'linux' : 'local';
  if (localImageReaders.some(key => env[key])) return local;
  if (env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY) return 'ssh';
  // A shell in an existing pane predates the SSH attach. tmux normally
  // refreshes SSH_CONNECTION in the session environment on each attach.
  if (env.TMUX && env.TMUX_PANE) {
    const result = spawnSync('tmux', ['show-environment', '-t', env.TMUX_PANE, 'SSH_CONNECTION'],
      { env, encoding: 'utf8', timeout: 1000 });
    if (result.status === 0 && /^SSH_CONNECTION=.+/.test(result.stdout)) return 'ssh';
  }
  return local;
}

export const DEFAULTS = {
  mouseMode: 1003,
  scrollStep: 'auto', // 'auto' | 'line' (one terminal row per wheel report) | 'notch' (100 px)
  headlessShellPath: '', // Explicit external headless shell; empty uses the managed download
  homeUrl: 'https://github.com/sanohiro/casty',
  searchUrl: 'https://www.google.com/search?q=',
  pdfPaper: 'a4',    // 'a4' | 'letter', for /pdf unless the page sets its own size
  transport: 'auto', // 'auto' | 'file' | 'shm' | 'inline'
  imageLayer: 'normal', // 'auto' | 'background' | 'normal' | 'native'
  format: 'auto',    // 'auto' | 'png' | 'jpeg'
  appearance: 'auto',
  adaptiveResolution: true,
  minimizeBackgroundTabs: false,
  media: false,      // Enable camera/mic via ffmpeg for WebRTC (requires ffmpeg)
  language: detectLocale(), // System locale (override: "en-US", "ja", etc.)
};

let _cache = null;

export function loadConfig() {
  if (_cache) return _cache;
  const raw = loadJsonFile(configPath, {});
  _cache = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {};
  for (const [key, fallback] of Object.entries(DEFAULTS)) {
    let value = _cache[key];
    if (key === 'mouseMode' && typeof value === 'string') value = Number(value);
    _cache[key] = settingError(key, value) ? fallback : value;
  }
  for (const key of ['videoDevice', 'audioDevice']) {
    const value = _cache[key];
    if (typeof value === 'string' || Number.isInteger(value)) continue;
    if (key === 'videoDevice' && value && (typeof value.idx === 'string' || Number.isInteger(value.idx)) &&
        (value.fps == null || Number.isFinite(value.fps))) continue;
    delete _cache[key];
  }
  const override = process.env.CASTY_ADAPTIVE_RESOLUTION;
  if (override === '0' || override === '1') _cache.adaptiveResolution = override === '1';
  const layer = process.env.CASTY_IMAGE_LAYER;
  if (layer && !settingError('imageLayer', layer)) _cache.imageLayer = layer;
  return _cache;
}

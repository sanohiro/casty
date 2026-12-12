// Configuration
// Customizable via ~/.casty/config.json (falls back to defaults)

import { settingError } from './pages/validation.js';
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
  const m = env.match(/^([a-z]{2})(?:[_-]([A-Z]{2}))?/);
  if (m) return m[2] ? `${m[1]}-${m[2]}` : m[1];
  // Fallback to Intl API
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale;
    if (locale) return locale;
  } catch {}
  return 'en-US';
}

export const DEFAULTS = {
  mouseMode: 1003,
  scrollStep: 'auto', // 'auto' | 'line' (one terminal row per wheel report) | 'notch' (100 px)
  headlessShellPath: '', // Explicit external headless shell; empty uses the managed download
  homeUrl: 'https://github.com/sanohiro/casty',
  searchUrl: 'https://www.google.com/search?q=',
  transport: 'auto', // 'auto' | 'file' | 'inline'
  format: 'auto',    // 'auto' | 'png' | 'jpeg'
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
  return _cache;
}

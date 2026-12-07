// Key binding configuration
// Customizable via ~/.casty/keys.json
// Only defines actions casty intercepts; everything else passes through to Chrome.

import { homedir } from 'node:os';
import { join } from 'node:path';
import { loadJsonFile } from './config.js';

const configPath = join(homedir(), '.casty', 'keys.json');

// Default key bindings
// Key names: "ctrl+c", "alt+left", "f5", "ctrl+shift+r", etc.
const DEFAULTS = {
  'ctrl+q':      'quit',
  'alt+left':    'back',
  'alt+right':   'forward',
  'alt+l':       'url_bar',
  'alt+c':       'copy',
  'ctrl+v':      'paste',
  'alt+f':       'hints',
};

const MOD_ORDER = ['ctrl', 'alt', 'shift', 'meta'];

// "Ctrl+Q" / "shift+ctrl+r" → canonical "ctrl+q" / "ctrl+shift+r" (toKeyName order)
export function normalizeKeyName(name) {
  const parts = name.toLowerCase().split('+').map(p => p.trim());
  const key = parts.pop();
  const mods = MOD_ORDER.filter(m => parts.includes(m));
  return [...mods, key].join('+');
}

// Load bindings (falls back to defaults)
export function loadKeyBindings() {
  const user = loadJsonFile(configPath, {});
  const bindings = { ...DEFAULTS };
  if (user && typeof user === 'object' && !Array.isArray(user)) {
    for (const [name, action] of Object.entries(user)) {
      if (typeof action === 'string') bindings[normalizeKeyName(name)] = action;
    }
  }
  return bindings;
}

// Build a human-readable key name from parsed input
// { key: 'ArrowLeft', modifiers: 1 } → "alt+left"
// { key: 'r', modifiers: 2 }        → "ctrl+r"
// { key: 'F5', modifiers: 0 }       → "f5"
export function toKeyName(info) {
  const parts = [];
  if (info.modifiers & 2) parts.push('ctrl');
  if (info.modifiers & 1) parts.push('alt');
  if (info.modifiers & 8) parts.push('shift');
  if (info.modifiers & 4) parts.push('meta');

  // Normalize key name
  const k = info.key;
  const normalized =
    k === 'ArrowUp'    ? 'up' :
    k === 'ArrowDown'  ? 'down' :
    k === 'ArrowLeft'  ? 'left' :
    k === 'ArrowRight' ? 'right' :
    k === ' '          ? 'space' :
    k.toLowerCase();

  parts.push(normalized);
  return parts.join('+');
}

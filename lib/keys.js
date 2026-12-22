// Key binding configuration
// Customizable via ~/.casty/keys.json
// Only defines actions casty intercepts; everything else passes through to Chrome.

import { diagnostic } from './terminal-text.js';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { loadJsonFile } from './config.js';

const configPath = join(homedir(), '.casty', 'keys.json');

// Default key bindings
// Key names: "ctrl+c", "alt+left", "f5", "ctrl+shift+r", etc.
const DEFAULTS = {
  'ctrl+q':      'quit',
  'ctrl+c':      'quit',
  'alt+left':    'back',
  'alt+right':   'forward',
  'ctrl+t':      'tab_new',
  'ctrl+w':      'tab_close',
  'alt+up':      'tab_previous',
  'alt+down':    'tab_next',
  'ctrl+pageup': 'tab_previous',
  'ctrl+pagedown': 'tab_next',
  'alt+l':       'url_bar',
  'alt+c':       'copy',
  'ctrl+v':      'paste',
  'alt+f':       'hints',
  'alt+s':       'search',
};

const ACTIONS = new Set([...Object.values(DEFAULTS), 'home', 'reload', 'zoom_in', 'zoom_out', 'zoom_reset']);
const MOD_ORDER = ['ctrl', 'alt', 'shift', 'meta'];

// "Ctrl+Q" / "shift+ctrl+r" → canonical "ctrl+q" / "ctrl+shift+r" (toKeyName order).
// null for an unknown modifier ("cmd+left" must not become plain "left")
export function normalizeKeyName(name) {
  const input = name.trim().toLowerCase();
  const plus = input === '+' || /\+\s*\+$/.test(input);
  const parts = (plus ? input.slice(0, -1) : input).split('+').map(p => p.trim());
  const last = parts.pop();
  const key = plus ? '+' : last;
  if (!key) return null;
  if (plus && !parts.includes('shift')) parts.push('shift');
  if (parts.some(p => !MOD_ORDER.includes(p))) return null;
  const mods = MOD_ORDER.filter(m => parts.includes(m));
  return [...mods, key].join('+');
}

// Load bindings (falls back to defaults)
export function loadKeyBindings() {
  const user = loadJsonFile(configPath, {});
  const bindings = Object.assign(Object.create(null), DEFAULTS);
  if (user && typeof user === 'object' && !Array.isArray(user)) {
    for (const [name, action] of Object.entries(user)) {
      const key = normalizeKeyName(name);
      if (key && (action === '' || action === 'none')) bindings[key] = '';
      else if (key && ACTIONS.has(action)) bindings[key] = action;
      else if (key && typeof action === 'string') {
        delete bindings[key];
        diagnostic(`casty: keys.json: unknown action "${action}"`);
      }
      else if (key) diagnostic(`casty: keys.json: expected a string action for "${name}"`);
      else diagnostic(`casty: keys.json: unknown modifier in "${name}"`);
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

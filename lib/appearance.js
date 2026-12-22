// Prefer explicit terminal reports over an inferred background. OSC 11
// channels use one to four hexadecimal digits, sometimes zero-padded.
export const themeQuery = '\x1b[?996n\x1b]11;?\x1b\\';

export function reportedScheme(text) {
  const mode = /\x1b\[\?997;([12])n/.exec(text);
  return mode && (mode[1] === '1' ? 'dark' : 'light');
}

export function backgroundScheme(text) {
  const rgb = /\x1b\]11;rgb:([\da-f]{1,4})\/([\da-f]{1,4})\/([\da-f]{1,4})(?:\x07|\x1b\\)/i.exec(text);
  if (!rgb) return null;
  const [r, g, b] = rgb.slice(1).map(x => parseInt(x, 16) / (16 ** x.length - 1));
  return .299 * r + .587 * g + .114 * b < .5 ? 'dark' : 'light';
}

export function applyScheme(client, value) {
  return client.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value }],
  });
}

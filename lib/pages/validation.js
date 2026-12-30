// Shared by the management forms and the process that writes the files.
export const internalAddress = url => /^casty:\/\/(settings|bookmarks)\/?$/i.exec(url)?.[1].toLowerCase();
const controls = /[\u0000-\u001f\u007f-\u009f]/;

function protocol(url) {
  try {
    const scheme = new URL(url).protocol;
    if (['http:', 'https:'].includes(scheme) && !/^https?:\/\//i.test(url)) return '';
    return scheme;
  } catch { return ''; }
}

export function addressError(value) {
  if (typeof value !== 'string' || !value.trim() || controls.test(value)) return 'Enter a single-line address.';
  if (internalAddress(value) || ['http:', 'https:', 'file:', 'about:'].includes(protocol(value))) return '';
  return 'Enter a web, file, about, or built-in address.';
}

export function nameError(name) {
  return typeof name === 'string' && name.trim() && !controls.test(name) ? '' : 'Enter a bookmark name on one line.';
}

export function settingError(key, value) {
  if (typeof value === 'string' && controls.test(value)) return 'Use a single line of text.';
  switch (key) {
    case 'homeUrl': return addressError(value);
    case 'searchUrl': return typeof value === 'string' && ['http:', 'https:'].includes(protocol(value)) ? '' : 'Enter an HTTP or HTTPS search URL.';
    case 'language':
      try { if (typeof value === 'string' && Intl.getCanonicalLocales(value).length === 1) return ''; } catch {}
      return 'Enter a language tag such as en-US or ja-JP.';
    case 'headlessShellPath': return typeof value === 'string' ? '' : 'Enter a file path.';
    case 'appearance': return ['auto', 'light', 'dark'].includes(value) ? '' : 'Invalid page appearance.';
    case 'minimizeBackgroundTabs': return typeof value === 'boolean' ? '' : 'Invalid background tab setting.';
    case 'adaptiveResolution': return typeof value === 'boolean' ? '' : 'Invalid adaptive resolution setting.';
    case 'media': return typeof value === 'boolean' ? '' : 'Invalid media setting.';
    case 'mouseMode': return [1002, 1003].includes(value) ? '' : 'Invalid mouse mode.';
    case 'pdfPaper': return ['a4', 'letter'].includes(value) ? '' : 'Invalid paper size.';
    case 'scrollStep': return ['auto', 'line', 'notch'].includes(value) ? '' : 'Invalid scroll step.';
    case 'transport': return ['auto', 'inline', 'file', 'shm'].includes(value) ? '' : 'Invalid image transfer mode.';
    case 'imageLayer': return ['auto', 'background', 'normal', 'native'].includes(value) ? '' : 'Invalid page image layer.';
    case 'format': return ['auto', 'png', 'jpeg'].includes(value) ? '' : 'Invalid capture format.';
    default: return 'Unknown setting.';
  }
}

// Bookmarks
// Reads ~/.casty/bookmarks.json, searchable via /b in the address bar

import { homedir } from 'node:os';
import { join } from 'node:path';
import { loadJsonFile } from './config.js';

export const bookmarkPath = join(homedir(), '.casty', 'bookmarks.json');

function bookmarkEntry(data, id) {
  const entry = Array.isArray(data) ? data[id] : { name: id, url: data[id] };
  return typeof entry?.name === 'string' && typeof entry?.url === 'string' && entry.name && entry.url
    ? entry : null;
}

// Edits carry the original string key, including array indices.
export function bookmarkById(data, id) {
  return typeof id === 'string' && Object.hasOwn(data, id) ? bookmarkEntry(data, id) : null;
}

export function hasBookmarkUrl(data, url) {
  for (const id of bookmarkIds(data)) {
    if (bookmarkEntry(data, id)?.url.trim() === url) return true;
  }
  return false;
}

// Arrays have numeric positions. Legacy name-to-URL maps use own key order.
function bookmarkIds(data) {
  return Array.isArray(data) ? data.keys() : Object.keys(data);
}

// Keep the original string id so edits preserve malformed siblings.
export function bookmarkPageEntries(data) {
  const rows = [];
  for (const id of bookmarkIds(data)) {
    const entry = bookmarkEntry(data, id);
    if (entry) rows.push({ id: String(id), name: entry.name, url: entry.url.trim() });
  }
  return rows;
}

function* matchingBookmarks(query) {
  const data = loadJsonFile(bookmarkPath, []);
  if (!data || typeof data !== 'object') return;
  const q = query ? query.toLowerCase() : '';
  for (const id of bookmarkIds(data)) {
    const entry = bookmarkEntry(data, id);
    if (!entry) continue;
    const url = entry.url.trim();
    if (!url || /^javascript:|[\p{Cc}]/iu.test(url)) continue;
    if (!q || entry.name.toLowerCase().includes(q) || url.toLowerCase().includes(q)) {
      yield { ...entry, url };
    }
  }
}

// The address bar opens only the first match.
export function findBookmarkUrl(query) {
  return matchingBookmarks(query).next().value?.url ?? null;
}

// Search bookmarks by query (case-insensitive partial match on name/URL)
export function searchBookmarks(query) {
  return [...matchingBookmarks(query)];
}

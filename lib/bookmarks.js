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

// Retain the original key or array index so edits also preserve malformed siblings.
export function bookmarkRows(data) {
  if (!data || typeof data !== 'object') return [];
  return Object.keys(data).flatMap(id => {
    const entry = bookmarkEntry(data, id);
    return entry ? [{ id, entry }] : [];
  });
}

// Array indices can be visited lazily. Legacy name-to-URL maps use own key order.
function* matchingBookmarks(query) {
  const data = loadJsonFile(bookmarkPath, []);
  if (!data || typeof data !== 'object') return;
  const q = query ? query.toLowerCase() : '';
  for (const id of Array.isArray(data) ? data.keys() : Object.keys(data)) {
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

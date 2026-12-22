// Bookmarks
// Reads ~/.casty/bookmarks.json, searchable via /b in the address bar

import { homedir } from 'node:os';
import { join } from 'node:path';
import { loadJsonFile } from './config.js';

export const bookmarkPath = join(homedir(), '.casty', 'bookmarks.json');

// Retain the original key or array index so edits also preserve malformed siblings.
export function bookmarkRows(data) {
  if (!data || typeof data !== 'object') return [];
  return Object.entries(data).flatMap(([id, item]) => {
    const entry = Array.isArray(data) ? item : { name: id, url: item };
    return typeof entry?.name === 'string' && typeof entry?.url === 'string' && entry.name && entry.url
      ? [{ id, entry }] : [];
  });
}

export function loadBookmarks() {
  return bookmarkRows(loadJsonFile(bookmarkPath, [])).map(({ entry }) => ({ ...entry, url: entry.url.trim() }))
    .filter(({ url }) => url && !/^javascript:|[\p{Cc}]/iu.test(url));
}

// Search bookmarks by query (case-insensitive partial match on name/URL)
export function searchBookmarks(query) {
  const bookmarks = loadBookmarks();
  if (!query) return bookmarks;
  const q = query.toLowerCase();
  return bookmarks.filter(b =>
    b.name.toLowerCase().includes(q) || b.url.toLowerCase().includes(q)
  );
}

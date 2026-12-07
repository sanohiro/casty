// Bookmarks
// Reads ~/.casty/bookmarks.json, searchable via /b in the address bar

import { homedir } from 'node:os';
import { join } from 'node:path';
import { loadJsonFile } from './config.js';

const bookmarkPath = join(homedir(), '.casty', 'bookmarks.json');

// Load bookmarks (normalized to [{ name, url }, ...])
export function loadBookmarks() {
  const data = loadJsonFile(bookmarkPath, []);
  const entries = Array.isArray(data) ? data
    // { "name": "url", ... } object format
    : data && typeof data === 'object' ? Object.entries(data).map(([name, url]) => ({ name, url }))
    : [];
  // Ignore malformed entries instead of failing the search
  return entries.filter(e => typeof e?.name === 'string' && typeof e?.url === 'string' && e.name && e.url);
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

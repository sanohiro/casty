// Serve the built-in pages only when opened, on a private loopback URL for this run.
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { terminalContext } from './kitty.js';
import { internalAddress } from './pages/validation.js';
import { readPage, savePage } from './page-data.js';

const assets = new Map([
  ['bookmarks', ['bookmarks.html', 'text/html']],
  ['settings', ['settings.html', 'text/html']],
  ['page.css', ['page.css', 'text/css']],
  ['page.js', ['page.js', 'text/javascript']],
  ['validation.js', ['validation.js', 'text/javascript']],
]);

const contents = new Map();
const actions = new Set([
  'settings', 'bookmarks', 'clear-cache', 'clear-site', 'recent-sites', 'cookie-sites', 'clear-cookies', 'open-bookmark',
]);

// Keep cookie names, paths and values out of the HTML page. Chrome uses a
// leading dot for shared domain cookies, even on the same host.
function cookieSites(cookies) {
  const counts = new Map();
  for (const { domain } of cookies) counts.set(domain, (counts.get(domain) || 0) + 1);
  const host = domain => domain.replace(/^\./, '');
  return Array.from(counts, ([domain, count]) => ({ domain, count })).sort((a, b) =>
    host(a.domain).localeCompare(host(b.domain)) || a.domain.length - b.domain.length);
}

export function createInternalPages({
  clearCache, getSettingsClient, recentSites, openBookmark, save = savePage, getSettings = () => readPage('settings'),
}) {
  const prefix = '/' + randomBytes(24).toString('hex') + '/';
  let server, starting, origin, closed = false;

  async function clearCookies(client, domain, count) {
    // clearDataForOrigin leaves cookies partitioned under another top-level
    // site. Use Chrome's exact cookie keys for both ways of selecting a host.
    const { cookies } = await client.send('Storage.getCookies');
    const matches = cookies.filter(cookie => cookie.domain === domain);
    if (count !== undefined && matches.length !== count)
      return 'Cookies changed. Refresh the list and try again.';
    if (matches.some(cookie => cookie.partitionKeyOpaque))
      return 'Chrome cannot identify all cookie partitions for this domain.';
    if (client !== getSettingsClient()) return 'Select Settings and try again.';
    for (const { name, domain, path, partitionKey } of matches)
      await client.send('Network.deleteCookies', { name, domain, path, partitionKey });
  }

  async function handle(req, res) {
    function send(status, type, body) {
      res.writeHead(status, {
        'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
        'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin',
      });
      res.end(body);
    }
    if ('http://' + req.headers.host !== origin || !req.url.startsWith(prefix)) return send(404, 'text/plain', 'Not found');
    const route = req.url.slice(prefix.length);
    const asset = assets.get(route);
    if (asset && req.method === 'GET') {
      const [file, type] = asset;
      if (!contents.has(file)) contents.set(file, readFileSync(new URL('./pages/' + file, import.meta.url)));
      return send(200, type, contents.get(file));
    }
    if (req.method === 'GET' && (route === 'api/settings' || route === 'api/settings?cached')) {
      const snapshot = await getSettings(route.endsWith('?cached'));
      return send(snapshot.status || 200, 'application/json', JSON.stringify({ ...snapshot, transferContext: terminalContext }));
    }
    const kind = route.slice(4);
    if (!route.startsWith('api/') || !actions.has(kind)) {
      return send(404, 'text/plain', 'Not found');
    }
    const json = (code, body) => send(code, 'application/json', JSON.stringify(body));
    if (req.method === 'GET' && kind === 'bookmarks') return json(200, readPage(kind));
    if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' });
    if (req.headers.origin !== origin || !/^application\/json(?:\s*;\s*charset=["']?utf-8["']?)?$/i.test(req.headers['content-type'] || '')) {
      return json(403, { error: 'Request not allowed.' });
    }
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > 65536) {
        res.setHeader('Connection', 'close');
        return json(413, { error: 'The entry is too large.' });
      }
      chunks.push(chunk);
    }
    let edit;
    try { edit = JSON.parse(Buffer.concat(chunks).toString()); }
    catch { return json(400, { error: 'Invalid JSON.' }); }
    if (kind === 'recent-sites') {
      try { return json(200, recentSites()); }
      catch { return json(409, { error: 'Select Settings and try again.' }); }
    }
    if (kind === 'clear-site') {
      // Require exactly the canonical origin shown in the confirmation.
      const site = edit?.origin;
      if (typeof site !== 'string' || !/^https?:\/\//.test(site) || !URL.canParse(site) ||
          new URL(site).origin !== site || typeof edit.cookies !== 'boolean' ||
          typeof edit.storage !== 'boolean' || !(edit.storage || edit.cookies))
        return json(400, { error: 'Invalid site data request.' });
      const { hostname } = new URL(site);
      if (edit.cookies && hostname.startsWith('.')) return json(400, { error: 'Enter a host without a leading dot.' });
      try {
        const client = getSettingsClient();
        if (edit.cookies) {
          const error = await clearCookies(client, hostname);
          if (error) return json(409, { error });
        }
        if (edit.storage) await client.send('Storage.clearDataForOrigin', {
          origin: site, storageTypes: 'local_storage,indexeddb,cache_storage,service_workers,file_systems',
        });
      } catch { return json(500, { error: 'Could not clear all selected data. Check the site and try again.' }); }
      return json(200, {});
    }
    if (kind === 'cookie-sites' || kind === 'clear-cookies') {
      const remove = kind === 'clear-cookies';
      if (remove && (typeof edit?.domain !== 'string' || !edit.domain || !Number.isSafeInteger(edit.count) || edit.count < 1))
        return json(400, { error: 'Invalid cookie selection.' });
      try {
        const client = getSettingsClient();
        if (remove) {
          const error = await clearCookies(client, edit.domain, edit.count);
          if (error) return json(409, { error });
        }
        const { cookies } = await client.send('Storage.getCookies');
        if (client !== getSettingsClient()) return json(409, { error: 'Select Settings and refresh the list.' });
        return json(200, cookieSites(cookies));
      } catch { return json(500, { error: 'Could not access cookies. Select Settings and refresh the list.' }); }
    }
    if (kind === 'clear-cache') {
      await clearCache();
      return json(200, {});
    }
    if (kind === 'open-bookmark') {
      const { version, entries } = readPage('bookmarks');
      const entry = entries.find(item => item.id === edit?.id);
      if (edit?.version !== version || !entry) return json(409, { error: 'Bookmarks changed. Reload the page.' });
      if (!/^(file:|about:|data:)/i.test(entry.url)) return json(400, { error: 'Unsupported bookmark address.' });
      if (typeof edit.requestId !== 'string' || !edit.requestId) return json(400, { error: 'Missing bookmark request.' });
      if (!await openBookmark(entry.url, edit.requestId)) return json(409, { error: 'Select this tab and open the bookmark again.' });
      return json(200, {});
    }
    return json(200, await save(kind, edit));
  }

  function start() {
    if (closed) throw new Error('Internal pages closed');
    if (!starting) {
      server = createServer((req, res) => {
        handle(req, res).catch(err => {
          if (res.headersSent || res.destroyed) return;
          res.writeHead(err.status || 500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ field: err.field, error: err.status ? err.message : 'The operation failed. Check file permissions and try again.' }));
        });
      });
      starting = new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          server.removeListener('error', reject);
          if (closed) {
            server.close();
            return reject(new Error('Internal pages closed'));
          }
          server.on('error', () => { server.close(); starting = origin = null; });
          origin = 'http://127.0.0.1:' + server.address().port;
          server.unref();
          resolve();
        });
      }).catch(err => { starting = null; throw err; });
    }
    return starting;
  }
  return {
    get settingsUrl() { return origin && origin + prefix + 'settings'; },
    async resolve(url) {
      const page = internalAddress(url);
      if (!page) return url;
      await start();
      return origin + prefix + page;
    },
    display(url) {
      if (origin && url.startsWith(origin + prefix)) {
        const path = url.slice((origin + prefix).length).split(/[?#]/, 1)[0];
        if (path === 'bookmarks' || path === 'settings') return 'casty://' + path;
      }
      return url;
    },
    close() {
      closed = true;
      if (server?.listening) {
        server.close();
        server.closeAllConnections();
      }
    },
  };
}

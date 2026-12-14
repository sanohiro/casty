// Editors replace files with rename, so watch directory entries rather than file inodes.
import { lstatSync, readlinkSync, watch } from 'node:fs';
import { basename, dirname, join, parse, resolve, sep } from 'node:path';

export function watchConfig(path, changed, reportError) {
  let watchers = [], pending, closed = false, retry, retryDelay = 1000, reported = null, stable;
  // Failed watches are retried, backing off while the failure persists
  function retryLater(err, quiet = false) {
    if (closed || retry) return;
    // Report a lasting failure once, not on every retry
    const key = err.code ?? err.message;
    if (!quiet && reported !== key) {
      reportError(err);
      reported = key;
    }
    retry = setTimeout(() => {
      retry = null;
      schedule(); // Also picks up an edit made while unwatched
    }, retryDelay).unref();
    retryDelay = Math.min(retryDelay * 2, 60_000);
  }
  function schedule() {
    if (closed || pending) return;
    pending = setImmediate(() => {
      pending = null;
      subscribe();
      changed();
    });
  }
  function subscribe() {
    const entries = new Map();
    function track(entry) {
      const dir = dirname(entry);
      if (!entries.has(dir)) entries.set(dir, new Set());
      entries.get(dir).add(basename(entry));
    }
    // Follow links in the filename or its parent directories. A missing
    // component can still be observed from its nearest existing parent.
    let file = resolve(path);
    for (let links = 0; links <= 40; links++) {
      let dir = parse(file).root;
      const parts = file.slice(dir.length).split(sep);
      let next;
      for (const [i, name] of parts.entries()) {
        const entry = join(dir, name);
        let stat;
        try { stat = lstatSync(entry, { throwIfNoEntry: false }); }
        catch (err) { retryLater(err); break; }
        if (!stat || stat.isSymbolicLink() || i === parts.length - 1) track(entry);
        if (!stat) break;
        if (stat.isSymbolicLink()) {
          try { next = resolve(dir, readlinkSync(entry), ...parts.slice(i + 1)); }
          catch (err) { if (err.code === 'ENOENT' || err.code === 'EINVAL') schedule(); else reportError(err); }
          break;
        }
        if (i === parts.length - 1 && dir !== dirname(dir)) track(dir);
        dir = entry;
      }
      if (!next) break;
      file = next;
    }
    const previous = watchers;
    watchers = [];
    for (const [dir, names] of entries) {
      try {
        const watcher = watch(dir, { persistent: false }, (_event, name) => {
          if (!name || names.has(name)) {
            retryDelay = 1000;
            reported = null;
            schedule();
          }
        });
        // A removed directory is then watched from its parent
        watcher.on('error', err => { watcher.close(); retryLater(err); });
        watchers.push(watcher);
      } catch (err) {
        // A directory removed since lstat is watched from its parent next time
        retryLater(err, err.code === 'ENOENT');
      }
    }
    for (const watcher of previous) watcher.close();
    // A watch that stays healthy for a minute has recovered: report the
    // failure again if it ever returns
    clearTimeout(stable);
    if (!retry) stable = setTimeout(() => {
      if (!retry) { reported = null; retryDelay = 1000; }
    }, 60_000).unref();
  }
  subscribe();
  return () => {
    closed = true;
    clearImmediate(pending);
    clearTimeout(retry);
    clearTimeout(stable);
    for (const watcher of watchers) watcher.close();
  };
}

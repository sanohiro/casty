// Editors replace files with rename, so watch directory entries rather than file inodes.
import { lstatSync, readlinkSync, stat, statSync, watch } from 'node:fs';
import { basename, dirname, join, parse, resolve, sep } from 'node:path';

function version(file) {
  return [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join(':');
}

export function watchConfig(path, changed, reportError) {
  let watchers = new Map(), pending, closed = false, retry, retryDelay = 1000, reported = null, stable;
  let baseline, checking = false;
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
          catch (err) { if (err.code === 'ENOENT' || err.code === 'EINVAL') schedule(); else retryLater(err); }
          break;
        }
        if (i === parts.length - 1 && dir !== dirname(dir)) track(dir);
        dir = entry;
      }
      if (!next) break;
      file = next;
    }
    const previous = watchers;
    watchers = new Map();
    for (const [dir, names] of entries) {
      try {
        // A replacement directory can have the same path but a different inode.
        const { dev, ino } = lstatSync(dir, { bigint: true });
        const old = previous.get(dir);
        if (old && old.dev === dev && old.ino === ino) {
          old.names = names;
          previous.delete(dir);
          watchers.set(dir, old);
          continue;
        }
        const entry = { names, dev, ino };
        const watcher = entry.watcher = watch(dir, { persistent: false }, (_event, name) => {
          if (!name || entry.names.has(name)) schedule();
        });
        // A removed directory is then watched from its parent
        watcher.on('error', err => {
          watcher.close();
          if (watchers.get(dir) === entry) watchers.delete(dir);
          retryLater(err);
        });
        watchers.set(dir, entry);
      } catch (err) {
        // A directory removed since lstat is watched from its parent next time
        retryLater(err, err.code === 'ENOENT');
      }
    }
    for (const { watcher } of previous.values()) watcher.close();
    // Snapshot the resolved file before the caller reads it. An edit between
    // the read and the first asynchronous check must not become the baseline.
    try { baseline = version(statSync(path, { bigint: true })); }
    catch (err) { baseline = err.code; }
    // A watch that stays healthy for a minute has recovered: report the
    // failure again if it ever returns
    clearTimeout(stable);
    if (!retry) stable = setTimeout(() => {
      if (!retry) { reported = null; retryDelay = 1000; }
    }, 60_000).unref();
  }
  subscribe();
  // Directory notifications can be lost, especially just after subscribing.
  // Check only metadata while idle and ignore results from an older subscription.
  const poll = setInterval(() => {
    if (checking || pending) return;
    checking = true;
    const current = watchers;
    stat(path, { bigint: true }, (err, file) => {
      checking = false;
      if (closed || current !== watchers) return;
      if ((err ? err.code : version(file)) !== baseline) schedule();
    });
  }, 1000).unref();
  return () => {
    closed = true;
    clearInterval(poll);
    clearImmediate(pending);
    clearTimeout(retry);
    clearTimeout(stable);
    for (const { watcher } of watchers.values()) watcher.close();
  };
}

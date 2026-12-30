import { addressError, internalAddress, nameError, settingError } from './validation.js';

const $ = selector => document.querySelector(selector);
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  const cancel = event.target.closest?.('.inline-confirm')?.querySelector('[data-cancel-confirmation]') ||
    [...document.querySelectorAll('[data-cancel-confirmation]')].find(el => !el.closest('[hidden]')) || $('#cancel-edit');
  if (cancel && !cancel.disabled && !cancel.closest('[hidden], [inert]')) {
    event.preventDefault();
    cancel.click();
  }
});
function notice(message, error = false, reload = false) {
  const status = $('#status');
  status.dataset.error = String(error);
  status.textContent = message;
  if (reload) {
    const button = document.createElement('button');
    button.textContent = 'Reload page';
    button.onclick = () => location.reload();
    status.append(button);
  }
}
async function request(route, edit) {
  const options = edit === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(edit),
  };
  const response = await fetch('api/' + route, options);
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || 'Request failed.'),
    { field: data.field, status: response.status, revision: data.revision });
  return data;
}

// Keep validation beside the field and keep focus in the document.
function bindForm(form, button, inspect, save) {
  const fields = [...form.querySelectorAll('[name]')];
  const touched = new Set(), errors = new Map(), hints = new Map();
  let busy = false, stale = false;
  for (const field of fields) {
    const hint = document.createElement('small');
    hint.id = field.name + '-error';
    hint.className = 'field-error';
    hint.setAttribute('aria-live', 'polite');
    field.closest('label').append(hint);
    field.setAttribute('aria-describedby', [field.getAttribute('aria-describedby'), hint.id].filter(Boolean).join(' '));
    hints.set(field, hint);
  }
  function refresh() {
    const { dirty, invalid, blocked } = inspect();
    let valid = true;
    for (const field of fields) {
      const message = errors.get(field.name) || invalid[field.name] || '';
      if (message) valid = false;
      const visible = touched.has(field.name) ? message : '';
      if (hints.get(field).textContent !== visible) hints.get(field).textContent = visible;
      field.setAttribute('aria-invalid', String(!!visible));
      field.setCustomValidity(message);
    }
    button.disabled = busy || stale || blocked || !valid || !dirty;
  }
  function reset(showErrors = false) {
    touched.clear();
    if (showErrors) for (const field of fields) touched.add(field.name);
    errors.clear();
    refresh();
  }
  form.oninput = event => {
    touched.add(event.target.name);
    errors.delete(event.target.name);
    refresh();
  };
  form.addEventListener('focusout', event => { touched.add(event.target.name); refresh(); });
  form.onsubmit = async event => {
    event.preventDefault();
    refresh();
    if (button.disabled) return;
    busy = true;
    form.inert = true;
    refresh();
    try { if (await save() !== false) reset(); }
    catch (err) {
      if (err.field && form.elements.namedItem(err.field)) {
        touched.add(err.field);
        errors.set(err.field, err.message);
      } else {
        stale = err.status === 409;
        notice(err.message, true, stale);
      }
    } finally { busy = false; form.inert = false; refresh(); }
  };
  return { reset, refresh, clearError: name => errors.delete(name), touch: name => touched.add(name) };
}

function action(text, label, fn) {
  const button = document.createElement('button');
  button.textContent = text;
  button.setAttribute('aria-label', label);
  button.onclick = fn;
  return button;
}

async function bookmarks() {
  let state = await request('bookmarks'), selected, editTrigger, deleteId, writing = false;
  const form = $('#bookmark-form'), name = form.elements.namedItem('name'), url = form.elements.url;
  const filter = $('#filter');
  let rowsByEntry = new WeakMap();
  let stale = false;
  async function write(edit) {
    writing = true;
    $('#add').disabled = true;
    try {
      const updated = await request('bookmarks', { ...edit, version: state.version });
      // Keep unchanged rows attached. After a deletion even identical
      // bookmarks can have shifted array ids and a different edit trigger.
      for (let i = 0; i < updated.entries.length; i++) {
        const old = state.entries[i], entry = updated.entries[i];
        if (!old || (edit.action === 'delete' && old.id === edit.id)) break;
        if (old.id === entry.id && old.name === entry.name && old.url === entry.url)
          updated.entries[i] = old;
      }
      return updated;
    } catch (err) {
      if (err.status === 409) {
        stale = true;
        // Filtered-out rows still have enabled buttons. Rebuild them on demand.
        rowsByEntry = new WeakMap();
        for (const button of document.querySelectorAll('.row-actions button')) button.disabled = true;
      }
      throw err;
    } finally { writing = false; $('#add').disabled = stale; }
  }
  function inspect() {
    const title = name.value.trim(), address = url.value.trim();
    const invalid = { name: nameError(name.value), url: selected?.url === address ? '' : addressError(address) };
    if (state.uniqueNames && state.entries.some(entry => entry.name === title && entry !== selected)) {
      invalid.name = 'A bookmark with this name already exists.';
    }
    return { dirty: !selected || selected.name !== title || selected.url !== address, invalid };
  }
  const { reset } = bindForm(form, form.querySelector('.primary'), inspect, async () => {
    state = await write({ action: selected ? 'edit' : 'add',
      id: selected?.id, name: name.value.trim(), url: url.value.trim() });
    closeEditor();
    render();
    notice('Bookmark saved.');
  });
  function closeEditor(returnToTrigger = false) {
    form.hidden = true;
    selected = null;
    $('#add').hidden = false;
    (returnToTrigger && editTrigger?.isConnected ? editTrigger : $('#add')).focus();
    editTrigger = null;
  }
  function edit(entry, trigger) {
    if (writing || stale) return;
    editTrigger = trigger;
    selected = entry;
    $('#editor-title').textContent = entry ? 'Edit bookmark' : 'Add bookmark';
    name.value = entry?.name || '';
    url.value = entry?.url || '';
    $('#add').hidden = true;
    form.hidden = false;
    reset();
    name.focus();
  }
  async function remove(entry) {
    if (writing) return;
    const remaining = state.entries.filter(item => item !== entry);
    form.inert = true;
    try {
      state = await write({ action: 'delete', id: entry.id });
      if (selected === entry) closeEditor();
      else if (selected) selected = state.entries[remaining.indexOf(selected)];
      if (!form.hidden) reset(true);
      deleteId = null;
      render();
      if (form.hidden) filter.focus();
      notice('Bookmark deleted.');
    } catch (err) { notice(err.message, true, err.status === 409); }
    finally { form.inert = false; }
  }
  function render() {
    const query = filter.value.trim().toLowerCase();
    const rows = state.entries.filter(entry => {
      entry.search ??= entry.name.toLowerCase() + '\n' + entry.url.toLowerCase();
      return entry.search.includes(query);
    });
    $('#empty').textContent = state.entries.length ? 'No matching bookmarks.' : 'No bookmarks yet.';
    $('#empty').hidden = !!rows.length;
    const nodes = rows.map(entry => {
      const cached = rowsByEntry.get(entry);
      if (cached && cached.confirming === (entry.id === deleteId)) return cached.row;
      const row = document.createElement('li'), link = document.createElement('a');
      const title = document.createElement('strong'), address = document.createElement('span');
      title.textContent = entry.name;
      address.textContent = entry.url;
      address.className = 'address';
      link.className = 'bookmark';
      link.title = entry.url;
      link.append(title, address);
      const builtin = internalAddress(entry.url);
      if (builtin) link.href = builtin;
      else if (/^https?:/i.test(entry.url.trim()) && !addressError(entry.url)) link.href = new URL(entry.url).href;
      else if (/^(file:|about:|data:)/i.test(entry.url)) {
        link.href = '#';
        link.onclick = event => {
          event.preventDefault();
          const requestId = crypto.randomUUID();
          document.documentElement.dataset.openBookmark = requestId;
          request('open-bookmark', { id: entry.id, version: state.version, requestId }).catch(err => notice(err.message, true));
        };
      }
      const actions = document.createElement('div');
      actions.className = 'row-actions';
      function confirmDelete(confirm) {
        if (writing || stale) return;
        deleteId = confirm ? entry.id : null;
        render();
        rowsByEntry.get(entry).row.querySelector(confirm ? 'button' : 'button:last-child').focus();
      }
      if (entry.id === deleteId) {
        const cancel = action('Cancel', 'Cancel deletion', () => confirmDelete(false));
        cancel.dataset.cancelConfirmation = '';
        actions.append(action('Confirm delete', 'Confirm deletion of ' + entry.name, () => remove(entry)), cancel);
      } else {
        actions.append(action('Edit', 'Edit ' + entry.name, event => edit(entry, event.currentTarget)),
          action('Delete', 'Delete ' + entry.name, () => confirmDelete(true)));
      }
      row.append(link, actions);
      if (stale) for (const button of actions.children) button.disabled = true;
      rowsByEntry.set(entry, { row, confirming: entry.id === deleteId });
      return row;
    });

    // Filtering never reorders retained rows. Keep them attached so typing
    // and changing a delete prompt do not lay out the whole list again.
    const list = $('#bookmarks');
    let last = null;
    for (const row of nodes) {
      if (row.parentNode !== list) list.insertBefore(row, last ? last.nextSibling : list.firstChild);
      else while (row.previousSibling !== last) row.previousSibling.remove();
      last = row;
    }
    while (list.lastChild !== last) list.lastChild.remove();
  }
  $('#add').disabled = false;
  $('#add').onclick = event => edit(null, event.currentTarget);
  $('#cancel-edit').onclick = () => closeEditor(true);
  filter.oninput = render;
  render();
}

function cookieSites() {
  const panel = $('#cookie-sites'), filter = $('#cookie-filter'), refresh = $('#refresh-cookies');
  const list = $('#cookie-list'), status = $('#cookie-status'), cancel = $('#cancel-cookies');
  let pending;
  function review(site, button) {
    pending = site && { site, button };
    $('#cookie-browser').hidden = !!site;
    $('#cookie-confirm').hidden = !site;
    if (!site) {
      $('#cookie-summary').textContent = '';
      return;
    }
    $('#cookie-summary').textContent = 'Delete ' + quantity(site.count) + ' for ' + scope(site.domain) + '?';
    cancel.focus();
  }
  function quantity(count) { return count + (count === 1 ? ' cookie' : ' cookies'); }
  function scope(domain) {
    return domain.startsWith('.') ? domain.slice(1) + ' (shared with subdomains)' : domain + ' only';
  }
  function cookieRow(site) {
    const row = document.createElement('li'), label = document.createElement('div');
    const domain = document.createElement('strong'), info = document.createElement('small');
    row.dataset.domain = site.domain.toLowerCase();
    domain.textContent = scope(site.domain);
    info.textContent = quantity(site.count);
    label.append(domain, info);
    const button = action('Delete…', 'Delete cookies for ' + domain.textContent, () => review(site, button));
    row.append(label, button);
    return row;
  }
  function filterRows() {
    if (!list.childElementCount) return;
    const query = filter.value.trim().toLowerCase();
    for (const row of list.children) row.hidden = !row.dataset.domain.includes(query);
    list.scrollTop = 0;
    status.textContent = list.querySelector('li:not([hidden])') ? '' : 'No matching domains.';
  }
  async function load(remove) {
    if (!panel.open || refresh.disabled) return;
    review(null);
    refresh.disabled = true;
    list.replaceChildren();
    status.textContent = remove ? 'Deleting cookies…' : 'Loading…';
    try {
      const sites = await request(remove ? 'clear-cookies' : 'cookie-sites', remove || {});
      if (!panel.open) return;
      list.replaceChildren(...sites.map(cookieRow));
      status.textContent = sites.length ? '' : 'No cookies.';
      filterRows();
      if (remove) status.textContent = sites.some(site => site.domain === remove.domain)
        ? 'Some cookies remain for ' + scope(remove.domain) + '.' : 'Deleted cookies for ' + scope(remove.domain) + '.';
      if (document.activeElement === filter) panel.scrollIntoView({ block: 'nearest' });
    } catch (err) { status.textContent = err.message; }
    finally { refresh.disabled = false; }
  }
  panel.ontoggle = () => {
    if (panel.open) {
      load();
      filter.focus();
    } else {
      review(null);
      list.replaceChildren();
      filter.value = status.textContent = '';
    }
  };
  filter.oninput = filterRows;
  refresh.onclick = () => load();
  cancel.onclick = () => {
    const { button } = pending;
    review(null);
    button.focus();
  };
  $('#confirm-cookies').onclick = () => { load(pending.site); filter.focus(); };
  return () => load();
}

function recentSites(field) {
  const toggle = $('#show-sites'), panel = $('#recent-sites'), hint = $('#recent-hint'), list = $('#site-options');
  function close() {
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    list.replaceChildren();
  }
  function filter() {
    if (!list.childElementCount) return;
    const query = field.value.trim().toLowerCase();
    for (const button of list.children) button.hidden = !button.textContent.toLowerCase().includes(query);
    list.scrollTop = 0;
    hint.textContent = list.querySelector('button:not([hidden])')
      ? 'Recently visited in this window. Type to filter. Sites may have no stored data.'
      : 'No matches. Edit the URL to filter or enter one directly.';
  }
  toggle.onclick = async () => {
    if (!panel.hidden) return close();
    panel.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    hint.textContent = 'Loading…';
    field.focus();
    field.select();
    try {
      const sites = await request('recent-sites', {});
      if (panel.hidden) return;
      list.replaceChildren(...sites.map(origin => action(origin, origin, () => {
        field.value = origin;
        close();
        field.dispatchEvent(new Event('input'));
        field.focus();
      })));
      if (!sites.length) hint.textContent = 'No recent sites in this window.';
      filter();
    } catch (err) { hint.textContent = err.message; }
  };
  field.oninput = filter;
  $('#site-picker').onkeydown = event => {
    if (event.key !== 'Escape' || panel.hidden) return;
    event.preventDefault();
    close();
    field.focus();
  };
  return close;
}

function siteData() {
  const refreshCookies = cookieSites();
  const field = $('#site-url'), cookies = $('#site-cookies'), review = $('#review-site');
  const closeSites = recentSites(field);
  const confirm = $('#site-confirm'), cancel = $('#cancel-site'), execute = $('#confirm-site');
  const storage = $('#site-storage'), status = $('#site-status');
  let pending;
  function siteURL() {
    const value = field.value.trim();
    if (!/^https?:\/\//i.test(value) || !URL.canParse(value)) return;
    const url = new URL(value);
    if (!url.username && !url.password) return url;
  }
  function preview() {
    const url = siteURL();
    $('#storage-target').textContent = url?.origin ?? 'this site';
    $('#cookie-target').textContent = url?.hostname ?? 'this host';
    status.textContent = '';
  }
  field.addEventListener('input', preview);
  preview();
  function show(edit) {
    pending = edit;
    closeSites();
    $('#show-sites').disabled = !!edit;
    confirm.hidden = !edit;
    review.hidden = field.disabled = storage.disabled = cookies.disabled = !!edit;
    review.setAttribute('aria-expanded', String(!!edit));
    (edit ? cancel : field).focus();
  }
  review.onclick = () => {
    status.textContent = '';
    const url = siteURL();
    if (!url) {
      status.textContent = 'Enter an HTTP or HTTPS URL without credentials.';
      return field.focus();
    }
    const { origin, hostname } = url;
    if (cookies.checked && hostname.startsWith('.')) {
      status.textContent = 'Enter a host without a leading dot.';
      return field.focus();
    }
    const targets = [];
    if (storage.checked) targets.push('stored data for ' + origin);
    if (cookies.checked) targets.push('cookies for ' + hostname + ' only (all ports)');
    if (!targets.length) {
      status.textContent = 'Select what to clear.';
      return storage.focus();
    }
    const summary = targets.join(' and ');
    $('#site-summary').textContent = 'Delete ' + summary + '? You may lose work or be signed out.';
    show({ origin, storage: storage.checked, cookies: cookies.checked, summary });
  };
  cancel.onclick = () => show(null);
  execute.onclick = async () => {
    if (!pending || execute.disabled) return;
    execute.disabled = cancel.disabled = true;
    try {
      const { summary, ...edit } = pending;
      await request('clear-site', edit);
      if (pending.cookies) refreshCookies();
      status.textContent = 'Cleared ' + summary + '.';
      cookies.checked = storage.checked = false;
    } catch (err) { status.textContent = err.message; }
    finally {
      execute.disabled = cancel.disabled = false;
      show(null);
    }
  };
}

async function settings() {
  siteData();
  const confirm = $('#cache-confirm'), clear = $('#clear'), execute = $('#confirm-clear'), cancel = $('#cancel-clear');
  function confirmClear(open) {
    confirm.hidden = !open;
    clear.hidden = open;
    clear.setAttribute('aria-expanded', String(open));
    (open ? execute : clear).focus();
  }
  clear.onclick = () => confirmClear(true);
  cancel.onclick = () => confirmClear(false);
  execute.onclick = async () => {
    execute.disabled = cancel.disabled = true;
    try {
      await request('clear-cache', {});
      confirmClear(false);
      $('#cache-status').textContent = 'Cached images and files cleared.';
    } catch (err) { $('#cache-status').textContent = err.message; }
    finally { execute.disabled = cancel.disabled = false; }
  };

  const form = $('#settings');
  const transfer = form.elements.transport;
  function configureTransfer(context) {
    if (context === 'linux' || context === 'mac-shm') {
      transfer.add(new Option('Shared memory', 'shm'), transfer.querySelector('[value=inline]'));
      $('#transfer-help').textContent += ' Automatic tries shared memory, file, then inline at startup. Explicit modes never switch. If shared memory fails, restart with CASTY_TRANSPORT=auto.';
    } else if (context === 'ssh') {
      transfer.disabled = true;
      transfer.value = 'inline';
      $('#transfer-help').textContent = 'SSH uses inline transfer. Your local transfer setting is preserved.';
    }
  }
  form.inert = true;
  const conflicts = new Map(), editBases = new Map();
  let state, revision = -1, fileError = false, restoring = false, saving = false, pending;
  function valueOf(field) {
    if (field.name === 'imageLayer') return field.checked ? 'auto' : 'normal';
    if (field.type === 'checkbox') return field.checked;
    if (field.name === 'mouseMode') return Number(field.value);
    return field.value.trim();
  }
  function fill(field, value) {
    if (field === transfer) {
      if (field.disabled) return;
      if (value === 'shm' && !field.querySelector('[value=shm]')) value = 'auto';
    }
    // Explicit background and native modes also place composition at the field.
    if (field.name === 'imageLayer') field.checked = value !== 'normal';
    else if (field.type === 'checkbox') field.checked = value;
    else field.value = value;
  }
  function inspect() {
    const changes = {}, invalid = {};
    if (!state) return { dirty: false, invalid };
    for (const [key, saved] of Object.entries(restoring ? state.defaults : state.settings)) {
      if (key === 'transport' && transfer.disabled) continue;
      const value = restoring || editBases.has(key) ? valueOf(form.elements.namedItem(key)) : saved;
      invalid[key] = settingError(key, value);
      if (value !== saved) changes[key] = value;
    }
    return { changes, invalid, blocked: fileError || conflicts.size > 0,
      dirty: Object.keys(changes).length > 0 || (restoring && state.hasOverrides) };
  }
  function clearConflict(field) {
    const panel = conflicts.get(field.name);
    if (!panel) return;
    if (panel.contains(document.activeElement)) field.focus({ preventScroll: true });
    panel.remove();
    field.setAttribute('aria-describedby', field.getAttribute('aria-describedby').split(' ').filter(id => id !== field.name + '-conflict').join(' '));
    conflicts.delete(field.name);
  }
  function showConflict(field, saved) {
    let panel = conflicts.get(field.name);
    if (!panel) {
      panel = document.createElement('div');
      panel.className = 'setting-conflict';
      const text = document.createElement('small');
      text.id = field.name + '-conflict';
      text.setAttribute('role', 'status');
      field.setAttribute('aria-describedby', field.getAttribute('aria-describedby') + ' ' + text.id);
      panel.append(text);
      for (const [label, useSaved] of [['Keep my edit', false], ['Use saved value', true]]) {
        const choice = document.createElement('button');
        choice.type = 'button';
        choice.textContent = label;
        choice.onclick = () => {
          if (useSaved) {
            fill(field, state.settings[field.name]);
            clearError(field.name);
            touch(field.name);
            editBases.delete(field.name);
          } else {
            editBases.set(field.name, state.settings[field.name]);
          }
          clearConflict(field);
          refresh();
        };
        panel.append(choice);
      }
      field.closest('label').after(panel);
      conflicts.set(field.name, panel);
    }
    panel.firstChild.textContent = 'Saved elsewhere: ' + (saved === '' ? '(empty)' : String(saved));
  }
  function receive(next) {
    if (next.revision <= revision) return;
    if (saving) {
      if (!pending || next.revision > pending.revision) pending = next;
      return;
    }
    revision = next.revision;
    const hadError = fileError;
    fileError = !!next.error;
    $('#defaults').disabled = fileError;
    if (fileError) notice(next.error, true);
    else {
      if (!state) configureTransfer(next.transferContext);
      for (const [key, saved] of Object.entries(next.settings)) {
        if (key === 'transport' && transfer.disabled) continue;
        const field = form.elements.namedItem(key), draft = valueOf(field);
        if (!editBases.has(key)) {
          if (draft !== saved) {
            fill(field, saved);
            clearError(key);
            touch(key);
          }
        } else if (draft === saved) {
          if (restoring) editBases.set(key, saved);
          else editBases.delete(key);
        } else if (saved !== editBases.get(key)) {
          showConflict(field, saved);
          continue;
        }
        clearConflict(field);
      }
      const first = !state;
      state = next;
      if (hadError) notice('');
      if (first) {
        form.inert = false;
        reset(true);
      }
    }
    refresh();
    if (!fileError && form.querySelector('details [aria-invalid=true], details .setting-conflict')) form.querySelector('details').open = true;
  }
  async function sync(event) {
    // A push already delivered the snapshot to this terminal. Opening or
    // refocusing the page also picks up disk edits ahead of the next file check.
    try { receive(await request(event?.type === 'casty-settings-changed' ? 'settings?cached' : 'settings')); }
    catch (err) {
      if (err.revision !== undefined) receive({ revision: err.revision, error: err.message });
      else notice(err.message, true);
    }
  }
  // Compare incoming changes with the value at the start of each local edit.
  // A select can display an empty value for an invalid option read from disk.
  form.addEventListener('input', ({ target }) => {
    const key = target.name;
    if (!state || !Object.hasOwn(state.settings, key)) return;
    if (valueOf(target) === state.settings[key]) {
      if (restoring) editBases.set(key, state.settings[key]);
      else editBases.delete(key);
      clearConflict(target);
    } else if (!editBases.has(key)) editBases.set(key, state.settings[key]);
  });
  const { reset, refresh, clearError, touch } = bindForm(form, $('#save'), inspect, async () => {
    saving = true;
    try {
      const saved = await request('settings', { version: state.version, reset: restoring, keepTransport: transfer.disabled, changes: inspect().changes });
      restoring = false;
      editBases.clear();
      state = saved;
      revision = saved.revision;
      for (const [key, value] of Object.entries(saved.settings)) fill(form.elements.namedItem(key), value);
      notice('Settings saved.');
    } catch (err) {
      if (err.status !== 409) throw err;
      notice('Settings changed. Review your edits before saving again.');
      await sync();
      return false;
    } finally {
      saving = false;
      if (pending) { receive(pending); pending = null; }
    }
  });
  $('#defaults').onclick = () => {
    restoring = true;
    for (const [key, value] of Object.entries(state.defaults)) {
      if (key === 'transport' && transfer.disabled) continue;
      const field = form.elements.namedItem(key);
      clearConflict(field);
      editBases.set(key, state.settings[key]);
      fill(field, value);
    }
    reset();
    notice(state.hasOverrides ? 'Defaults selected. Save changes to apply them.' : 'Default settings selected.');
  };
  window.addEventListener('casty-settings-changed', sync);
  window.addEventListener('pageshow', event => { if (event.persisted) void sync(); });
  window.addEventListener('focus', sync);
  await sync();
}

(location.pathname.endsWith('/bookmarks') ? bookmarks() : settings()).catch(err => notice(err.message, true));

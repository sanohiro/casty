import { addressError, internalAddress, nameError, settingError } from './validation.js';

const $ = selector => document.querySelector(selector);
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  const cancel = $('[data-cancel-confirmation]') || $('#cancel-edit');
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
  if (!response.ok) throw Object.assign(new Error(data.error || 'Request failed.'), { field: data.field, status: response.status });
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
    const { dirty, invalid } = inspect();
    let valid = true;
    for (const field of fields) {
      const message = errors.get(field.name) || invalid[field.name] || '';
      if (message) valid = false;
      const visible = touched.has(field.name) ? message : '';
      if (hints.get(field).textContent !== visible) hints.get(field).textContent = visible;
      field.setAttribute('aria-invalid', String(!!visible));
      field.setCustomValidity(message);
    }
    button.disabled = busy || stale || !valid || !dirty;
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
    try { await save(); reset(); }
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
  return reset;
}

async function bookmarks() {
  let state = await request('bookmarks'), selected, editTrigger, deleteId, writing = false;
  const form = $('#bookmark-form'), name = form.elements.namedItem('name'), url = form.elements.url;
  const filter = $('#filter');
  async function write(edit) {
    writing = true;
    $('#add').disabled = true;
    try { return await request('bookmarks', { ...edit, version: state.version }); }
    finally { writing = false; $('#add').disabled = false; }
  }
  function inspect() {
    const invalid = { name: nameError(name.value), url: selected?.url === url.value.trim() ? '' : addressError(url.value.trim()) };
    if (state.uniqueNames && state.entries.some(entry => entry.name === name.value.trim() && entry !== selected)) {
      invalid.name = 'A bookmark with this name already exists.';
    }
    return { dirty: !selected || selected.name !== name.value.trim() || selected.url !== url.value.trim(), invalid };
  }
  const reset = bindForm(form, form.querySelector('.primary'), inspect, async () => {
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
    if (writing) return;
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
  function action(text, label, fn) {
    const button = document.createElement('button');
    button.textContent = text;
    button.setAttribute('aria-label', label);
    button.onclick = fn;
    return button;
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
      filter.focus();
      notice('Bookmark deleted.');
    } catch (err) { notice(err.message, true, err.status === 409); }
    finally { form.inert = false; }
  }
  function render() {
    const query = filter.value.trim().toLowerCase();
    const rows = state.entries.filter(entry => [entry.name, entry.url].some(s => s.toLowerCase().includes(query)));
    $('#empty').textContent = state.entries.length ? 'No matching bookmarks.' : 'No bookmarks yet.';
    $('#empty').hidden = !!rows.length;
    $('#bookmarks').replaceChildren(...rows.map(entry => {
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
        if (writing) return;
        deleteId = confirm ? entry.id : null;
        render();
        $('#bookmarks').children[rows.indexOf(entry)].querySelector(confirm ? 'button' : 'button:last-child').focus();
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
      return row;
    }));
  }
  $('#add').disabled = false;
  $('#add').onclick = event => edit(null, event.currentTarget);
  $('#cancel-edit').onclick = () => closeEditor(true);
  filter.oninput = render;
  render();
}

async function settings() {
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
  let state = await request('settings'), restoring = false;
  function populate(values) {
    for (const [key, value] of Object.entries(values)) {
      const field = form.elements.namedItem(key);
      if (field.type === 'checkbox') field.checked = value;
      else field.value = value;
    }
  }
  function inspect() {
    const changes = {}, invalid = {};
    for (const [key, saved] of Object.entries(restoring ? state.defaults : state.settings)) {
      const field = form.elements.namedItem(key);
      let value = field.value.trim();
      if (key === 'mouseMode') value = Number(value);
      if (field.type === 'checkbox') value = field.checked;
      invalid[key] = settingError(key, value);
      if (value !== saved) changes[key] = value;
    }
    return { changes, invalid, dirty: Object.keys(changes).length > 0 || (restoring && state.hasOverrides) };
  }
  populate(state.settings);
  const reset = bindForm(form, $('#save'), inspect, async () => {
    state = await request('settings', { version: state.version, reset: restoring, changes: inspect().changes });
    restoring = false;
    populate(state.settings);
    notice('Settings saved.');
  });
  $('#defaults').disabled = false;
  $('#defaults').onclick = () => {
    restoring = true;
    populate(state.defaults);
    reset();
    notice(state.hasOverrides ? 'Defaults selected. Save changes to apply them.' : 'Default settings selected.');
  };
  reset(true);
  if (form.querySelector('details [aria-invalid=true]')) form.querySelector('details').open = true;
}

(location.pathname.endsWith('/bookmarks') ? bookmarks() : settings()).catch(err => notice(err.message, true));

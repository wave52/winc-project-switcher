'use strict';
const { t, setLocale } = require('./i18n.cjs');
const fs = require('node:fs');
const model = require('./projects.cjs');
const { view, matches } = require('./views.cjs');
const { key, id, groupId, location } = model;
const pages = new Map(),
  pending = new Map();
let current = null,
  list = [],
  state,
  items = [],
  next = 0,
  ready = false;
function send(method, params, reply) {
  const msg = { jsonrpc: '2.0', method: 'winc/' + method, params };
  if (reply) {
    msg.id = ++next;
    pending.set(next, reply);
  }
  const body = JSON.stringify(msg);
  process.stdout.write('Content-Length: ' + Buffer.byteLength(body) + '\r\n\r\n' + body);
}
const notify = (message) => send('notify', { message });
function render(v) {
  if (pages.get(v.tab) !== v) return;
  send('render', { page: v.page, tab: v.tab, nodes: view(v, { items, list, current, state }) });
}
function refresh() {
  state = model.load();
  items = model.merge(list, state);
  for (const v of pages.values()) render(v);
}
function navigate(v, mode, p) {
  Object.assign(v, {
    mode,
    seq: v.seq + 1,
    edit: p?.k,
    name: p?.name || '',
    group: p?.group || '',
    q: '',
    path: '',
    confirm: false,
    removing: null,
  });
}
function add(v, projects) {
  const known = new Set(items.map((p) => p.k));
  const valid = projects.filter((p) => {
    if (!key(p) || known.has(id(p))) return false;
    known.add(id(p));
    return true;
  });
  if (!valid.length) return notify(t('duplicate'));
  model.change((s) => valid.forEach((p) => model.add(s, p)));
  navigate(v, 'home');
  refresh();
  notify(t(valid.length === 1 ? 'addedOne' : 'added', { count: valid.length }));
}
function open(p, newWindow = false) {
  if (!p || (!newWindow && key(p) === key(current))) return;
  send('openFolder', { ...location(p), newWindow }, () => {});
}
async function click(v, action) {
  const inline =
    v.mode === 'manage' && /^(up|down|first|trash|confirm|cancel)([a-f0-9]{24})$/.exec(action);
  if (inline) {
    const [, op, k] = inline;
    if (op === 'trash' || op === 'cancel') {
      v.removing = op === 'trash' ? k : null;
      return render(v);
    }
    if (op === 'confirm' && v.removing !== k) return;
    v.removing = null;
    model.change((s) => {
      const latest = model.merge(list, s);
      const project = latest.find((p) => p.k === k);
      if (!project) return;
      if (op === 'confirm') return model.remove(s, k);
      const group = latest.filter((p) => p.group === project.group);
      const shown = group.filter((p) => matches(p, v.q));
      const pos = shown.indexOf(project);
      const neighbor = op === 'first' ? shown[0] : shown[pos + (op === 'up' ? -1 : 1)];
      if (pos < 0 || !neighbor) return;
      model.reorder(s, list, k, op === 'first' ? 0 : group.indexOf(neighbor));
    });
    return refresh();
  }
  const selected = items.find((p) => p.k === v.edit);
  if (action === 'home' || action === 'manage' || action === 'add') {
    navigate(v, action);
    return render(v);
  }
  if (action === 'here' && key(current)) return add(v, [current]);
  if (action === 'savepath') return add(v, [model.folder(v.path)]);
  if (action === 'browse' && (process.platform === 'darwin' || process.platform === 'win32')) {
    if (v.choosing) return;
    v.choosing = true;
    try {
      const folders = await model.chooseFolders();
      if (folders.length) add(v, folders);
    } finally {
      v.choosing = false;
    }
    return;
  }
  if (action.startsWith('pick')) {
    const p = list.find((p) => 'pick' + id(p) === action);
    if (p) add(v, [p]);
    return;
  }
  if (action.startsWith('open')) return open(items.find((p) => 'open' + p.k === action));
  if (action.startsWith('edit')) {
    const p = items.find((p) => 'edit' + p.k === action);
    if (p) navigate(v, 'edit', p);
    return render(v);
  }
  if (action.startsWith('fold')) {
    const g = action.slice(4);
    model.change((s) => {
      s.collapsed[g] = !s.collapsed[g];
    });
    return refresh();
  }
  if (!selected) return;
  const k = selected.k;
  if (action === 'new') return open(selected, true);
  if (action.startsWith('use')) {
    v.group = items.find((p) => 'use' + groupId(p.group) === action)?.group || '';
    return send('setInput', { page: v.page, tab: v.tab, id: 'group' + v.seq, value: v.group });
  }
  if (action === 'save') {
    model.change((s) => {
      s.meta[k] = { name: v.name.trim().slice(0, 120), group: v.group.trim().slice(0, 60) };
    });
    navigate(v, 'manage');
    return refresh();
  }
  if (action === 'ask' || action === 'cancel') {
    v.confirm = action === 'ask';
    return render(v);
  }
  if (action === 'remove' && v.confirm) {
    model.change((s) => model.remove(s, k));
    navigate(v, 'manage');
    return refresh();
  }
  if (action === 'icon') {
    const extensions =
      process.platform === 'darwin' || process.platform === 'win32'
        ? ['png', 'jpg', 'jpeg', 'webp']
        : ['png'];
    return send('chooseFile', { title: t('chooseIcon'), extensions }, async (result) => {
      if (result.paths?.length) {
        try {
          await model.setIcon(k, result.paths[0]);
          refresh();
          notify(t('iconUpdated'));
        } catch (e) {
          report(e);
        }
      }
    });
  }
  if (action === 'reset') {
    await model.setIcon(k, null);
    refresh();
    notify(t('iconReset'));
  }
}
async function receive({ id: request, method, params, result, error }) {
  const emptyParams = params == null || typeof params !== 'object';
  const p = emptyParams ? {} : params;
  if (request != null && pending.has(request)) {
    const reply = pending.get(request);
    pending.delete(request);
    if (error) {
      if (!ready) {
        ready = true;
        refresh();
      }
      if (error.code === -32010) return notify(t('permission'));
      return notify(t('failed'));
    }
    return reply(result);
  }
  if (method === 'winc/initialize' || method === 'winc/settingsChanged') {
    if (p.locale) setLocale(p.locale);
    if (method === 'winc/settingsChanged') {
      if (ready) refresh();
      return;
    }
  }
  if (method === 'winc/exit') process.exit(0);
  if (method === 'winc/initialize' || method === 'winc/workspaceChanged') {
    current = emptyParams ? null : Object.hasOwn(p, 'workspace') ? p.workspace : p;
    if (ready) refresh();
    return;
  }
  if (method === 'winc/pageOpened') {
    if (!['quick', 'projects'].includes(p.page)) return;
    const v = { page: p.page, tab: p.tab, seq: 0, width: p.width };
    navigate(v, 'home');
    pages.set(v.tab, v);
    if (ready) return render(v);
    if (!pending.size)
      send('getProjects', { watch: true }, (res) => {
        list = res.projects;
        ready = true;
        refresh();
      });
    return;
  }
  if (method === 'winc/projectsChanged') {
    list = p.projects;
    ready = true;
    refresh();
    return;
  }
  if (method === 'winc/pageClosed') {
    pages.delete(p.tab);
    return;
  }
  const v = pages.get(p.tab);
  if (!v || v.page !== p.page) return;
  if (method === 'winc/pageResized' || method === 'winc/pageMoved') {
    if (p.width > 0 && v.width !== p.width) {
      v.width = p.width;
      if (ready && v.mode === 'manage') render(v);
    }
    return;
  }
  if (!v.actions?.has(p.id)) return;
  if (method === 'winc/click') return click(v, p.id);
  if (method === 'winc/input' || method === 'winc/submit') {
    const field = ['path', 'name', 'group', 'search'].find((k) => k + v.seq === p.id);
    if (!field) return;
    if (field === 'search') {
      v.removing = null;
      v.q = p.value;
      return render(v);
    }
    v[field] = p.value;
    if (method === 'winc/submit') return click(v, field === 'path' ? 'savepath' : 'save');
  }
}
const report = (e) => notify(t('name') + ' · ' + e.message);
fs.mkdirSync(model.dataDir, { recursive: true, mode: 0o700 });
let timer;
fs.watch(model.dataDir, { persistent: false }, (_, file) => {
  if (file && file !== 'projects.json') return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (ready)
      try {
        refresh();
      } catch (e) {
        report(e);
      }
  }, 80);
}).on('error', report);
let buffer = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const i = buffer.indexOf('\r\n\r\n');
    if (i < 0) return;
    const n = Number(/Content-Length:\s*(\d+)/i.exec(buffer.toString('ascii', 0, i))?.[1]);
    if (!Number.isSafeInteger(n)) process.exit(1);
    const end = i + 4 + n;
    if (buffer.length < end) return;
    const payload = buffer.toString('utf8', i + 4, end);
    buffer = buffer.subarray(end);
    receive(JSON.parse(payload)).catch(report);
  }
});

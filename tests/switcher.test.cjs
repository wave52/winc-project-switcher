const test = require('node:test'),
  assert = require('node:assert/strict');
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  { spawn } = require('node:child_process');
const m = require('../plugins/project-switcher/projects.cjs');
const a = { path: '/a', name: 'A', pinned: true },
  b = { remote: { host: 'lab', path: '/work' }, name: 'Remote', pinned: true },
  c = { path: '/c', name: 'C' };
const list = [a, b, c];
const blank = () => ({ added: {}, hidden: {}, order: [], meta: {}, collapsed: {} });
test('pin order, duplicates, hide, re-add and movement', () => {
  const s = blank();
  m.add(s, a);
  m.add(s, c);
  m.add(s, c);
  const names = () => m.merge(list, s).map((p) => p.name);
  assert.deepEqual(names(), ['A', 'Remote', 'C']);
  m.reorder(s, list, m.id(c), 0);
  assert.deepEqual(names(), ['C', 'A', 'Remote']);
  m.remove(s, m.id(b));
  assert.deepEqual(names(), ['C', 'A']);
  m.add(s, b);
  assert.deepEqual(names(), ['C', 'A', 'Remote']);
  s.meta[m.id(a)] = { group: 'web' };
  m.reorder(s, list, m.id(b), 0);
  assert.deepEqual(names(), ['Remote', 'A', 'C']);
});
test('reject missing, relative or non-directory input', () => {
  for (const p of ['', './a', '/dev/null', '/dev/null/winc-remote:test/folder', __filename])
    assert.throws(() => m.folder(p));
  assert.deepEqual(m.folder('~/'), { path: os.homedir() });
});
function client(t, home) {
  const binary = process.env.SWITCHER_BINARY;
  const args = binary ? [] : [path.resolve(__dirname, '../plugins/project-switcher/main.cjs')];
  const child = spawn(binary || process.execPath, args, {
    env: {
      ...process.env,
      HOME: home,
      XDG_CONFIG_HOME: home,
      APPDATA: home,
      USERPROFILE: home,
    },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  t.after(() => child.kill());
  const queue = [];
  const notifications = [];
  let data = Buffer.alloc(0),
    wake = null;
  child.stdout.on('data', (part) => {
    data = Buffer.concat([data, part]);
    while (true) {
      const i = data.indexOf('\r\n\r\n');
      if (i < 0) return;
      const n = Number(/Content-Length: (\d+)/.exec(data.toString('ascii', 0, i))[1]);
      if (data.length < i + 4 + n) return;
      const msg = JSON.parse(data.toString('utf8', i + 4, i + 4 + n));
      if (msg.method === 'winc/notify') notifications.push(msg.params?.message);
      queue.push(msg);
      data = data.subarray(i + 4 + n);
      wake?.();
    }
  });
  function send(method, params) {
    const body = JSON.stringify(
      method ? { jsonrpc: '2.0', method: 'winc/' + method, params } : { jsonrpc: '2.0', ...params }
    );
    child.stdin.write('Content-Length: ' + Buffer.byteLength(body) + '\r\n\r\n' + body);
  }
  async function take(method, ok = () => true) {
    for (;;) {
      while (queue.length) {
        const msg = queue.shift();
        if (msg.method === 'winc/' + method && ok(msg.params)) return msg;
      }
      await new Promise((r, j) => {
        const timer = setTimeout(() => j(Error('timeout: ' + method)), binary ? 20000 : 5000);
        wake = () => {
          clearTimeout(timer);
          wake = null;
          r();
        };
      });
    }
  }
  const page = { page: 'quick', tab: 7 };
  const act = (id, value, method = 'click') => send(method, { ...page, id, value });
  const flat = (nodes) => nodes.flatMap((n) => [n, ...flat(n.children || [])]);
  async function rendered(want) {
    const msg = await take('render', (p) =>
      flat(p.nodes).some((n) => n.id === want || n.hotspots?.some((h) => h.id === want))
    );
    return flat(msg.params.nodes);
  }
  async function start() {
    send('initialize', { workspace: c });
    send('pageOpened', page);
    const r = await take('getProjects');
    send(null, { id: r.id, result: { projects: list } });
    await rendered('add');
  }
  return { act, rendered, send, take, start, notifications };
}
test('both add routes, search, grouping, removal, persistence, SSH and subfolder', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-test-'));
  t.after(() => fs.rmSync(home, { force: true, recursive: true }));
  const sub = path.join(home, '中文 Project');
  fs.mkdirSync(sub);
  const { act, rendered, send, take, start } = client(t, home);
  await start();
  act('add');
  await rendered('here');
  act('here');
  await rendered('open' + m.id(c));
  act('add');
  const form = await rendered('savepath');
  const f = form.find((n) => n.id?.startsWith('path'));
  act(f.id, sub, 'submit');
  const k = m.id({ path: sub });
  await rendered('open' + k);
  act('open' + k);
  const r = await take('openFolder');
  assert.deepEqual(r.params, { path: sub, newWindow: false });
  send(null, { id: r.id, result: null });
  act('open' + m.id(b));
  assert.deepEqual((await take('openFolder')).params, { remote: b.remote, newWindow: false });
  act('manage');
  let nodes = await rendered('edit' + k);
  const q = nodes.find((n) => n.id?.startsWith('search'));
  act(q.id, '中文', 'input');
  await take(
    'render',
    (p) => JSON.stringify(p).includes('edit' + k) && !JSON.stringify(p).includes('edit' + m.id(b))
  );
  act('edit' + k);
  nodes = await rendered('save');
  act(nodes.find((n) => n.id?.startsWith('name')).id, 'My app', 'input');
  act(nodes.find((n) => n.id?.startsWith('group')).id, '研发', 'input');
  act('save');
  await rendered('fold' + m.groupId('研发'));
  const other = client(t, home);
  await other.start();
  await other.act('manage');
  const saved = await other.rendered('edit' + k);
  assert(saved.some((n) => n.backdrop?.alt === 'My app' && n.backdrop.source.includes('My app')));
  act('edit' + k);
  await rendered('ask');
  act('ask');
  await rendered('remove');
  act('remove');
  await take(
    'render',
    (p) =>
      p.nodes[0].children?.map((n) => n.id).join(',') === 'home,add' &&
      !JSON.stringify(p).includes('edit' + k)
  );
  assert(fs.existsSync(sub));
  act('add');
  await rendered('home');
});
test('recent entry and current project stay distinct', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-test-'));
  t.after(() => fs.rmSync(home, { force: true, recursive: true }));
  const { act, rendered, start } = client(t, home);
  await start();
  act('add');
  await rendered('pick' + m.id(c));
  act('pick' + m.id(c));
  await rendered('open' + m.id(c));
});
test('workspaceChanged with null params does not report a protocol error', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-test-'));
  t.after(() => fs.rmSync(home, { force: true, recursive: true }));
  const { act, rendered, send, start, notifications } = client(t, home);
  await start();
  send('workspaceChanged', null);
  act('manage');
  await rendered('trash' + m.id(a));
  assert.deepEqual(notifications, []);
});

test('custom icon overrides the project PNG and can be reset without editing the workspace', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'icon-test-'));
  t.after(() => fs.rmSync(home, { force: true, recursive: true }));
  const local = path.join(home, 'test', '.winc');
  fs.mkdirSync(local, { recursive: true });
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );
  fs.writeFileSync(path.join(local, 'icon.png'), png);
  const project = { path: path.dirname(local), pinned: true };
  const state = blank();
  const items = m.merge([project], state);
  const nodes = require('../plugins/project-switcher/views.cjs').view(
    { page: 'projects', mode: 'manage', width: 238, q: '', seq: 1 },
    { items, list: [project], state, current: project }
  );
  const line = nodes.at(-1).children[0];
  assert(line.backdrop.source.includes('data:image/png;base64,' + png.toString('base64')));
  assert(line.backdrop.source.includes('>test</text>'));
  assert.equal(line.children[0].children[0].hotspots[0].x, 0);
  const script = `
 const m=require('./plugins/project-switcher/projects.cjs'),path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
 const p={path:path.join(require('node:os').homedir(),'test')};p.k=m.id(p);
 (async()=>{const original=m.icon(p);assert(original);
 await m.setIcon(p.k,path.join(p.path,'.winc/icon.png'));
 assert(fs.existsSync(path.join(m.dataDir,'icons',p.k+'.png')));
 await m.setIcon(p.k,null);assert.deepEqual(m.icon(p),original);})();
 `;
  require('node:child_process').execFileSync(process.execPath, ['-e', script], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      HOME: home,
      XDG_CONFIG_HOME: home,
      APPDATA: home,
      USERPROFILE: home,
    },
  });
  assert.deepEqual(fs.readFileSync(path.join(local, 'icon.png')), png);
});

test('each management row has a persistent label and its own full-width hover controls', () => {
  const { view } = require('../plugins/project-switcher/views.cjs');
  const state = blank(),
    items = m.merge(list, state);
  items[0].name = 'Project <A&B> 中文';
  for (const page of ['quick', 'projects'])
    for (const width of [140, 160, 185, 200, 230, 340, 480]) {
      const v = { page, mode: 'manage', width, q: '', seq: 1 };
      const nodes = view(v, { items, list, current: a, state });
      const rows = nodes.at(-1).children;
      assert.equal(rows.length, 2);
      for (const [i, r] of rows.entries()) {
        assert.equal(r.reveal, undefined);
        assert.equal(r.backdrop.type, 'svg');
        assert(r.backdrop.alt.includes(items[i].name));
        assert.equal(r.backdrop.width, width);
        assert.equal(r.backdrop.height, 28);
        assert(!r.backdrop.source.includes('<A&B>'));
        assert.equal(r.children.length, 1);
        const [hover] = r.children;
        assert.equal(hover.reveal, 'hover');
        assert.equal(hover.direction, 'row');
        const [target, ...actions] = hover.children;
        assert.equal(target.hotspots[0].id, 'edit' + items[i].k);
        assert.equal(target.hotspots[0].w, target.width);
        assert.equal(target.hotspots[0].h, r.backdrop.height);
        assert(target.hotspots[0].tooltip.includes(items[i].name));
        assert.deepEqual(
          actions.map((n) => n.id),
          ['up', 'down', 'first', 'trash'].map((x) => x + items[i].k)
        );
        assert.deepEqual(
          actions.map((n) => n.disabled),
          [!i, !!i, !i, false]
        );
        for (const btn of actions) {
          assert(
            btn.compact &&
              btn.tooltip &&
              fs.existsSync(path.join(__dirname, '../plugins/project-switcher', btn.icon))
          );
          assert.equal(v.actions.has(btn.id), !btn.disabled);
        }
        const used = target.width + actions.length * (28 + hover.gap);
        assert(used <= width && used >= width - 2);
      }
    }
});
test('inline up, down, first, cancel and remove never open details', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-test-'));
  t.after(() => fs.rmSync(home, { force: true, recursive: true }));
  const { act, rendered, send, take, start } = client(t, home);
  await start();
  act('add');
  await rendered('here');
  act('here');
  await rendered('open' + m.id(c));
  act('manage');
  await rendered('trash' + m.id(a));
  async function order(...rows) {
    const msg = await take(
      'render',
      (p) =>
        p.nodes
          .at(-1)
          .children?.map((r) => r.id)
          .join(',') === rows.map((p) => 'line' + m.id(p)).join(',')
    );
    assert(msg.params.nodes.some((n) => n.type === 'input'));
  }
  act('up' + m.id(b));
  await order(b, a, c);
  act('down' + m.id(b));
  await order(a, b, c);
  act('first' + m.id(c));
  await order(c, a, b);
  act('trash' + m.id(a));
  const pending = await rendered('confirm' + m.id(a));
  const [hover] = pending.find((n) => n.id === 'line' + m.id(a)).children;
  assert.equal(hover.reveal, 'hover');
  assert.deepEqual(
    hover.children.slice(1).map((n) => n.id),
    ['confirm' + m.id(a), 'cancel' + m.id(a)]
  );
  act('cancel' + m.id(a));
  await rendered('trash' + m.id(a));
  act('trash' + m.id(a));
  await rendered('confirm' + m.id(a));
  act('confirm' + m.id(a));
  await order(c, b);
  send('pageResized', { page: 'quick', tab: 7, width: 175 });
  await take('render', (p) => p.nodes.at(-1).children[0].children[0].children[0].width === 62);
  const second = client(t, home);
  await second.start();
  second.act('manage');
  const after = await second.rendered('trash' + m.id(b));
  assert.deepEqual(
    after.filter((n) => n.id?.startsWith('line')).map((n) => n.id),
    [c, b].map((p) => 'line' + m.id(p))
  );
});

test('filtering to one item still allows moving it to the top of its group', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-test-'));
  t.after(() => fs.rmSync(home, { force: true, recursive: true }));
  const { act, rendered, start, take } = client(t, home);
  await start();
  act('manage');
  const initial = await rendered('trash' + m.id(b));
  const field = initial.find((n) => n.id?.startsWith('search')).id;
  act(field, 'remote', 'input');
  const filtered = await rendered('first' + m.id(b));
  assert.equal(filtered.find((n) => n.id === 'first' + m.id(b)).disabled, false);
  act('first' + m.id(b));
  await take('render', (p) => p.nodes.at(-1).children[0].children[0].children.at(-2).disabled);
  act(field, '', 'input');
  await take(
    'render',
    (p) =>
      p.nodes
        .at(-1)
        .children.map((n) => n.id)
        .join(',') ===
      'line' + m.id(b) + ',line' + m.id(a)
  );
});

test('Winc locale reaches render, dialog and permission notices', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-test-'));
  t.after(() => fs.rmSync(home, { force: true, recursive: true }));
  const { act, send, take, rendered } = client(t, home);
  send('initialize', { locale: 'zh-TW', workspace: c });
  send('pageOpened', { page: 'quick', tab: 7 });
  const r = await take('getProjects');
  send(null, { id: r.id, result: { projects: list } });
  let nodes = await rendered('add');
  assert.equal(nodes.find((n) => n.id === 'add').tooltip, '新增專案');
  send('settingsChanged', { locale: 'en-US' });
  nodes = await rendered('add');
  assert.equal(nodes.find((n) => n.id === 'add').tooltip, 'Add project');
  act('manage');
  await rendered('edit' + m.id(a));
  act('edit' + m.id(a));
  await rendered('icon');
  act('icon');
  const dialog = await take('chooseFile');
  assert.equal(dialog.params.title, 'Choose project icon');
  send(null, { id: dialog.id, error: { code: -32010 } });
  assert.match((await take('notify')).params.message, /project list/);
});

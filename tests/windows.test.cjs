const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');
const m = require('../plugins/project-switcher/projects.cjs');
const { view } = require('../plugins/project-switcher/views.cjs');
const windows = process.platform === 'win32';
const blank = () => ({ added: {}, hidden: {}, order: [], meta: {}, collapsed: {} });

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function png(width, height) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    for (let x = 0; x < width; x++) {
      const p = row + 1 + x * 3;
      raw[p] = x * 2;
      raw[p + 1] = y * 2;
      raw[p + 2] = 128;
    }
  }
  const chunk = (type, data) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, checksum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

test(
  'Windows uses the roaming profile and normalizes local project keys',
  { skip: !windows },
  () => {
    const expected = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    assert.equal(m.dataDir, path.join(expected, 'winc-project-switcher'));
    assert.equal(m.key({ path: 'C:\\Work\\Demo' }), m.key({ path: 'c:/work/demo/' }));
    assert.notEqual(m.key({ path: 'C:\\Work\\Demo' }), m.key({ path: 'C:\\Work\\Demo2' }));
    assert.equal(
      m.key({ remote: { host: 'Lab', path: '/work/Demo' } }),
      '/dev/null/winc-remote:Lab/work/Demo'
    );
    assert.deepEqual(m.folder('~\\'), { path: os.homedir() });
  }
);

test('Windows shows the native folder chooser button', { skip: !windows }, () => {
  const project = { path: 'C:\\work', name: 'Work', pinned: true };
  const state = blank();
  const items = m.merge([project], state);
  const toolbar = view(
    { page: 'quick', mode: 'add', width: 238, seq: 1, q: '' },
    { items, list: [project], state, current: project }
  )[0].children;
  assert(toolbar.some((node) => node.id === 'browse'));
});

test('Windows converts oversized images to small PNG icons', { skip: !windows }, (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'win-icon-'));
  t.after(() => fs.rmSync(home, { force: true, recursive: true }));
  const source = path.join(home, 'icon-source.png');
  fs.writeFileSync(source, png(128, 128));
  const script = [
    "const m = require('./plugins/project-switcher/projects.cjs');",
    "const k = 'a'.repeat(24);",
    '(async () => {',
    '  await m.setIcon(k, process.env.TEST_ICON);',
    "  const b = m.icon({ k, path: '' });",
    "  if (!b) throw new Error('No icon stored');",
    '  process.stdout.write(JSON.stringify({ w: b.readUInt32BE(16), h: b.readUInt32BE(20), length: b.length }));',
    "})().catch((e) => { console.error(e.stack || e); process.exit(1); });",
  ].join('\n');
  const result = execFileSync(process.execPath, ['-e', script], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      APPDATA: home,
      USERPROFILE: home,
      HOME: home,
      TEST_ICON: source,
    },
    encoding: 'utf8',
  });
  const icon = JSON.parse(result);
  assert.equal(icon.w, 64);
  assert.equal(icon.h, 64);
  assert(icon.length > 0 && icon.length <= 32768);
});

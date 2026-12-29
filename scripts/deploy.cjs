'use strict';
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..'),
  source = path.join(root, 'plugins', 'project-switcher');
const mac = process.platform === 'darwin';
const win = process.platform === 'win32';
const cli = process.env.WINC_CLI || (mac ? '/Applications/winc.app/Contents/MacOS/winc' : 'winc');
const config = mac
  ? path.join(os.homedir(), 'Library/Application Support')
  : win
    ? process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
    : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
const app = process.env.WINC_SUPPORT || path.join(config, 'winc');
const data = process.env.WINC_DATA || require(path.join(source, 'projects.cjs')).dataDir;
const manifest = require(path.join(source, 'plugin.json'));
// Local development runs the working tree without downloading a published binary.
if (manifest.main.binaries) {
  delete manifest.main.binaries;
  manifest.main.command = "node '${plugin:dir}/main.cjs'";
  manifest.main.files = manifest.main.files.filter((name) => name !== 'main.cjs');
  const grant = manifest.permissions.find((p) => p.kind === 'process');
  if (!grant) throw Error('Missing process permission for local development');
  Object.assign(grant, { command: 'node', args: ['${plugin:dir}/main.cjs'] });
  manifest.permissions = manifest.permissions.filter((p) => p.kind !== 'process' || p === grant);
}
const legacyId = 'local.project-switcher';
if (
  fs.existsSync(path.join(app, 'plugins', legacyId)) &&
  !fs.existsSync(path.join(app, 'plugins', manifest.id))
)
  manifest.id = legacyId;
const pluginFiles = ['LICENSE', 'README.md', 'README.zh-CN.md', 'main.cjs', ...manifest.main.files];
const installed = path.join(app, 'plugins', manifest.id);
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backup = path.join(data, 'backups', stamp);
const check = (p) => execFileSync(cli, ['plugin', 'check', p], { stdio: 'inherit' });
check(source);
const staging = path.join(app, 'stage-' + stamp);
const existing = fs.existsSync(installed);
if (existing) {
  if (
    fs.lstatSync(installed).isSymbolicLink() ||
    require(path.join(installed, 'plugin.json')).id !== manifest.id
  )
    throw Error('Unexpected installation');
  const files = fs.readdirSync(installed);
  const known = new Set([...pluginFiles, 'plugin.json', 'icons.json', 'locales', '.DS_Store']);
  if (files.some((f) => !known.has(f)))
    throw Error('Unexpected plugin files. Check the installation before replacing it.');
  if (files.includes('icons.json')) {
    const legacy = path.join(data, 'legacy');
    fs.mkdirSync(legacy, { recursive: true, mode: 0o700 });
    for (const [key, png] of Object.entries(require(path.join(installed, 'icons.json')))) {
      if (!/^[a-f0-9]{64}$/.test(key)) throw Error('Invalid icon key');
      const file = path.join(legacy, key + '.png');
      if (!fs.existsSync(file))
        fs.writeFileSync(file, Buffer.from(png, 'base64'), { flag: 'wx', mode: 0o600 });
    }
  }
}
fs.mkdirSync(path.dirname(installed), { recursive: true });
fs.mkdirSync(path.dirname(backup), { recursive: true, mode: 0o700 });
fs.mkdirSync(staging);
fs.writeFileSync(path.join(staging, 'plugin.json'), JSON.stringify(manifest, null, 2) + '\n');
for (const file of pluginFiles) fs.copyFileSync(path.join(source, file), path.join(staging, file));
fs.cpSync(path.join(source, 'locales'), path.join(staging, 'locales'), { recursive: true });
check(staging);
if (existing) fs.renameSync(installed, backup);
try {
  fs.renameSync(staging, installed);
  check(installed);
} catch (error) {
  if (fs.existsSync(installed) && !fs.existsSync(staging)) fs.renameSync(installed, staging);
  if (existing) fs.renameSync(backup, installed);
  throw error;
}
if (existing) console.log('Backup', backup);
console.log('Installed', installed);

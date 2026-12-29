'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const folder = path.join(root, 'plugins/project-switcher');
const source = require(path.join(folder, 'plugin.json'));
const program = '${plugin:dir}/.winc-bin/project-switcher';
const commands = { macos: program, linux: program, windows: program + '.exe' };
const targets = ['macos-arm64', 'macos-x64', 'linux-arm64', 'linux-x64', 'windows-x64'];
const version = require('../package.json').version;

function releaseManifest(repository, assets) {
  assert.match(repository, /^[\w-]+\/[\w.-]+$/);
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.equal(source.version, version, 'Bump both versions before release');
  const manifest = structuredClone(source);
  for (const target of targets) {
    const platform = target.split('-')[0];
    assert(manifest.platforms.includes(platform), 'Missing platform ' + platform);
  }
  const binaries = {};
  for (const target of targets) {
    const name = 'project-switcher-' + target + '.zip';
    const asset = assets.find((item) => item.name === name);
    assert(asset, 'Missing ' + name);
    assert.match(asset.digest, /^sha256:[a-f0-9]{64}$/);
    assert(Number.isSafeInteger(asset.size) && asset.size > 0 && asset.size <= 256 * 1024 * 1024);
    const url = 'https://github.com/' + repository + '/releases/download/v' + version + '/' + name;
    if (asset.browser_download_url) assert.equal(asset.browser_download_url, url);
    binaries[target] = { url, sha256: asset.digest.slice(7), size: asset.size };
  }
  manifest.main.command = commands;
  manifest.main.binaries = binaries;
  manifest.main.files = [...new Set(['main.cjs', ...source.main.files])];
  const processGrant = manifest.permissions.findIndex((p) => p.kind === 'process');
  assert(processGrant >= 0);
  const permissions = manifest.permissions.filter((p) => p.kind !== 'process');
  permissions.splice(
    processGrant,
    0,
    { kind: 'process', command: program },
    { kind: 'process', command: program + '.exe' }
  );
  manifest.permissions = permissions;
  return manifest;
}

if (require.main === module) {
  const repository = process.env.GITHUB_REPOSITORY || 'wave52/winc-project-switcher';
  let assets, output;
  if (process.argv[2] === '--stage') {
    const dist = path.join(root, 'dist');
    assets = targets.map((target) => {
      const name = 'project-switcher-' + target + '.zip';
      const data = fs.readFileSync(path.join(dist, name));
      return {
        name,
        size: data.length,
        digest: 'sha256:' + createHash('sha256').update(data).digest('hex'),
      };
    });
    output = path.join(dist, 'package');
    fs.mkdirSync(output, { recursive: true });
    for (const name of [
      'LICENSE',
      'README.md',
      'README.zh-CN.md',
      'main.cjs',
      'locales',
      ...source.main.files,
    ]) {
      fs.cpSync(path.join(folder, name), path.join(output, name), { recursive: true });
    }
  } else {
    assert.equal(process.argv.length, 2, 'Expected no arguments or --stage');
    const release = JSON.parse(
      execFileSync('gh', ['api', 'repos/' + repository + '/releases/tags/v' + version])
    );
    assert(!release.draft && release.tag_name === 'v' + version);
    assets = release.assets;
    output = folder;
  }
  const manifest = releaseManifest(repository, assets);
  fs.writeFileSync(path.join(output, 'plugin.json'), JSON.stringify(manifest, null, 2) + '\n');
}
module.exports = { releaseManifest, targets };

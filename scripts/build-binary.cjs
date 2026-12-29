'use strict';
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const bun = process.env.BUN || 'bun';
const platforms = { win32: 'windows', darwin: 'macos', linux: 'linux' };
const architectures = { x64: 'x64', arm64: 'arm64' };
const platform = platforms[process.platform];
const arch = architectures[process.arch];
const bunLicenses = {
  '1.3.14': '2c6160ec8fb853f7e8f97d9b249e756c9b0ac44860a68b6bf4f1b0bcbc5c3741',
  '1.5.0': '16f24303cf09bbea532339982d76693e126fc8baa86238279419fa86926eb1ff',
};

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', cwd: root, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}

function capture(command, args) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(command + ' exited with ' + result.status);
  return result.stdout.trim();
}

function download(url, redirects = 5) {
  return new Promise((resolve, reject) => {
    const request = https.get(
      url,
      { headers: { 'User-Agent': 'winc-project-switcher-build' } },
      (response) => {
        if (
          response.statusCode >= 300 &&
          response.statusCode < 400 &&
          response.headers.location &&
          redirects > 0
        ) {
          response.resume();
          resolve(download(new URL(response.headers.location, url).toString(), redirects - 1));
          return;
        }
        if (response.statusCode !== 200) {
          response.resume();
          reject(new Error('Download failed with HTTP ' + response.statusCode + ': ' + url));
          return;
        }
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => resolve(Buffer.concat(chunks)));
        response.on('error', reject);
      }
    );
    request.on('error', reject);
    request.setTimeout(30000, () => request.destroy(new Error('Download timed out: ' + url)));
  });
}

async function downloadWithRetry(url, attempts = 3) {
  let last;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await download(url);
    } catch (error) {
      last = error;
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, attempt * 500));
    }
  }
  throw last;
}

async function main() {
  if (!platform || !arch) {
    console.error('Unsupported platform or architecture: ' + process.platform + '-' + process.arch);
    process.exit(1);
  }
  const target = platform + '-' + arch;
  if (process.env.EXPECTED_TARGET && process.env.EXPECTED_TARGET !== target) {
    console.error('Expected ' + process.env.EXPECTED_TARGET + ', got ' + target);
    process.exit(1);
  }
  const out = path.join(root, 'dist', target);
  fs.mkdirSync(out, { recursive: true });
  const exe = platform === 'windows' ? 'project-switcher.exe' : 'project-switcher';
  const binary = path.join(out, exe);
  const build = [
    'build',
    'plugins/project-switcher/main.cjs',
    '--compile',
    '--env=disable',
    '--no-compile-autoload-dotenv',
    '--no-compile-autoload-bunfig',
    '--no-compile-autoload-tsconfig',
    '--no-compile-autoload-package-json',
  ];
  if (platform === 'windows') build.push('--windows-hide-console');
  build.push('--outfile', binary);
  run(bun, build);
  if (platform === 'macos') {
    run('codesign', ['--force', '--sign', '-', binary]);
    run('codesign', ['--verify', binary]);
  }

  // Exercise the native executable over Winc's framed stdio protocol before packaging.
  const tests = fs
    .readdirSync(path.join(root, 'tests'))
    .filter((name) => name.endsWith('.test.cjs'))
    .sort()
    .map((name) => path.join('tests', name));
  run(process.execPath, ['--test', ...tests], {
    env: { ...process.env, SWITCHER_BINARY: binary },
  });

  fs.copyFileSync(path.join(root, 'LICENSE'), path.join(out, 'LICENSE'));
  const bunVersion = capture(bun, ['--version']);
  const expectedLicense = bunLicenses[bunVersion];
  if (!expectedLicense) {
    throw new Error(
      'No verified Bun license checksum for Bun ' +
        bunVersion +
        '. Add it to bunLicenses in scripts/build-binary.cjs.'
    );
  }
  const licenseUrl = 'https://raw.githubusercontent.com/oven-sh/bun/bun-v' + bunVersion + '/LICENSE.md';
  const bunLicense = await downloadWithRetry(licenseUrl);
  const licenseHash = createHash('sha256').update(bunLicense).digest('hex');
  if (licenseHash !== expectedLicense) {
    throw new Error('Bun license checksum mismatch for Bun ' + bunVersion);
  }
  fs.writeFileSync(path.join(out, 'LICENSE.bun'), bunLicense);

  const zipName = 'project-switcher-' + target + '.zip';
  const zipPath = path.join(root, 'dist', zipName);
  fs.rmSync(zipPath, { force: true });
  if (platform === 'windows') {
    const ps = path.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe'
    );
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "$files = $env:ZIP_FILES -split '\\r?\\n'",
      'Compress-Archive -LiteralPath $files -DestinationPath $env:ZIP_OUT -Force',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem',
      '$zip = [System.IO.Compression.ZipFile]::OpenRead($env:ZIP_OUT)',
      'try { $names = @($zip.Entries | ForEach-Object { $_.FullName }) } finally { $zip.Dispose() }',
      "$expected = @($env:ZIP_EXPECTED -split '\\r?\\n')",
      "if (Compare-Object ($names | Sort-Object) ($expected | Sort-Object)) { throw ('Unexpected archive entries: ' + ($names -join ', ')) }",
    ].join('\n');
    run(
      ps,
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
        Buffer.from(script, 'utf16le').toString('base64'),
      ],
      {
        env: {
          ...process.env,
          ZIP_FILES: [binary, path.join(out, 'LICENSE'), path.join(out, 'LICENSE.bun')].join('\n'),
          ZIP_OUT: zipPath,
          ZIP_EXPECTED: [exe, 'LICENSE', 'LICENSE.bun'].join('\n'),
        },
      }
    );
  } else {
    const archive = path.join('..', zipName);
    run('zip', ['-X', '-q', '-FS', archive, exe, 'LICENSE', 'LICENSE.bun'], { cwd: out });
    run('unzip', ['-tq', archive], { cwd: out });
  }
  console.log('Created ' + zipPath);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

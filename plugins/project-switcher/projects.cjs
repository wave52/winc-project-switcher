'use strict';
const { t } = require('./i18n.cjs');
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const run = require('node:util').promisify(execFile);
const windows = process.platform === 'win32';
const home =
  process.platform === 'darwin'
    ? path.join(os.homedir(), 'Library', 'Application Support')
    : windows
      ? process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
      : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
const dataDir = path.join(home, 'winc-project-switcher');
const hash = (s) => createHash('sha256').update(s).digest('hex');
function localKey(raw) {
  if (!windows || !raw) return raw || '';
  // Windows paths are case-insensitive and may arrive with either separator.
  return path.win32.normalize(raw).replace(/[\\/]+$/, '').toLowerCase();
}
const key = (p) =>
  p?.remote ? '/dev/null/winc-remote:' + p.remote.host + p.remote.path : localKey(p?.path);
const id = (p) => hash(key(p)).slice(0, 24);
const label = (p) => p.name || path.basename(p.path || p.remote?.path || '') || '/';
const location = (p) => (p.remote ? { remote: p.remote } : { path: p.path });
const display = (p) => (p.remote ? p.remote.host + ':' + p.remote.path : p.path);
const groupId = (name) => hash(name).slice(0, 16);

function folder(raw) {
  const name = raw.trim().replace(/^~(?=[\\/]|$)/, os.homedir());
  if (!path.isAbsolute(name) || name.startsWith('/dev/null/')) throw Error(t('absolute'));
  const resolved = path.resolve(name);
  if (!fs.statSync(resolved, { throwIfNoEntry: false })?.isDirectory()) throw Error(t('missing'));
  return { path: resolved };
}

// Winc's directory list is read only. Keep additions and exceptions separate.
function merge(list, s) {
  const all = new Map();
  for (const p of [...list.filter((p) => p.pinned), ...Object.values(s.added)]) {
    if (!key(p)) continue;
    const k = id(p);
    if (!s.hidden[k] && !all.has(k))
      all.set(k, { ...p, k, name: s.meta[k]?.name || label(p), group: s.meta[k]?.group || '' });
  }
  const rank = new Map(s.order.map((k, i) => [k, i]));
  return [...all.values()].sort(
    (a, b) => (rank.get(a.k) ?? Infinity) - (rank.get(b.k) ?? Infinity)
  );
}
function add(s, p) {
  const k = id(p);
  delete s.hidden[k];
  s.added[k] = { ...location(p), name: label(p) };
}
function remove(s, k) {
  delete s.added[k];
  s.hidden[k] = true;
  s.order = s.order.filter((x) => x !== k);
}
function reorder(s, list, k, target) {
  const rows = merge(list, s),
    current = rows.find((p) => p.k === k);
  if (!current) return;
  const group = rows.filter((p) => p.group === current.group).map((p) => p.k);
  const before = group.indexOf(k);
  group.splice(before, 1);
  group.splice(Math.max(0, Math.min(group.length, target)), 0, k);
  let i = 0;
  s.order = rows.map((p) => (p.group === current.group ? group[i++] : p.k));
}
function load() {
  const file = path.join(dataDir, 'projects.json');
  if (!fs.existsSync(file)) return { added: {}, hidden: {}, meta: {}, order: [], collapsed: {} };
  let s;
  try {
    s = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw Error(t('invalidConfig'));
  }
  if (!s?.added || !s.hidden || !s.meta || !Array.isArray(s.order) || !s.collapsed)
    throw Error(t('invalidConfig'));
  return s;
}
function write(file, bytes) {
  const tmp = file + '.' + randomUUID();
  try {
    fs.writeFileSync(tmp, bytes, { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
function change(fn) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const lock = path.join(dataDir, 'edit.lock');
  if (fs.existsSync(lock) && Date.now() - fs.statSync(lock).mtimeMs > 30000)
    fs.rmSync(lock, { force: true });
  try {
    fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
  } catch {
    throw Error(t('locked'));
  }
  try {
    const s = load();
    fn(s);
    write(path.join(dataDir, 'projects.json'), JSON.stringify(s, null, 2) + '\n');
    return s;
  } finally {
    fs.rmSync(lock, { force: true });
  }
}
function png(file) {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > 1024 * 1024) return;
    const b = fs.readFileSync(file);
    if (
      b.length >= 33 &&
      b.toString('hex', 0, 8) === '89504e470d0a1a0a' &&
      b.readUInt32BE(16) <= 1024 &&
      b.readUInt32BE(20) <= 1024
    )
      return b;
  } catch {}
}
const iconFile = (k) => path.join(dataDir, 'icons', k + '.png');
function icon(p) {
  const personal = png(iconFile(p.k));
  if (personal) return personal;
  if (p.path && path.isAbsolute(p.path)) {
    const local = png(path.join(p.path, '.winc', 'icon.png'));
    if (local && local.length <= 32768) return local;
  }
  return png(path.join(dataDir, 'legacy', hash(key(p)) + '.png'));
}
const powershell = path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe'
);
const folderPickerScript = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$code = @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class WincFolderPicker
{
    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    private const uint FOS_PICKFOLDERS = 0x00000020;
    private const uint FOS_FORCEFILESYSTEM = 0x00000040;
    private const uint FOS_ALLOWMULTISELECT = 0x00000200;
    private const uint FOS_PATHMUSTEXIST = 0x00000800;
    private const int ERROR_CANCELLED = unchecked((int)0x800704C7);

    private enum SIGDN : uint { FILESYSPATH = 0x80058000 }

    [ComImport]
    [Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
    private class FileOpenDialog { }

    // Keep every vtable slot of IFileDialog in this interface: COM interop in
    // Windows PowerShell 5.1 does not flatten a managed base interface.
    [ComImport]
    [Guid("d57c7288-d4ad-4768-be02-9d969532d960")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFileOpenDialog
    {
        [PreserveSig] int Show(IntPtr hwndOwner);
        [PreserveSig] int SetFileTypes();
        [PreserveSig] int SetFileTypeIndex(int iFileType);
        [PreserveSig] int GetFileTypeIndex(out int piFileType);
        [PreserveSig] int Advise();
        [PreserveSig] int Unadvise();
        [PreserveSig] int SetOptions(uint fos);
        [PreserveSig] int GetOptions(out uint pfos);
        [PreserveSig] int SetDefaultFolder(IShellItem psi);
        [PreserveSig] int SetFolder(IShellItem psi);
        [PreserveSig] int GetFolder(out IShellItem ppsi);
        [PreserveSig] int GetCurrentSelection(out IShellItem ppsi);
        [PreserveSig] int SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
        [PreserveSig] int GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
        [PreserveSig] int SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
        [PreserveSig] int SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
        [PreserveSig] int SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
        [PreserveSig] int GetResult(out IShellItem ppsi);
        [PreserveSig] int AddPlace(IShellItem psi, int alignment);
        [PreserveSig] int SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string pszDefaultExtension);
        [PreserveSig] int Close(int hr);
        [PreserveSig] int SetClientGuid();
        [PreserveSig] int ClearClientData();
        [PreserveSig] int SetFilter([MarshalAs(UnmanagedType.IUnknown)] object pFilter);
        [PreserveSig] int GetResults(out IShellItemArray ppenum);
        [PreserveSig] int GetSelectedItems([MarshalAs(UnmanagedType.IUnknown)] out object ppsai);
    }

    [ComImport]
    [Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItem
    {
        [PreserveSig] int BindToHandler();
        [PreserveSig] int GetParent();
        [PreserveSig] int GetDisplayName(SIGDN sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
        [PreserveSig] int GetAttributes();
        [PreserveSig] int Compare();
    }

    [ComImport]
    [Guid("b63ea76d-1f85-456f-a19c-48159efa858b")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItemArray
    {
        [PreserveSig] int BindToHandler();
        [PreserveSig] int GetPropertyStore();
        [PreserveSig] int GetPropertyDescriptionList();
        [PreserveSig] int GetAttributes();
        [PreserveSig] int GetCount(out int pdwNumItems);
        [PreserveSig] int GetItemAt(int dwIndex, out IShellItem ppsi);
        [PreserveSig] int EnumItems();
    }

    private static void Check(int hr)
    {
        if (hr != 0) Marshal.ThrowExceptionForHR(hr);
    }

    public static string[] Pick(string title)
    {
        var dialog = (IFileOpenDialog)new FileOpenDialog();
        Check(dialog.SetOptions(FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM |
            FOS_ALLOWMULTISELECT | FOS_PATHMUSTEXIST));
        Check(dialog.SetTitle(title));
        int hr = dialog.Show(GetForegroundWindow());
        if (hr == ERROR_CANCELLED) return new string[0];
        Check(hr);
        IShellItemArray items;
        Check(dialog.GetResults(out items));
        int count;
        Check(items.GetCount(out count));
        var paths = new List<string>();
        for (int i = 0; i < count; i++)
        {
            IShellItem item;
            Check(items.GetItemAt(i, out item));
            string path;
            Check(item.GetDisplayName(SIGDN.FILESYSPATH, out path));
            if (!string.IsNullOrEmpty(path)) paths.Add(path);
        }
        return paths.ToArray();
    }
}
"@
Add-Type -TypeDefinition $code -Language CSharp
$paths = [WincFolderPicker]::Pick($env:WINC_PICK_TITLE)
if ($null -eq $paths) { $paths = @() }
[Console]::Out.Write((ConvertTo-Json -InputObject @($paths) -Compress))
`;
const iconScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase
$in = $env:WINC_ICON_INPUT
$out = $env:WINC_ICON_OUTPUT
$stream = [System.IO.File]::OpenRead($in)
try {
  $decoder = [System.Windows.Media.Imaging.BitmapDecoder]::Create(
    $stream,
    [System.Windows.Media.Imaging.BitmapCreateOptions]::None,
    [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
  )
  $frame = $decoder.Frames[0]
  $source = New-Object System.Windows.Media.Imaging.FormatConvertedBitmap(
    $frame,
    [System.Windows.Media.PixelFormats]::Pbgra32,
    $null,
    0
  )
  $scale = [Math]::Min(1.0, [Math]::Min(64.0 / $frame.PixelWidth, 64.0 / $frame.PixelHeight))
  if ($scale -lt 1.0) {
    $transform = New-Object System.Windows.Media.ScaleTransform($scale, $scale)
    $source = New-Object System.Windows.Media.Imaging.TransformedBitmap($source, $transform)
  }
  $encoder = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
  $encoder.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($source))
  $output = [System.IO.File]::Open($out, [System.IO.FileMode]::Create)
  try { $encoder.Save($output) } finally { $output.Dispose() }
} finally { $stream.Dispose() }
`;
async function runPowerShell(script, env = {}, timeout = 0) {
  const args = [
    '-NoProfile',
    '-STA',
    '-ExecutionPolicy',
    'Bypass',
    '-WindowStyle',
    'Hidden',
    '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64'),
  ];
  return run(powershell, args, {
    env: { ...process.env, ...env },
    timeout,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
  });
}
async function setIcon(k, file) {
  if (!/^[a-f0-9]{24}$/.test(k)) throw Error(t('invalidId'));
  fs.mkdirSync(path.dirname(iconFile(k)), { recursive: true, mode: 0o700 });
  if (!file) {
    fs.rmSync(iconFile(k), { force: true });
    return;
  }
  if (!path.isAbsolute(file) || !fs.statSync(file).isFile()) throw Error(t('localImage'));
  let b = png(file);
  const convert = !b || b.readUInt32BE(16) > 64 || b.readUInt32BE(20) > 64;
  if ((process.platform === 'darwin' || windows) && convert) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'winc-icon-'));
    try {
      const out = path.join(tmp, 'icon.png');
      if (windows) {
        if (fs.statSync(file).size > 64 * 1024 * 1024) throw Error(t('iconFailed'));
        try {
          await runPowerShell(
            iconScript,
            { WINC_ICON_INPUT: file, WINC_ICON_OUTPUT: out },
            30000
          );
        } catch {
          throw Error(t('iconFailed'));
        }
      } else {
        await run('/usr/bin/sips', ['-Z', '64', '-s', 'format', 'png', file, '--out', out], {
          timeout: 15000,
        });
      }
      b = png(out);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  if (!b || b.length > 32768) throw Error(t('smallPng'));
  write(iconFile(k), b);
}
async function chooseFolders() {
  if (windows) {
    try {
      const { stdout } = await runPowerShell(folderPickerScript, {
        WINC_PICK_TITLE: t('chooser'),
      });
      const text = stdout.trim().replace(/^\uFEFF/, '');
      if (!text) return [];
      const picked = JSON.parse(text);
      return (Array.isArray(picked) ? picked : [picked]).filter(Boolean).map(folder);
    } catch {
      throw Error(t('chooseFailed'));
    }
  }
  const script =
    "on run argv\nset picked to choose folder with prompt (item 1 of argv) with multiple selections allowed\nset paths to {}\nrepeat with f in picked\nset end of paths to POSIX path of f\nend repeat\nset AppleScript's text item delimiters to linefeed\nreturn paths as text\nend run";
  try {
    const { stdout } = await run('/usr/bin/osascript', ['-e', script, t('chooser')]);
    return stdout.split('\n').filter(Boolean).map(folder);
  } catch (e) {
    if (String(e.stderr).includes('(-128)')) return [];
    throw Error(t('chooseFailed'));
  }
}
module.exports = {
  dataDir,
  key,
  id,
  groupId,
  location,
  display,
  label,
  merge,
  add,
  remove,
  reorder,
  load,
  change,
  chooseFolders,
  folder,
  icon,
  setIcon,
};

# Project Switcher

**English** · [简体中文](README.zh-CN.md) · [MIT](LICENSE)

Switch projects in a single Winc window. Group projects and set the order within each group.

## Use

Click a project under **Favorites** or search in **Switch Projects**. Use **+** to add a folder or a recent SSH project. Open **Manage projects** to edit a group or hover over a project to reorder it. Removing a favorite keeps the project files.

Requires Winc 0.4.0 or later on macOS and Linux (arm64 or x64) and Windows (x64). The release ZIP includes a manifest that downloads the matching executable from GitHub. Source builds use Node.js 18+. On Linux, enter folder paths and use PNG icons up to 32 KiB. On Windows, the system folder picker accepts several folders and converts PNG, JPEG and WebP icons into a small PNG.

## Permissions and privacy

- **Projects** reads pinned, recent and open projects, including SSH hosts and paths. Winc handles opening projects and SSH connections.
- **File access** lets Winc open folders outside its recent list. The plugin checks selected folders and reads icon files, including optional `.winc/icon.png` files. It saves favorites, hidden entries, aliases, groups, order, collapse state and custom icons in the local user profile. It does not edit project files.
- **Process** starts the project switcher. On macOS, the plugin uses the system folder chooser and image converter via `osascript` and `sips`. On Windows, it uses the system PowerShell and .NET components for folder selection and image conversion.

The plugin sends no project data to external services and collects no telemetry. Winc contacts GitHub to install or update the plugin.

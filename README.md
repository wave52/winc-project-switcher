# Winc Project Switcher

**English** · [简体中文](README.zh-CN.md) · [MIT](LICENSE)

Switch between projects in a single [Winc](https://github.com/DEEIX-AI/Winc) window. Group related projects and choose the order within each group.

<p align="center">
  <img src="docs/screenshots/favorites.png" width="291" alt="Favorite project icons grouped under Studio, Personal, and Labs">
  <img src="docs/screenshots/switch-projects.png" width="291" alt="Switch Projects with a search box and the Studio group expanded">
</p>

## Install

Supports Winc 0.4.0+ on macOS and Linux (arm64 and x64) and Windows (x64).

[Download project-switcher.zip](https://github.com/wave52/winc-project-switcher/releases/latest/download/project-switcher.zip). In **Settings → Plugins → Add Plugin**, select the ZIP and enable **Project Switcher**. Winc downloads the matching executable.

[Usage and permissions](plugins/project-switcher/README.md) · [Publishing](docs/PUBLISHING.md)

For updates from the default branch, choose **Install from Git URL** and enter `https://github.com/wave52/winc-project-switcher.git`.

<details>
<summary>Development</summary>

```sh
npm run check
npm test
npm run deploy
```

</details>

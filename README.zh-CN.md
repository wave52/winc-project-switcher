# Winc 项目切换器

[English](README.md) · **简体中文** · [MIT](LICENSE)

在同一个 [Winc](https://github.com/DEEIX-AI/Winc) 窗口中切换多个项目，按需分组，自定义组内顺序。

<p align="center">
  <img src="docs/screenshots/favorites.zh-CN.png" width="291" alt="文件树下方按组排列的常用项目图标">
  <img src="docs/screenshots/switch-projects.zh-CN.png" width="291" alt="项目切换面板中的搜索框和已展开的工作室分组">
</p>

## 安装

支持 Winc 0.4.0+，适用于 macOS、Linux（arm64、x64）和 Windows（x64）。

[下载 project-switcher.zip](https://github.com/wave52/winc-project-switcher/releases/latest/download/project-switcher.zip)，在「设置 → 插件 → 添加插件」中选择该 ZIP，启用「项目切换器」。Winc 会下载对应平台的程序。

[使用与权限说明](plugins/project-switcher/README.zh-CN.md) · [发布指南](docs/PUBLISHING.md)

如需跟随默认分支更新，选择「从 Git 地址安装」并输入 `https://github.com/wave52/winc-project-switcher.git`。

<details>
<summary>开发</summary>

```sh
npm run check
npm test
npm run deploy
```

</details>

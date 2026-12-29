<div align="center">

<img src="public/DevToolSpace.svg" width="112" height="112" alt="DevToolSpace 标志">

# DevToolSpace

**本地构建与 SSH 部署工作台**

Windows · Linux &nbsp; / &nbsp; Tauri 2 · Rust · React

[特性](#features) · [操作对比](#comparison) · [下载](#download) · [快速开始](#getting-started) · [插件](#plugins) · [源码构建](#build)

[English](/README-en.md)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="resources/readme/screenshot-light.png">
  <img src="resources/readme/screenshot-light.png" alt="DevToolSpace 执行流程界面：项目列表、构建与部署步骤、脚本编辑器和执行配置。">
</picture>
</div>
DevToolSpace 将本地命令、文件传输和 SSH 命令编排成可重复运行的流程。配置好构建、上传、发布和检查步骤后，选择目标服务器即可执行，在同一个窗口查看输出、发送交互输入和管理运行记录。

## ✨ 特性
<div align="center">
<table>
<tr>
<td width="50%" valign="top"><b>本地与远程</b><br>支持本地命令、SSH 远端命令、文件上传和下载。可单独执行一个步骤，也可运行整条流程。</td>
<td width="50%" valign="top"><b>步骤编排</b><br>按组设置顺序执行、并行全部完成后继续，或并行任一完成后继续。可设置依赖、重试和超时。</td>
</tr>
<tr>
<td width="50%" valign="top"><b>多轮运行</b><br>同时启动多轮独立任务，每轮单独查看进度和输入命令。支持停止单个流程、项目或整轮运行，全局共用并发上限。</td>
<td width="50%" valign="top"><b>变量传递</b><br>项目变量、环境集、随机数与时间变量可用于命令和路径。步骤可以导出字段、标准输出和正则匹配结果。</td>
</tr>
<tr>
<td width="50%" valign="top"><b>项目管理</b><br>按组别、收藏和搜索查找项目，拖动调整顺序。支持复制项目与流程、导入导出配置、保存模板和导出脚本。</td>
<td width="50%" valign="top"><b>脚本与终端</b><br>语法高亮、多行编辑、自动换行；运行时查看输出、发送交互输入，选中文字后通过右键或 Ctrl+C 复制。</td>
</tr>
</table>
</div>

## 📦 下载

在仓库的 **Releases** 页面选择对应系统的安装包。支持 Windows 和 Linux。

## 🚀 快速开始

首次打开会显示使用引导，之后可在“设置 → 使用引导”中再次查看。

可以先试一条本地命令：

1. 在“项目总览”中新建空白项目，设置项目根目录。
2. 新建流程，添加“本地命令”步骤。
3. 选择执行器：Windows 使用 CMD / PowerShell，Linux 使用 Bash / Sh。
4. 输入 `echo Hello DevToolSpace`，保存后点击该步骤的执行按钮。
5. 在运行页查看输出，再把它换成自己的构建命令。

需要部署到服务器时，先在“服务器”中配置 SSH 连接、核对主机指纹，再给流程添加上传和远端命令步骤。

## 🧩 插件

插件需要单独安装。在“扩展模块 → 安装插件”中加载插件目录或导入 ZIP / JSON 包即可。

| 插件 | 功能 |
| --- | --- |
| PyInstaller | 打包参数编辑、命令导入导出、版本资源和参数模板 |
| Nuitka | 编译参数编辑、命令导入导出和参数模板 |
| 加密与数据工具 | 哈希计算、HMAC、Argon2、AES、随机数和时间转换 |

想自己写插件，可以在扩展模块页导出开发包，里面有 SDK、示例和中英文说明，也可以直接阅读[插件说明](resources/plugin-docs/README.md)。

## 📚 文档

| 文档 | 内容 |
| --- | --- |
| [插件说明](resources/plugin-docs/README.md) | 插件目录结构、安装与开发方式 |
| [插件 SDK 中文指南](resources/plugin-devkit/docs/README.zh-CN.md) | 接口、权限和示例 |
| [Plugin SDK · English](resources/plugin-devkit/docs/README.en.md) | SDK documentation and examples |
| [语言包示例与模板](resources/language-packs/README.md) | 编写、导入外部语言包 |

## 🔧 从源码构建

技术栈为 Tauri 2、Rust、React 和 TypeScript。以下命令在本文件所在目录（包含 `package.json`）执行。

需要 Node.js 22.18 或更新的兼容版本、支持 Rust 2024 edition 的 Rust stable，以及 [Tauri 桌面开发依赖](https://v2.tauri.app/start/prerequisites/)。

```bash
npm ci
npm run tauri dev
```

只预览界面可运行 `npm run dev`。浏览器模式使用模拟执行结果，实际运行命令需要桌面版。

Linux 依赖、打包和插件开发命令

Ubuntu / Debian 基础开发包：

```bash
sudo apt update
sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev libssl-dev libxdo-dev libayatana-appindicator3-dev librsvg2-dev
```

构建桌面安装包：

```bash
npm run tauri build
```

默认输出到 `target/release/bundle/`；指定目标平台时，输出到 `target/<目标平台>/release/bundle/`。

构建独立插件：

```bash
npm run plugins:build
```

然后在软件中加载 `plugins/<插件名>/dist/`。构建插件不会自动安装。

开发时可运行 `npm run plugin:pyinstaller:dev`，并在插件开发者模式中加载 `plugins/pyinstaller/`，修改源码后会自动重建。Nuitka 和加密工具对应 `plugin:nuitka:dev`、`plugin:crypto-tools:dev`。

SDK 文档：[中文](resources/plugin-devkit/docs/README.zh-CN.md) / [English](resources/plugin-devkit/docs/README.en.md)。

## 开发说明

DevToolSpace 最初是我使用 Python + PySide6 独立开发的个人开发工具。为提升功能完整性、操作灵活性及架构扩展性，后续参考了 [MyDeployMate](https://github.com/Jf-JIN/MyDeployMate?utm_source=chatgpt.com) 项目中由 [@zchasing](https://github.com/zchasing?utm_source=chatgpt.com) 提出的界面设计方案，并对软件进行了整体重构。

当前版本采用 AI 辅助开发模式，由本人负责需求定义与开发方向，主要借助 Codex 完成代码实现，并辅以少量人工编码、调整与验证。


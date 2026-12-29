<div align="center">

<img src="public/DevToolSpace.svg" width="112" height="112" alt="DevToolSpace logo">

# DevToolSpace

**A desktop workspace for local builds and SSH deployments**

Windows · Linux &nbsp; / &nbsp; Tauri 2 · Rust · React

[Features](#features) · [Download](#download) · [Getting Started](#getting-started) · [Plugins](#plugins) · [Build from Source](#build)

[简体中文](/README.md)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="resources/readme/screenshot-light.png">
  <img src="resources/readme/screenshot-light.png" alt="DevToolSpace workflow interface showing the project list, build and deployment steps, script editor, and execution settings.">
</picture>

DevToolSpace brings local commands, file transfers, and SSH commands together into repeatable workflows. Configure your build, upload, release, and verification steps, then select a target server and run the workflow. View output, send interactive input, and manage run history in a single window.

</div>

<a id="features"></a>

## ✨ Features

<table>
<tr>
<td width="50%" valign="top"><b>Local and Remote Execution</b><br>Run local commands and remote commands over SSH, and upload or download files. Execute individual steps or entire workflows.</td>
<td width="50%" valign="top"><b>Step Orchestration</b><br>Configure step groups to run sequentially, wait for all parallel steps to finish, or continue as soon as any parallel step finishes. Define dependencies, retries, and timeouts.</td>
</tr>
<tr>
<td width="50%" valign="top"><b>Multiple Concurrent Runs</b><br>Start multiple independent runs simultaneously, each with its own progress view and interactive input. Stop an individual workflow, a project, or an entire run. All runs share a global concurrency limit.</td>
<td width="50%" valign="top"><b>Variable Passing</b><br>Use project variables, environment sets, random values, and time variables in commands and paths. Steps can export fields, standard output, and regular expression matches.</td>
</tr>
<tr>
<td width="50%" valign="top"><b>Project Management</b><br>Organize and find projects using groups, favorites, and search, and reorder them by dragging. Duplicate projects and workflows, import and export configurations, save templates, and export scripts.</td>
<td width="50%" valign="top"><b>Scripts and Terminal</b><br>Syntax highlighting, multiline editing, and automatic line wrapping. View output and send interactive input during execution. Copy selected text using the context menu or Ctrl+C.</td>
</tr>
</table>

<a id="download"></a>

## 📦 Download

Choose the installer for your operating system from the repository's **Releases** page. Windows and Linux are supported.

<a id="getting-started"></a>

## 🚀 Getting Started

A usage guide appears when you launch the application for the first time. You can reopen it from Settings → User Guide.

Start by running a simple local command:

1. Create a blank project in Project Overview and set its root directory.
2. Create a workflow and add a Local Command step.
3. Select an executor: CMD / PowerShell on Windows, or Bash / Sh on Linux.
4. Enter `echo Hello DevToolSpace`, save the step, and click its run button.
5. Check the output on the Runs page, then replace the example with your own build command.

To deploy to a server, first configure an SSH connection in Servers and verify the host fingerprint. Then add file upload and remote command steps to your workflow.

<a id="plugins"></a>

## 🧩 Plugins

Plugins are installed separately. Go to Extensions → Install Plugin and load a plugin directory or import a ZIP / JSON package.

| Plugin | Features |
| --- | --- |
| PyInstaller | Packaging parameter editor, command import and export, version resources, and parameter templates |
| Nuitka | Compilation parameter editor, command import and export, and parameter templates |
| Cryptography and Data Tools | Hashing, HMAC, Argon2, AES, random number generation, and time conversion |

To develop your own plugins, export the development kit from the Extensions page. It includes the SDK, examples, and documentation in Chinese and English. You can also read the [Plugin Guide](resources/plugin-docs/README.md).

## 📚 Documentation

| Document | Contents |
| --- | --- |
| [Plugin Guide](resources/plugin-docs/README.md) | Plugin directory structure, installation, and development |
| [Plugin SDK · Chinese](resources/plugin-devkit/docs/README.zh-CN.md) | SDK interfaces, permissions, and examples |
| [Plugin SDK · English](resources/plugin-devkit/docs/README.en.md) | SDK documentation and examples |
| [Language Pack Examples and Templates](resources/language-packs/README.md) | Creating and importing external language packs |

<a id="build"></a>

## 🔧 Build from Source

DevToolSpace is built with Tauri 2, Rust, React, and TypeScript. Run the following commands from the directory containing this README and `package.json`.

Requirements include Node.js 22.18 or a newer compatible version, a stable Rust toolchain supporting the Rust 2024 edition, and the [Tauri desktop development prerequisites](https://v2.tauri.app/start/prerequisites/).

```bash
npm ci
npm run tauri dev
```

To preview the interface only, run `npm run dev`. Browser mode uses simulated execution results. Running actual commands requires the desktop application.

<details>
<summary>Linux dependencies, packaging, and plugin development commands</summary>

Essential development packages for Ubuntu / Debian:

```bash
sudo apt update
sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev libssl-dev libxdo-dev libayatana-appindicator3-dev librsvg2-dev
```

Build desktop installation packages:

```bash
npm run tauri build
```

By default, the output is written to `target/release/bundle/`. When a target platform is specified, the output is written to `target/<target-platform>/release/bundle/`.

Build standalone plugins:

```bash
npm run plugins:build
```

Then load `plugins/<plugin-name>/dist/` in DevToolSpace. Building a plugin does not automatically install it.

During development, run `npm run plugin:pyinstaller:dev` and load `plugins/pyinstaller/` in plugin developer mode. The plugin is rebuilt automatically when its source code changes. For Nuitka and Cryptography and Data Tools, use the corresponding scripts, `plugin:nuitka:dev` and `plugin:crypto-tools:dev`.

SDK documentation: [Chinese](resources/plugin-devkit/docs/README.zh-CN.md) / [English](resources/plugin-devkit/docs/README.en.md).

</details>

## Development Notes

DevToolSpace originated as a personal development tool that I independently developed using Python and PySide6. To extend its functionality, improve flexibility, and make its architecture easier to expand, I subsequently drew on the interface design proposed by [@zchasing](https://github.com/zchasing?utm_source=chatgpt.com) in the [MyDeployMate](https://github.com/Jf-JIN/MyDeployMate?utm_source=chatgpt.com) project and comprehensively restructured the application.

The current version follows an AI-assisted development workflow. I am responsible for defining the requirements and development direction. Codex is the primary tool used to implement the code, supplemented by manual coding, adjustments, and validation.

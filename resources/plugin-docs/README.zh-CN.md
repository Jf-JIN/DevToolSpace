# 独立插件

[英文版](README.en.md)

每个插件使用独立目录。宿主的 `src/plugins/` 仅负责加载、沙盒、权限、通信和窗口管理，业务代码位于各插件自己的目录中。

## 相关文档

| 文档 | 内容 |
| --- | --- |
| [PyInstaller 参数模板](pyinstaller-templates.zh-CN.md) | 模板选择、默认项、导入导出和存储 |
| [Nuitka 插件](nuitka.zh-CN.md) | 参数编辑、命令解析、模板与开发 |
| [加密与数据工具](crypto-tools.zh-CN.md) | 摘要、加密、随机数、时间和密钥模板 |
| [业务插件多语言维护](localization.zh-CN.md) | 字典、构建和语言切换边界 |
| [工程资源与迁移](../README.zh-CN.md) | 目录职责、生成文件和独立迁移 |

完整 SDK 指南：[中文版](../plugin-devkit/docs/README.zh-CN.md) · [英文版](../plugin-devkit/docs/README.en.md)。

## 插件目录

```text
my-plugin/
  manifest.json       元信息、界面扩展和页面入口
  permissions.json    权限及用途，与元信息和代码分离
  index.html          页面结构
  style.css           页面样式
  main.js             生成命令的 JavaScript
```

页面入口和资源文件路径相对于插件目录。`manifest.json` 示例：

```json
{
  "id": "example.my-plugin",
  "name": "命令生成器",
  "version": "1.0.0",
  "apiVersion": 1,
  "author": "",
  "description": "",
  "contributes": {
    "navigation": [{"id": "main", "title": "生成器", "view": "main"}]
  },
  "views": [
    {"id": "main", "title": "生成器", "html": "index.html", "css": ["style.css"], "js": ["main.js"]}
  ]
}
```

`permissions.json` 示例：

```json
[
  {"name": "ui.navigation", "reason": "工具侧栏入口"},
  {"name": "ui.clipboard", "reason": "复制生成的命令"}
]
```

JavaScript 入口通过 `window.devtoolspace` 使用 SDK，接口定义见 `src/plugin-sdk/index.ts`。支持顶层 `await`，多个 `js` 文件按清单顺序载入同一入口作用域。不要在 HTML 中内联可执行脚本，应将脚本列入清单。

需要静态模块导入、React、TypeScript 或 TSX 时，先用插件自己的构建脚本输出独立 JavaScript。`pyinstaller`、`nuitka` 和 `crypto-tools` 使用 Vite 预编译。插件开发包提供独立的 HTML/JavaScript 与 React/TypeScript 示例。

## 加载与构建

安装弹窗的“加载源码目录”只读取清单列出的文件，不扫描 Python、Conda、`node_modules` 或其他目录。普通安装加载的是快照；修改源码后需要重新加载，并确认更新和授权。开发目录模式支持监听与自动刷新，权限变化仍需重新确认。

“加载构建 JS”选择 `dist/plugin.js`，同目录必须包含 `manifest.json`、`permissions.json` 和对应 HTML/CSS 文件。

```sh
npm run plugins:build
```

构建后的 JavaScript 仅包含业务代码，清单和权限保持独立文件。可以将整个 `dist/` 文件夹压缩后迁移。旧 `.plugin.json` 包仍兼容导入；新插件开发应使用独立目录。

开发插件时，引用 `plugin-tools` 中生成的 JavaScript 和类型声明，业务源码在 `plugins` 中修改。生成库会在下次构建时被覆盖。

## ZIP 和 JSON 导入

“导入 ZIP / JSON 插件包”可以直接读取导出的 ZIP，无需手动解压。支持单插件、批量导出的多个插件、清单位于 ZIP 根目录或外包一层目录的构建产物，并兼容旧 JSON 包。导入后先审核插件信息与权限，确认后才安装或更新。ZIP 不携带已有授权、插件配置或系统凭据。

- 单次最多导入 16 个插件，每个插件仍受 1 MiB 包限制。
- ZIP 支持不压缩存储和 Deflate。压缩包及展开后的文本总计分别不得超过 16 MiB。
- 单文件最多 2 MiB，压缩包最多 2048 条目。
- 读取时检查路径、CRC、重复项和展开大小，拒绝链接、加密、分卷及 ZIP64。
- 压缩包只在内存中解析，并复用插件清单验证，不向任意路径解压。

不要打包包含 `node_modules` 或多套嵌套 `manifest.json` 的完整开发工程。旧 WebView 若不支持 Deflate，可导入本软件原生导出的 ZIP，或解压后加载目录。

## 执行与权限边界

业务 JavaScript 在无同源权限的 iframe 中运行，通过远程过程调用使用有限的前端 SDK。插件没有执行命令、SSH、Python 检测或调用任意 Rust 后端命令的接口。

插件可生成、解析和导出命令，也可在授权后向流程追加尚未执行的命令步骤。是否保存或运行由宿主用户决定。SDK 1.4 增加单独授权的系统安全存储，仅用于保护插件自己的秘密值。

## 安装存储和清理

桌面安装后，当前配置目录中的 `plugins.json` 保存安装状态和引用。实际内容位于 `plugins/<插件标识>/<内容版本>/`，清单、权限及各页面的 HTML/CSS/JavaScript 分开保存。先写入包文件，再原子提交索引。

迁移配置目录时会同时搬运对应内容。旧的合并 JSON 在启动时兼容迁移，未注册的旧快照不会执行。

卸载时先原子提交安装列表，再删除该插件全部已识别快照。更新成功后清理不再引用的版本，启动时补清理此前卸载留下的快照。有效索引仍引用的插件，包括停用插件，都会保留。

索引无效时不清理。未知源码目录和链接不会被当作可递归删除的快照。清理失败会提示，并在下次启动时重试。

## 插件多语言

SDK 1.5 提供可选 `i18n` 接口和共用翻译工具。插件自行管理语言文件，也可以保持单语言。接入时使用英文键，缺少的文案默认回退到英文。

当前三个业务插件均已接入中英文，实时跟随软件语言，语言包位于各自的 `src/locales/`。详见[业务插件多语言维护](localization.zh-CN.md)和开发包指南中的可选多语言说明。

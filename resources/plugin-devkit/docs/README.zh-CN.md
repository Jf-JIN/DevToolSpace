# DevToolSpace 插件开发

开发包包含公开 SDK、两个完整示例和中英文说明, 无需访问 DevToolSpace 代码库. `compatibility.json` 记录 SDK 版本、插件 API 版本和生成开发包的宿主版本. 

## 从 HTML / CSS / JavaScript 开始

1. 将整个 ZIP 解压到可写目录. 
2. 在软件中进入“扩展模块 → 安装插件 → 加载源码目录”, 选择 `examples/html-javascript`. 
3. 审核并批准权限, 从右侧栏打开插件. 示例支持编辑、复制命令和保存草稿, 授权独立窗口后也可以弹出. 
4. 用文本编辑器修改目录中的 `main.js`、`index.html`、`style.css`. 再次加载目录并确认更新后生效. 安装保存的是快照, 不会监视源码变化. 
5. 编写自己的插件时修改 manifest 中的 ID、名称、作者和版本. 元信息、权限、代码分别存放, 不要混在同一个文件中. 

HTML 示例无需 Node.js、npm 或编译. 宿主会提供 `window.devtoolspace` 接口, 不需要额外插入 SDK script 标签. 普通浏览器页面没有这一接口, 应在 DevToolSpace 中加载使用. 

## React / TypeScript 示例

安装 Node.js 22.12 或更新版本及 npm. 保持解压后的目录关系, 示例通过 `file:../../sdk` 使用**开发包中的本地 SDK**, 不需要宿主源码, 也不需要从 npm 下载 SDK. 

```text
cd examples/react-typescript
npm install
npm run build
```

首次安装依赖通常需要联网, 从 npm 获取 React、TypeScript、Vite 等工具. `npm run build` 先检查类型, 再输出独立插件. 加载**该示例的 dist 目录**, 或者通过“加载构建后的 JS”选择 `dist/plugin.js`. 发布时将 dist 中的清单、权限、图标、HTML、CSS 和 JS 一起交给用户. 不要将 node_modules 或整个开发包当作插件安装. 

类型通过 `import type { DevToolSpacePluginSDK } from '@devtoolspace/plugin-sdk'` 引入, 运行接口仍为 `window.devtoolspace`, SDK 没有导出客户端实例. 公共控件可从 `@devtoolspace/plugin-sdk/ui/Select.js`、`@devtoolspace/plugin-sdk/ui/MenuPicker.js` 导入, 打包时自动带入控件 CSS. 插件打包自己的 React, 不依赖宿主的全局 React. 

## 目录与清单

```text
manifest.json       元信息、可选图标、页面路径和 UI 入口
permissions.json    权限数组, 每项为 { "name": "权限名", "reason": "用途" }
icon.svg            可选的插件图标
index.html          HTML 片段, 不需要完整宿主页面
style.css           隔离页面的样式
main.js             业务脚本, 多个脚本按清单顺序加载
```

`manifest.json` 使用 `apiVersion: 1`, ID 唯一(如 `yourname.mytool`), 版本采用 `1.0.0` 格式. `views` 的元素为 `{id,title,html,css,js}`, 所有路径相对插件目录, 使用 `/` 分隔; css/js 可用数组. `navigation`、`project`、`toolbar`、`step` 中的入口使用 `{id,title,view}`, 并声明对应的 `ui.*` 权限. UI 入口统一放在右侧栏, 一个插件一个按钮, 可拥有多个页面. 

自定义图标: 在清单中设置 `"icon": "icon.svg"`, 并把 SVG 文件放入插件目录, 也可以使用目录内的子路径. 保留正确的 viewBox 和原图颜色. 不设置时显示默认插头图标. 图标最多 64 KiB, 仅支持 SVG, 以图片形式展示; 含可执行内容或外部资源的图标会回退默认图标. 发布时要带上图标文件. 源码目录清单中填写图标路径, 不直接塞 SVG 内容; 原始 SVG 仅用于软件内部兼容包. 

HTML/CSS/JS 从清单声明的文件读取, 组合成隔离页面. 使用事件监听器, 不使用 HTML 内联事件. 源码目录加载器不负责相对图片/字体请求、CDN 脚本、外部 script、fetch 或浏览器模块 import; 依赖需编译进 JS/CSS, 其他图片可内嵌为 data URL. 清单图标有专门的文件读取入口. 宿主提供 `--surface`、`--text`、`--line`、`--muted`、`--accent` 等主题变量. 

## API 说明

完整参数与返回值以 `sdk/index.d.ts`、`sdk/types.d.ts` 为准. 所有方法均返回 Promise, 调用时处理失败并显示错误或权限不足提示. 

| API | 所需权限 | 行为 |
|---|---|---|
| `context.get()` | 无额外权限 | 插件身份、授权列表、有权访问的当前项目/流程 ID 和主题 |
| `ui.notify(message)` | 无额外权限 | 简短通知 |
| `ui.openPanel(viewId)` | 无额外权限 | 打开当前插件声明的页面 |
| `ui.openSettings()` | 无额外权限 | 打开此插件的宿主设置 |
| `ui.openWindow(viewId)` | `ui.window` | 打开当前插件的独立窗口 |
| `ui.pickPath('file' 或 'directory', initialPath?)` | `ui.dialogs` | 选择路径, 取消返回 null, 不允许任意读取文件内容 |
| `ui.readText()` | `ui.dialogs` | 用户选择的文本 `{path,contents}`, 取消返回 null |
| `ui.saveText(text, filename)` | `ui.dialogs` | 用户选择导出位置, 取消返回 null; filename 不得带路径 |
| `ui.copyText(text)` | `ui.clipboard` | 复制生成的文字 |
| `workspace.listProjects()` | `workspace.read` 与项目范围 | 授权项目、流程摘要和服务器名称, 不含密码/私钥 |
| `workspace.variables(projectId)` | `workspace.variables` 与项目范围 | 项目变量、默认本地环境变量和内置变量表达式 |
| `workspace.appendCommand({projectId,flowId,name,command,cwd?,kind?})` | `workspace.write` 与项目范围 | 追加**未保存草稿步骤**, 返回 `{stepId}`; kind 为 `Cmd`、`PowerShell7` 或 `Sh` |
| `storage.get(key)` | `storage` | 此插件私有 JSON 值, 不存在则为 undefined |
| `storage.set(key,value)` / `storage.remove(key)` | `storage` | 修改此插件的私有 JSON 设置 |

UI 入口权限为 `ui.navigation`、`ui.project`、`ui.toolbar`、`ui.step`. 开发包根目录的 `permissions.json` 列出全部支持的权限及中英文用途. 只申请实际用到的权限, 清单声明不代表用户已经同意. 用户可能拒绝授权、缩小项目范围或禁用插件, 可通过 `context.get().permissions` 调整 UI, 并始终捕获调用失败. 更新或撤销授权后应重新打开页面. 

插件**没有**后端执行、SSH、解释器探测、任意文件系统、Shell 或 PyInstaller 构建接口. 插件负责生成/复制/导出命令, 或追加草稿步骤, 由用户审阅后在宿主中运行. 路径选择器不等于文件系统访问权, 不要调用 Tauri IPC 或父窗口内部对象. 开发包不包含用户配置、凭据或已安装插件. 

## 限制、发布与排查

### 本地计算与秘密值（SDK 1.4+）

`compute.local` 允许隔离页面内的 WebAssembly 和 blob Web Worker，不授予联网、Shell、SSH 或任意文件系统权限。未实际授权时，子页面 CSP 拒绝 Worker 和 WASM 编译。将 Worker 内联打包以保持插件独立；结束耗时任务时直接终止专用 Worker。

`storage.secrets` 对应可选的 `sdk.secrets.get(key)`、`set(key, string)`、`remove(key)`。先检查 `context.capabilities?.secureStorage`，处理未授权、系统凭据库锁定或不可用，不能静默改存普通 JSON。宿主按调用插件身份绑定命名空间，异步调用返回前再次检查权限。原生层用系统凭据库中的随机密钥保护每个插件的加密保险箱：Windows 凭据库、macOS Keychain、Linux Secret Service。不提供任意后端命令接口。

```js
const context = await window.devtoolspace.context.get();
if (!context.capabilities?.secureStorage || !context.permissions.includes('storage.secrets')) {
  throw new Error('当前桌面环境未提供安全存储，或尚未授权');
}
// 仅在用户主动选择“记住”时写入。
await window.devtoolspace.secrets.set('my-key', passwordInputValue);
const restored = await window.devtoolspace.secrets.get('my-key'); // string | null
await window.devtoolspace.secrets.remove('my-key');
```

秘密值 key 沿用普通存储的标识规则；单值最多 16 KiB、每插件最多 128 项，序列化后总计最多 64 KiB。模板名称、算法等非秘密信息另存 `storage`。密钥值不写入普通插件状态或正常调用日志。迁移配置目录只复制密文，系统凭据仍属于原用户与设备；卸载清理此插件的保险箱与凭据。浏览器预览不提供持久秘密值。获授权插件仍可在解锁后读取自己的秘密值到内存，应审阅插件来源和更新。

- 插件 API 必须与宿主一致; SDK 版本与 API 版本是不同概念. 可选清单图标由导出该开发包的宿主版本支持, 面向其他版本时请核对 compatibility.json. 
- 单个插件包最多 1 MiB、8 个页面; 每页 HTML/CSS/JavaScript 分别最多 200,000/100,000/800,000 字符, 原生目录读取另有总计 2 MiB 限制. 发布目录不包含 node_modules、源码映射等构建缓存. 
- 文本导入、导出和复制有 64 KiB 限制. 私有存储的 key 最多 80 字符, 只用字母、数字、`_`、`-`、`.`; 值使用可序列化的 JSON 数据. 
- 导入格式错误在安装预览中处理; 运行错误和调用记录可在插件“设置 → 调用与记录”中查看. 插件内部保留状态区域, 显示被拒绝的调用. 
- 可将可安装目录打成 ZIP 传给别人, 用户解压后加载目录; 也可以安装后通过软件导出插件. 旧 JSON 包保留兼容, 新插件应保持清单、权限和代码分离. 
- 独立窗口使用相同插件身份、授权和私有存储. 示例修改命令不会执行命令, 复制后仍需自行审阅再运行. 

## 插件可选多语言（SDK 1.5+）

插件可以保持单语言。读取当前语言不需要新增权限；启用插件翻译不会修改宿主语言，也不会向宿主注册语言包。

```js
const sdk = window.devtoolspace;
const locale = sdk.i18n?.getLocale(); // 同步：{ id, name, nativeName, direction, revision? }
const context = await sdk.context.get(); // 也可读取 context.locale
const stop = sdk.i18n?.onLocaleChange(locale => console.log(locale.id));
// 不再需要通知时：stop?.()
```

插件入口执行前已初始化当前语言。停靠面板和独立窗口都会收到推送，切换语言不会重启插件或重置表单。`revision` 用于当前宿主会话内的事件排序，不是语言包版本。接口只读；兼容旧宿主时检查可选 API 是否存在。

可选共用翻译工具负责查找、回退、占位符和订阅，插件只管理自己的字典：

```js
const language = sdk.i18n.createTranslator({
  messages: {
    'en-US': { 'Save': 'Save', 'Hello {name}': 'Hello {name}' },
    'zh-CN': { 'Save': '保存', 'Hello {name}': '你好，{name}' }
  }
});
function render() {
  button.textContent = language.t('Save');
  greeting.textContent = language.t('Hello {name}', {name: userName});
  document.documentElement.lang = language.getResolvedLocale();
  document.documentElement.dir = language.getDirection();
}
render();
const stopRender = language.subscribe(render);
// 页面不再使用时：stopRender(); language.dispose();
```

字典按插件、翻译器实例隔离，建议 key 使用英文。查找顺序为匹配语言及兼容地区父级 → 英文（默认 `en-US`）→ 原始 key；不会把繁体自动换成简体，也不会因外部语言缺 key 而回退中文。可显式设置 `fallbackLocale` 改变默认回退语言。支持 `{0}`、`{1}` 和 `{name}` 占位符，只替换一次，返回普通文本；使用 React 文本或 `textContent`，不要写入 `innerHTML`。

React 从 `@devtoolspace/plugin-sdk/ui/useTranslation.js` 导入 `useTranslation`，创建稳定的翻译器后使用 `const {t, locale, resolvedLocale, direction} = useTranslation(language)`。Hook 负责订阅和清理，支持 StrictMode；`locale` 是宿主选择，`resolvedLocale` 是插件实际使用的字典。需要时给自己的根元素设置 `lang`/`dir`。系统不扫描 DOM，也不自动改写用户输入。

语言文件由插件维护：HTML 示例按清单先加载 `locales/en-US.js`、`locales/zh-CN.js`，再加载 `main.js`；React 示例直接导入 `src/locales/` 中的 JSON。插件自己的外部 JSON 包可通过已有的用户文件选择接口 `ui.readText()` 读取，再调用 `language.addMessages(pack.id, pack.messages)` 注册；如需跨重启保留，可用本插件的普通 `storage` 保存并在启动时恢复。`removeMessages(id)` 移除该实例中的字典。这些操作不向软件设置增加语言，不读取任意路径，也不联网下载翻译。

每实例最多 128 种语言，每语言最多 4096 条、1 MiB，单个 key/值最多 8192 字符；ID 和字典会验证。插件清单中的静态名称仍属于元信息；翻译器处理插件主动传入的界面文本，外部工具的原始错误和用户数据由各自生产者负责。

## 更新 SDK

从新版软件重新导出开发包, 比较 compatibility.json, 替换本地 sdk 目录后在 React 示例中重新 npm install. 替换示例前先把自己的插件放到单独目录保存. 整个过程无需拉取代码库. 

## 开发者模式、自动刷新和调试

桌面版“扩展模块”页开启“开发者模式”, 再点击“加载开发目录”, 选择包含 manifest.json 的目录: HTML 示例直接选源码目录, React 示例先构建一次后选 dist. 仍需经过权限审核. 目录授权仅对本次软件会话有效, 约每秒检查一次清单声明的文件, 软件不会替你运行编译或 Shell 命令. 

保存 HTML/CSS/JavaScript 后会重载页面. 脚本可拆成多个文件, 在 js 数组中按顺序声明. 清单损坏、文件缺失或构建尚未完成时保留上一份可用安装快照, 并显示读取错误; 修复后自动更新, 也可点击“重新读取开发文件”. “自动刷新”复选框可暂停单个目录; 解除关联保留安装快照; 关闭开发者模式暂停全部目录. 重启软件后需重新选择目录. 

React/TypeScript 示例在 examples/react-typescript 下首次 npm install, 然后运行 npm run dev 并保持终端开启. 监听器在源码、样式、清单和权限文件变化后重新编译, 语法或构建失败显示在该终端. 宿主读取新的构建输出, 不必每次手动重新安装. npm run build 用于带类型检查的发布构建; dev 监听主要转译 TS/TSX, 类型问题可另外运行 npm run typecheck 检查. 

当前是**整个插件页面重新加载**, 不是 React Fast Refresh: 未保存的页面输入会重置, 插件私有存储保留, 更新时独立窗口会关闭, 更新后可重新打开. 权限声明改变时暂停应用新代码, 点击“确认权限”重新审核; 确认前继续使用旧代码和旧授权. 改变插件 ID 需要另外加载, 不会静默增加权限. 

“调试工具”打开桌面 WebView 的检查器. Console 的执行上下文选择对应插件 iframe; Sources 中的开发文件位于 devtoolspace-plugin://插件ID/ 下. 纯 JavaScript 按原文件映射; React 的开发构建生成带原始 TS/TSX 内容的 plugin.js.map. 映射仅在当前开发会话中使用, 以 data URL 嵌入, 不写入已安装插件包. 开发构建保持压缩以满足大小限制, 通过 Source Map 查看源码、设置断点和定位错误. 独立窗口同样收到调试映射, 开发者模式下可从插件设置的已打开窗口列表打开该窗口的检查器. 浏览器预览使用浏览器自身的开发者工具; 开发目录授权使用桌面版. 

开发调试仍保留权限检查和 iframe 隔离. 新增的是宿主开发工具, 不新增插件 SDK 后端调用或任意文件系统权限. 

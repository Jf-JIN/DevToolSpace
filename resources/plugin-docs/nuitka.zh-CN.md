# Nuitka 插件

[英文版](nuitka.en.md) · [插件文档](README.zh-CN.md)

独立插件标识为 `devtoolspace.nuitka`，版本为 `1.1.0`。交互方式与 PyInstaller 插件相近，但使用 Nuitka 自己的命令语法、参数和私有存储。宿主不会自动安装或启用它。

界面支持中文与英文，跟随软件语言即时切换；201 个参数的标签与帮助、导入和模板弹窗均已接入。字典位于插件的 `src/locales/`。命令行参数、用户输入和模板名称不翻译，见[多语言维护](localization.zh-CN.md)。

## 安装和开发

在扩展模块页加载构建后的 `plugins/nuitka/dist/`，或导入该插件的安装包。批准所需权限后，右侧栏出现 Nuitka 图标，可打开侧栏或独立窗口。

开发模式选择 `plugins/nuitka/`，在应用工程根目录运行：

```sh
npm run plugin:nuitka:dev
```

编辑 `src/` 中的 TypeScript、TSX 或 CSS，构建监听会更新 `dist/`，宿主的目录自动刷新随后加载新结果。`dist/` 和 `plugin.generated.json` 是生成文件，不应直接编辑。修改权限仍需用户重新确认。

| 操作 | 命令 |
| --- | --- |
| 构建 Nuitka 插件 | `npm run plugin:nuitka` |
| 构建全部业务插件及安装包 | `npm run plugins:build` |
| Nuitka 专项测试 | `npm run test:nuitka` |

PyInstaller 的构建和开发监听入口仍独立保留。

## 使用

1. 选择 Python、入口脚本或包目录，以及工作目录。包模式可以使用系统文件夹选择器，无需自动搜索 Python、Conda 或 Nuitka 安装目录。
2. 快速配置可选择编译模式、输出文件、输出目录、平台控制台、图标和常用选项。资源、模块和 Nuitka 插件提供快捷列表。
3. 精细配置覆盖所附 `nuitka--help.txt` 的 201 个选项，分为 15 类，支持跨分类搜索、已配置筛选和按条件显示的单项重置。悬停查看提示；省略的参数使用 Nuitka 自身默认值。选择平台只调整界面，不代表具备跨平台编译环境。
4. 命令页可复制命令，导出 CMD、PowerShell 或 SH 脚本，或选择项目和流程后追加为未保存的本地命令步骤。脚本处理工作目录和退出状态传递。
5. 参数模板支持选取字段、另存、编辑、用当前参数更新、复制、删除、默认模板及 JSON 导入导出。载入后的参数可临时修改。默认不保存入口与工作目录，已有草稿优先恢复。

编译模式使用 `--mode`，包含 `accelerated`、`standalone`、`onefile`、`app`、`app-dist`、`module`、`package` 和 `dll`；最后一种在所附帮助中标为开发中。多个入口使用 `--main` 列表，不能同时填写位置入口。`--run` 和其后的运行参数仅出现在生成的命令中，不会由插件执行。

公司、产品、文件版本、说明、版权和商标通过 Nuitka 原生参数设置，位于“版本信息”分类。图标、签名和安装包选项在各自分类中。插件不会生成 PyInstaller 的版本资源文件或 SPEC。

## 命令导入

可以粘贴命令或选择命令文件。解析器识别 `nuitka`、`nuitka-run` 和 `python -m nuitka`，包括 Python 启动参数，并支持旧版的 `--standalone`、`--onefile`、`--module` 和 `--package` 写法。存在多个命令时，先选择其中一条再导入。

支持静态解析 CMD 的 `set`、PowerShell 简单赋值、SH 的 `export`，以及 `cd`、`pushd`、`popd`、续行和引号。可以手动补充变量，也可在授权后读取项目变量。不执行前置命令、Python、Shell 表达式或命令替换。无法静态还原的变量需补齐后才能生成命令。

未知选项、缺值、错误枚举、错误数值和明显冲突会拒绝导入。跨版本、编译器和包的运行时条件最终由对应 Nuitka 环境验证。参数范围以随附帮助快照为准，不覆盖快照中没有的商业选项或额外插件选项。

数据映射使用 `SOURCE=TARGET`，递归文件可用 `SOURCE=TARGET=PATTERN`。保留通配符、Nuitka 的 `{MAIN_DIRECTORY}` 等占位符和单文件路径模板，目标必须留在分发目录内。Windows ICO 路径后可附 `#正整数` 索引。

路径选择不等于文件系统访问权限。插件不能任意读取文件或执行后端命令，因此不报告“文件存在检查通过”。导入结果会说明尚未验证存在性；“引用路径”列出按工作目录还原的路径、输出项、模式及占位符，供用户审核。

## 存储与模板格式

当前草稿为 `nuitka.config`，模板库为 `nuitka.templates.v1`，存于 Nuitka 插件的私有存储，不读取或覆盖 PyInstaller 数据。模板格式标识为 `devtoolspace.nuitka.templates`，最多 20 个，总计 60 KiB。导入追加新标识，不覆盖已有模板或自动改变默认项。

```json
{
  "schemaVersion": 1,
  "format": "devtoolspace.nuitka.templates",
  "defaultId": "windows-gui",
  "templates": [{
    "id": "windows-gui",
    "name": "Windows 单文件图形程序",
    "values": {
      "platform": "windows",
      "shell": "powershell",
      "options": {
        "mode": "onefile",
        "windows-console-mode": "disable",
        "enable-plugins": ["pyside6"],
        "remove-output": true,
        "output-filename": null
      }
    }
  }]
}
```

`options` 使用不带 `--` 的参数名。开关为布尔值，单值为字符串，可重复项为字符串数组。`null` 清除此显式参数，省略表示不覆盖。基础字段还包括 `mode`、`inputs`、`cwd`、`runArgs` 及成对的 `python` 和 `launcher`。基础字段 `mode` 表示快速或精细界面，即 `quick` 或 `fine`，与 `options.mode` 的编译模式不同。

## 文件结构

以下路径相对于 `plugins/nuitka/`：

| 路径 | 职责 |
| --- | --- |
| `manifest.json` | 元信息、图标和界面入口 |
| `permissions.json` | 权限请求，不包含后端执行权限 |
| `src/NuitkaPlugin.tsx` | 快速、精细、命令、项目步骤及私有草稿交互 |
| `src/model.ts` | 草稿、参数类型、资源映射、基本合法性和参数数组 |
| `src/command.ts`、`src/shell.ts` | 不执行代码的命令解析、变量还原、格式化和脚本导出 |
| `src/OptionValuesEditor.tsx` | 列表、资源映射和路径选择 |
| `src/ImportCommand.tsx` | 导入审核和变量补充 |
| `src/templates.ts`、`src/TemplateManager.tsx` | 模板、默认项、导入导出和冲突检测 |
| `src/controls.tsx`、`src/access.tsx`、`src/nuitka.css` | 插件控件、权限提示和主题布局 |
| `scripts/update-options.mjs` | 从提供的帮助文件生成参数目录，附加中文名称、控件类型和枚举元数据 |
| `src/options.generated.json` | 帮助参数目录和快照 SHA-256 |
| `src/options.ts` | 参数类型与分类 |
| `build.mjs` | 构建资源包并支持监听；SDK 来自宿主生成的 `plugin-tools` |

原始 HTML 手册、文本帮助和 `nuitka.svg` 保留为参考资料及图标。手册不会作为脚本执行，也不会直接嵌入插件页面。

更新帮助文件后，运行一次插件构建即可重新生成目录。新增选项、分类或语法需要在生成脚本中补充标签和语义元数据，不应将所有新参数都当作普通字符串，从而忽略重复值、枚举或校验。

## 验证范围

本地测试覆盖帮助目录、201 个参数在三种 Shell 间往返的 603 种组合、无执行的前置语句与变量解析、错误输入拒绝、模板隔离、资源审核、201 个界面控件、权限拒绝、草稿恢复，以及真实浏览器的内容安全策略、主题、侧栏和独立窗口。

这些验证没有运行 Python 或 C 编译器，没有进行真实 Nuitka 编译，也没有修改用户应用数据目录中的插件安装或配置。

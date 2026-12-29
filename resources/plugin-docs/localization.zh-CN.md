# 业务插件多语言维护

[英文版](localization.en.md) · [插件文档](README.zh-CN.md)

PyInstaller、Nuitka、加密与数据工具跟随 DevToolSpace 当前语言。每个插件维护自己的 `src/locales/en-US.json` 和 `src/locales/zh-CN.json`；不支持的语言以及缺少的文案键回退到英文。插件字典不会注册到宿主的语言列表。

## 编辑与构建

1. 在插件的 `src/locales/` 中维护字典。键使用英文，同一个键在不同语言中表示同一条文案。保留 `{0}`、`{1}` 等占位符，不直接拼接用户输入。
2. PyInstaller 和 Nuitka 的参数标签、帮助分别使用 `option.<参数名>.label` 和 `option.<参数名>.hint`。不要通过修改 `options.ts` 中的命令行参数名或枚举值来翻译界面。
3. 界面调用插件的 `usePluginText()`。公共 SDK 提供 `sdk.i18n.createTranslator()` 和 `useTranslation()`。已有中文源标签通过插件本地适配器映射至英文键，新增文案优先直接使用英文键。
4. 增加语言时导入自己的 JSON，在 `src/localization.tsx` 的 `messages` 中注册；加密工具对应文件为 `localization.ts`。使用 SDK 的语言匹配、变更订阅和回退机制，无需轮询宿主。
5. 在应用工程根目录运行 `npm run plugins:typecheck` 和 `npm run plugins:build`。开发时也可使用 `npm run plugin:pyinstaller:dev`、`npm run plugin:nuitka:dev` 或 `npm run plugin:crypto-tools:dev`。修改源文件，不直接编辑 `dist/plugin.js`。
6. 已安装包是快照，构建后需要更新安装；开发目录模式可以自动刷新构建结果。

## 数据边界

语言只影响界面。模板名称、路径、命令、版本资源字段值、明文、密文和计算结果不会被翻译。切换语言不会重载插件或清空编辑草稿，也不会改变生成的命令。版本资源文件的语言标识由用户单独配置。

完整 SDK 指南：[中文版](../plugin-devkit/docs/README.zh-CN.md) · [英文版](../plugin-devkit/docs/README.en.md)。

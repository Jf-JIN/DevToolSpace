# Business plugin localization

[Chinese version](localization.zh-CN.md) · [Plugin documentation](README.en.md)

PyInstaller, Nuitka, and Crypto Tools follow the current DevToolSpace language. Each plugin maintains its own `src/locales/en-US.json` and `src/locales/zh-CN.json`. Unsupported languages and missing message keys fall back to English. Plugin dictionaries do not register languages in the host's language list.

## Editing and building

1. Maintain dictionaries in the plugin's `src/locales/` directory. Use English keys with the same meaning across languages. Preserve numbered placeholders such as `{0}` and `{1}` instead of concatenating user input.
2. PyInstaller and Nuitka option labels and help use `option.<flag>.label` and `option.<flag>.hint`. Do not translate CLI option names or enum values in `options.ts`.
3. UI components call the plugin's `usePluginText()`. The shared SDK provides `sdk.i18n.createTranslator()` and `useTranslation()`. Existing Chinese source labels are mapped to English keys by a plugin-local adapter; use English keys directly for new messages.
4. To add a language, import its JSON dictionary and register it in `messages` in `src/localization.tsx`, or `localization.ts` for Crypto Tools. Use the SDK's language matching, change subscriptions, and fallback mechanism instead of polling the host.
5. Run `npm run plugins:typecheck` and `npm run plugins:build` from the application project root. For development, use `npm run plugin:pyinstaller:dev`, `npm run plugin:nuitka:dev`, or `npm run plugin:crypto-tools:dev`. Edit source files rather than `dist/plugin.js`.
6. Installed packages are snapshots and must be updated after a build. Development directory mode can reload rebuilt files automatically.

## Data boundaries

Only UI text changes. Template names, paths, commands, version-resource values, plaintext, ciphertext, and results remain unchanged. Changing language does not reload the plugin, reset drafts, or alter generated commands. Language identifiers in version-resource files remain user-controlled.

Full SDK guides: [English](../plugin-devkit/docs/README.en.md) · [Chinese](../plugin-devkit/docs/README.zh-CN.md).

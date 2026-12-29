# Independent plugins

[Chinese version](README.zh-CN.md)

Each plugin has its own directory. The host's `src/plugins/` handles loading, sandboxing, permissions, communication, and windows. Business logic belongs in each plugin's directory.

## Related documentation

| Document | Contents |
| --- | --- |
| [PyInstaller parameter templates](pyinstaller-templates.en.md) | Template fields, defaults, import/export, and storage |
| [Nuitka plugin](nuitka.en.md) | Option editing, command parsing, templates, and development |
| [Crypto Tools](crypto-tools.en.md) | Digests, encryption, random values, time, and key templates |
| [Business plugin localization](localization.en.md) | Dictionaries, builds, and language boundaries |
| [Project resources and migration](../README.en.md) | Directory responsibilities, generated files, and standalone migration |

Full SDK guides: [English](../plugin-devkit/docs/README.en.md) · [Chinese](../plugin-devkit/docs/README.zh-CN.md).

## Plugin directory

```text
my-plugin/
  manifest.json       Metadata, UI contributions, and view entry points
  permissions.json    Permissions and purposes, separate from metadata and code
  index.html          Page structure
  style.css           Page styles
  main.js             JavaScript that generates commands
```

Entry points and resource paths are relative to the plugin directory. Example `manifest.json`:

```json
{
  "id": "example.my-plugin",
  "name": "Command generator",
  "version": "1.0.0",
  "apiVersion": 1,
  "author": "",
  "description": "",
  "contributes": {
    "navigation": [{"id": "main", "title": "Generator", "view": "main"}]
  },
  "views": [
    {"id": "main", "title": "Generator", "html": "index.html", "css": ["style.css"], "js": ["main.js"]}
  ]
}
```

Example `permissions.json`:

```json
[
  {"name": "ui.navigation", "reason": "Add a tool rail entry"},
  {"name": "ui.clipboard", "reason": "Copy generated commands"}
]
```

JavaScript entry points use the SDK through `window.devtoolspace`; interfaces are defined in `src/plugin-sdk/index.ts`. Top-level `await` is supported. Multiple `js` files load in manifest order into the same entry scope. List executable scripts in the manifest instead of embedding them in HTML.

For static module imports, React, TypeScript, or TSX, use the plugin's own build script to produce standalone JavaScript. `pyinstaller`, `nuitka`, and `crypto-tools` are precompiled with Vite. The plugin development kit includes separate HTML/JavaScript and React/TypeScript examples.

## Loading and building

Loading a source directory from the installation dialog reads only files listed in the manifest. It does not scan Python, Conda, `node_modules`, or other directories. A normal installation loads a snapshot; after editing source, reload it and confirm the update and permissions. Development directory mode supports watching and automatic reload, while permission changes still require confirmation.

To load built JavaScript, select `dist/plugin.js`. The same directory must contain `manifest.json`, `permissions.json`, and the corresponding HTML/CSS files.

```sh
npm run plugins:build
```

Built JavaScript contains only business code; manifests and permissions remain separate files. The complete `dist/` directory can be archived for transfer. Legacy `.plugin.json` packages remain importable; new plugins should use independent directories.

Reference the generated JavaScript and type declarations in `plugin-tools`, and edit business code under `plugins`. Generated libraries are overwritten by the next build.

## ZIP and JSON import

The ZIP/JSON import action reads exported ZIP files directly without manual extraction. It supports a single plugin, multiple plugins from a batch export, and build artifacts with their manifest at the archive root or inside one wrapper directory. Legacy JSON packages remain supported. Plugin information and permissions are reviewed before installation or update. Archives do not carry existing grants, plugin settings, or system credentials.

- Import at most 16 plugins at once. Each plugin remains subject to the 1 MiB package limit.
- ZIP supports Store and Deflate. The archive and its expanded text each have a 16 MiB total limit.
- Each file is limited to 2 MiB, with at most 2048 archive entries.
- Reading checks paths, CRCs, duplicates, and expanded sizes. Links, encrypted archives, multipart archives, and ZIP64 are rejected.
- Parsing takes place in memory and reuses manifest validation; files are not extracted to arbitrary paths.

Do not archive an entire development project containing `node_modules` or multiple nested manifests. On an older WebView without Deflate support, import a ZIP exported natively by this app, or extract it and load the directory.

## Execution and permission boundaries

Business JavaScript runs in an iframe without same-origin privileges and accesses a limited frontend SDK through RPC. Plugins have no API for executing commands, SSH, Python installation detection, or arbitrary Rust backend commands.

Plugins can generate, parse, and export commands, or append unexecuted command steps to a workflow after authorization. The host user decides whether to save or run them. SDK 1.4 introduced separately authorized system secure storage solely for a plugin's own secrets.

## Installed content and cleanup

After desktop installation, `plugins.json` in the current configuration directory stores installation state and references. Content lives under `plugins/<plugin-id>/<content-version>/`, with separate manifests, permissions, and view HTML/CSS/JavaScript files. Package files are written first, then the index is committed atomically.

Moving the configuration directory also moves corresponding plugin content. Legacy combined JSON is migrated on startup. Unregistered old snapshots are not executed.

Uninstallation first commits the installation list atomically, then removes all recognized snapshots for that plugin. Successful updates remove unreferenced versions, and startup retries cleanup of snapshots left by previous uninstalls. Plugins still referenced by a valid index, including disabled plugins, are retained.

No cleanup occurs with an invalid index. Unknown source directories and links are not treated as recursively removable snapshots. Cleanup failures are reported and retried on the next startup.

## Plugin localization

SDK 1.5 provides an optional `i18n` API and shared translation tools. Plugins manage their own language files and may remain single-language. Integrations use English keys and fall back to English for missing messages.

All three current business plugins support Chinese and English and follow host language changes immediately. Their dictionaries live in their own `src/locales/` directories. See [business plugin localization](localization.en.md) and the development kit guide's optional localization documentation.

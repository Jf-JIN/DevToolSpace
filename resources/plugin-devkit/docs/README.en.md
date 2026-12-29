# DevToolSpace plugin development

This development kit is self-contained with respect to DevToolSpace: it contains the public SDK, two examples and these instructions. No access to the application source repository is needed. Read `compatibility.json` for the SDK version, plugin API version and host version used to generate this kit.

## First plugin: HTML / CSS / JavaScript

1. Extract the entire ZIP into a writable directory.
2. In DevToolSpace, open Extensions → Install plugin → Load source directory. Select `examples/html-javascript`.
3. Review and approve its permissions. Click its icon in the right tool rail. Edit a command, copy it or remember the draft. The header and example also support a separate window if you grant `ui.window`.
4. Edit `main.js`, `index.html` and `style.css` in that folder with any text editor. To update the installed plugin, load the folder again and approve the update. Installation takes a snapshot; it does not watch your source files.
5. Before distributing your own plugin, change its manifest ID, name, author and version. Keep metadata in `manifest.json`, permission requests in `permissions.json`, and code in its own files.

The HTML example needs no Node.js, npm or build step. Its `window.devtoolspace` bridge is supplied by the app. A normal browser tab does not supply that bridge, so open the example through DevToolSpace to use host APIs.

## React / TypeScript example

Use Node.js 22.12 or newer and npm. Keep the extracted layout intact: the example uses the **local** package `file:../../sdk`, not a registry SDK or a path into the application repository.

```text
cd examples/react-typescript
npm install
npm run build
```

The first install normally needs internet access to obtain React, TypeScript and Vite from the npm registry. The SDK itself is already in this kit. `npm run build` first checks types, then writes a standalone plugin to `dist`. Install **that dist folder**, or use Load built JavaScript and select `dist/plugin.js`. Distribute all files from dist together, including manifest, permissions, icon, HTML and CSS. Do not select node_modules or the whole development kit as an installable plugin.

Import types with `import type { DevToolSpacePluginSDK } from '@devtoolspace/plugin-sdk'`. The runtime API is still `window.devtoolspace`; the SDK does not export a client instance. Shared React controls are available at `@devtoolspace/plugin-sdk/ui/Select.js` and `@devtoolspace/plugin-sdk/ui/MenuPicker.js`. The controls include their CSS when bundled. Every plugin bundles its own React; no host React global is assumed.

## Files and manifest

```text
manifest.json       identity, optional icon, views and UI contributions
permissions.json    array of { "name": "permission.token", "reason": "purpose" }
icon.svg            optional SVG artwork
index.html          HTML fragment, rather than a complete host page
style.css           styles for this plugin's isolated frame
main.js             JavaScript; scripts run in manifest order
```

`manifest.json` uses `apiVersion: 1`. IDs are unique, for example `yourname.mytool`; versions use `1.0.0` form. `views` is an array of `{id,title,html,css,js}`. Paths are relative to the selected plugin folder, with `/` separators. `css` and `js` may be arrays. Contributions in `navigation`, `project`, `toolbar` and `step` use `{id,title,view}` and require the matching `ui.*` permission. Their UI appears in the right tool rail; one plugin has one button and may offer multiple views.

For a custom tool-rail and catalogue icon, set `"icon": "icon.svg"` in the manifest and put that SVG in the plugin folder. Nested relative paths are supported. Keep the viewBox and desired artwork colors in the SVG. Omit `icon` to use the default plug icon. Icons are limited to 64 KiB, must be SVG, and are rendered as images; active content and external resources are rejected and fall back to the default icon. Include the icon file when distributing the plugin. Do not put SVG markup in the folder manifest; raw SVG is only an internal compatibility-package representation.

HTML/CSS/JS are read from the paths declared in the manifest and combined into an isolated view. Use DOM event listeners rather than inline handlers. Relative image/font fetches, external script tags, CDN imports, fetch requests and browser module imports are not part of this source-folder loader. Bundle dependencies into your plugin JS/CSS and use embedded data URLs for other assets. Only the optional manifest icon has a dedicated file loader. Theme variables are supplied by the host, including `--surface`, `--text`, `--line`, `--muted` and `--accent`.

## API reference

The definitive argument and result types are in `sdk/index.d.ts` and `sdk/types.d.ts`. All methods return promises. Catch rejected promises to show errors and permission denials in your UI.

| API | Permission | Result / behavior |
|---|---|---|
| `context.get()` | no extra permission | plugin identity, granted permissions, authorized current project/flow IDs and theme |
| `ui.notify(message)` | no extra permission | show a short notification |
| `ui.openPanel(viewId)` | no extra permission | open one of this plugin's declared views |
| `ui.openSettings()` | no extra permission | open this plugin's host settings |
| `ui.openWindow(viewId)` | `ui.window` | open this plugin's view in a separate window |
| `ui.pickPath('file' or 'directory', initialPath?)` | `ui.dialogs` | chosen path, or null on cancel; does not read arbitrary file contents |
| `ui.readText()` | `ui.dialogs` | user-selected `{path,contents}`, or null on cancel |
| `ui.saveText(text, filename)` | `ui.dialogs` | chosen destination, or null on cancel; filename must not contain a path |
| `ui.copyText(text)` | `ui.clipboard` | copy generated text |
| `workspace.listProjects()` | `workspace.read` + project scope | authorized project IDs/names, flow summaries and server names; no passwords or keys |
| `workspace.variables(projectId)` | `workspace.variables` + project scope | project variables, default local environment and built-in variable expressions |
| `workspace.appendCommand({projectId,flowId,name,command,cwd?,kind?})` | `workspace.write` + project scope | append an **unsaved draft** command step; returns `{stepId}`; kind is `Cmd`, `PowerShell7` or `Sh` |
| `storage.get(key)` | `storage` | this plugin's stored JSON value, or undefined |
| `storage.set(key,value)` / `storage.remove(key)` | `storage` | change this plugin's private JSON settings |

UI placement tokens are `ui.navigation`, `ui.project`, `ui.toolbar`, `ui.step`. The exported `permissions.json` lists all supported tokens and their purposes in both languages. Request only what your plugin uses. Declaration is not approval: users can deny permissions, restrict project access or disable the plugin. Check `context.get().permissions` when useful, and always handle call failures. After revocation or upgrade, reopen the view before making more calls.

There is **no** backend execution, SSH, interpreter detection, arbitrary filesystem, shell or PyInstaller-build API for plugins. Generate/copy/export commands, or add a draft step for the user to review and run in the host. A path picker is not a filesystem permission. Do not access Tauri IPC or parent-window internals. The development kit does not contain user configuration, credentials or installed plugins.

## Limits, packaging and debugging

### Local compute and secure values (SDK 1.4+)

`compute.local` permits WebAssembly and blob Web Workers inside the isolated view. It does not grant network, shell, SSH or arbitrary filesystem access. Without this actual grant the child CSP blocks workers and WASM compilation. Bundle workers inline for a self-contained plugin. Stop an expensive calculation by terminating its dedicated worker.

`storage.secrets` grants the optional `sdk.secrets.get(key)`, `set(key, string)` and `remove(key)` API. Check `context.capabilities?.secureStorage` and handle missing/locked system stores; never silently store a secret in ordinary JSON settings. Calls are scoped to the calling plugin ID and rechecked after asynchronous work. The native host protects an encrypted per-plugin vault using an OS credential-store key (Windows Credential Manager, macOS Keychain, Linux Secret Service). There is no general backend command API.

```js
const context = await window.devtoolspace.context.get();
if (!context.capabilities?.secureStorage || !context.permissions.includes('storage.secrets')) {
  throw new Error('Desktop secure storage is unavailable or not authorized');
}
// Invoke only after the user deliberately chooses to remember this value.
await window.devtoolspace.secrets.set('my-key', valueFromPasswordInput);
const restored = await window.devtoolspace.secrets.get('my-key'); // string | null
await window.devtoolspace.secrets.remove('my-key');
```

Secret keys follow normal storage-key syntax. Values are at most 16 KiB, with up to 128 entries and 64 KiB total serialized secret data per plugin. Save template names/algorithm choices separately in `storage`. Secrets never appear in plugin JSON state or normal call results logs. Configuration relocation copies ciphertext; credentials remain tied to the original OS user/device. Plugin removal cleans its encrypted vault and credential entry. Browser preview does not provide persistent secure values. An authorized plugin can access its unlocked values in memory, so review plugin code and updates.

- Plugin API version must match the host; SDK version and plugin API version are separate. Optional manifest icons are supported by the host that exported this kit. Consult compatibility.json before targeting another release.
- A plugin package is at most 1 MiB, with up to 8 views; each view has at most 200,000 HTML, 100,000 CSS and 800,000 JavaScript characters. The native directory reader also limits total input to 2 MiB. Keep builds small and omit source maps and node_modules from distribution.
- Text imports/exports and copied text are bounded by the bridge (64 KiB text limit). Storage keys are at most 80 characters using letters, numbers, `_`, `-` and `.`; store JSON-compatible values.
- Debug installation errors in the install preview; view errors and permission-related call results are available under the plugin's Settings → Calls and log. Keep a status area in your plugin to display rejected calls.
- Share an installable directory (ZIP it for transport) or export the installed plugin through DevToolSpace. Recipients can extract a directory ZIP and load it using Install plugin. The legacy JSON export is supported for compatibility; new work should keep manifest, permissions and code separate.
- A separate window uses the same plugin identity, grants and private storage. Changing a command in an example never executes it. Copying is deliberate; review a command before running it elsewhere.

## Optional plugin localization (SDK 1.5+)

Plugins may remain monolingual. No new permission is needed to read the host's current locale; adopting localization never changes the host language or registers a host language pack.

```js
const sdk = window.devtoolspace;
const locale = sdk.i18n?.getLocale(); // synchronous: { id, name, nativeName, direction, revision? }
const context = await sdk.context.get(); // context.locale is also available
const stop = sdk.i18n?.onLocaleChange(locale => console.log(locale.id));
// When your view no longer needs notifications: stop?.()
```

`getLocale()` is seeded before the plugin entry runs. Notifications are pushed to docked and separate windows, without restarting the view or resetting form values. `revision` orders updates within a host session; it is not a language-pack version. The API is read-only. Check its presence to support older hosts.

Use the optional shared translator instead of implementing lookup, fallback, formatting and subscriptions yourself:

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
// On teardown: stopRender(); language.dispose();
```

Dictionaries belong to the plugin and to each translator instance. Keep English source keys. Lookup tries the matching locale and compatible regional parents, then English (`en-US` by default), then the original key. Simplified/Traditional Chinese scripts are not silently substituted. Missing translations do not fall back to Chinese. `fallbackLocale` can explicitly override the default. Positional `{0}`/`{1}` and named `{name}` placeholders are plain-text, single-pass substitutions: insert the returned text using React text children or `textContent`, never `innerHTML`.

For React import `useTranslation` from `@devtoolspace/plugin-sdk/ui/useTranslation.js`, create a translator once, then use `const {t, locale, resolvedLocale, direction} = useTranslation(language)`. The hook subscribes and cleans up safely, including React StrictMode. Its `locale` is the host choice; `resolvedLocale` is the plugin dictionary actually used. Apply `lang`/`dir` to your own root when desired. No automatic DOM scanning or translation of user-entered values occurs.

Language files remain in the plugin: the HTML example lists `locales/en-US.js` and `locales/zh-CN.js` before `main.js`; the React example imports JSON files from `src/locales/`. External plugin JSON packs can be read with the existing user-selected `ui.readText()` API and registered with `language.addMessages(pack.id, pack.messages)`. Persist them with the plugin's ordinary `storage` API if desired and restore them at startup. `removeMessages(id)` unregisters a dictionary from that instance. These operations do not add languages to the host's settings list, require arbitrary filesystem access, or fetch remote translations.

Dictionary limits: 128 locale IDs per instance, 4096 strings and 1 MiB per locale; keys/values up to 8192 characters. Pack IDs and dictionaries are validated. Static plugin manifest names remain plugin metadata; the translation engine localizes the UI text your plugin supplies to it. Error messages from external tools and raw user data remain the producer's responsibility.

## Updating the SDK

Export a new development kit from a newer app and compare compatibility.json. Replace the local sdk directory and run npm install again in your React example. Keep your own plugin files outside the example before replacing the kit. No repository checkout is required.

## Developer mode, live reload and debugging

In the desktop app's Extensions page enable **Developer mode**, then **Load development directory**. Select the directory containing manifest.json (the HTML example itself, or the React example's dist after its first successful build). Review the normal permission dialog. The app remembers the selected directory for this session and polls its declared files approximately once a second. It never runs a build or shell command for you.

HTML/CSS/JavaScript edits reload the view automatically. Scripts may be split into several files listed in the js array. A bad manifest, missing file or incomplete build keeps the last working installed snapshot and displays the read error. Fix the file or click Reload development files. The Auto reload checkbox pauses/resumes a directory, and Detach keeps the last installed snapshot. Disabling Developer mode pauses all automatic updates. After an application restart, select the directory again; read access is session-bound.

For React/TypeScript run `npm install` once, then `npm run dev` in examples/react-typescript. Leave that terminal running. This watcher rebuilds on source, stylesheet, manifest and permission changes; syntax/build failures are reported in that terminal. You do not need to reinstall after every build. The host reloads when build output changes. Use `npm run build` for a distribution build with type checking; the dev watcher transpiles TS/TSX, while type diagnostics are available with npm run typecheck.

This is **whole-view reload**, not React Fast Refresh: unsaved UI input resets, private plugin storage is retained and separate windows close on an update. Reopen them after the update. A permissions change pauses applying new code and shows Review permissions. The old code and old grants remain until explicit confirmation; changed IDs must be loaded separately. New permissions are never silently granted.

Use **Developer tools** to open the desktop WebView inspector. Select the plugin iframe in the Console's execution-context dropdown. In Sources, development files appear under devtoolspace-plugin://PLUGIN_ID/. Plain JavaScript files are mapped individually; the React dev build produces plugin.js.map with original TS/TSX source content. Maps are used only for the current developer session, embedded as data URLs and never copied into the installed plugin package. The dev build stays minified so it meets plugin size limits; Source Maps expose the authored code for breakpoints and error locations. A separate window receives the same debug maps; its inspector can also be opened from the plugin's open-window list while Developer mode is enabled. Browser previews use the browser's own developer tools; native development directory access requires the desktop app.

Permissions and the iframe sandbox remain active while debugging. Development mode adds host tools, not plugin SDK methods; it does not enable backend command execution or arbitrary filesystem access for plugins.

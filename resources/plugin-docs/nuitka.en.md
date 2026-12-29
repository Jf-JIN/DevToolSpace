# Nuitka plugin

[Chinese version](nuitka.zh-CN.md) · [Plugin documentation](README.en.md)

The independent plugin ID is `devtoolspace.nuitka`, version `1.1.0`. Its interaction model resembles the PyInstaller plugin, but it uses Nuitka's own command syntax, options, and private storage. The host does not install or enable it automatically.

The interface follows host language changes immediately between Chinese and English, including labels and help for 201 options, import dialogs, and templates. Dictionaries live in the plugin's `src/locales/` directory. CLI flags, user input, and template names are not translated; see [localization](localization.en.md).

## Installation and development

From Extensions, load the built `plugins/nuitka/dist/` directory or import its plugin package. After approving the requested permissions, open Nuitka from its icon in the right tool rail, either in the sidebar or a separate window.

In development mode, select `plugins/nuitka/` and run the following from the application project root:

```sh
npm run plugin:nuitka:dev
```

Edit TypeScript, TSX, or CSS under `src/`. The build watcher updates `dist/`, and the host's automatic directory refresh loads the result. `dist/` and `plugin.generated.json` are generated files and should not be edited directly. Permission changes still require user confirmation.

| Action | Command |
| --- | --- |
| Build the Nuitka plugin | `npm run plugin:nuitka` |
| Build all business plugins and packages | `npm run plugins:build` |
| Run Nuitka-specific checks | `npm run test:nuitka` |

PyInstaller retains its separate build and development watch commands.

## Usage

1. Select Python, an entry script or package directory, and a working directory. Package mode supports the system folder picker. Automatic searches for Python, Conda, or Nuitka installation directories are unnecessary.
2. Quick configuration covers compilation mode, output filename and directory, platform console behavior, icons, and common options. Resources, modules, and Nuitka plugins have shortcut lists.
3. Detailed configuration covers the 201 options in the bundled `nuitka--help.txt`, organized into 15 categories. It supports cross-category search, a configured-options filter, and conditionally visible individual resets. Hover for help. Omitted options use Nuitka's defaults. Selecting a platform only changes the UI; it does not provide a cross-compilation environment.
4. The command page can copy commands, export CMD, PowerShell, or SH scripts, or append an unsaved local-command step to a chosen project and workflow. Scripts handle working directories and exit-status propagation.
5. Parameter templates support field selection, save-as, editing, updates from current values, duplication, deletion, defaults, and JSON import/export. Loaded parameters remain editable. Entry points and working directories are excluded by default, and existing drafts take precedence.

Compilation uses `--mode`, with `accelerated`, `standalone`, `onefile`, `app`, `app-dist`, `module`, `package`, and `dll`; the last is marked as under development in the bundled help. Multiple entry points use a `--main` list and cannot be combined with a positional entry point. `--run` and subsequent runtime arguments appear only in the generated command and are not executed by the plugin.

Company, product, file version, description, copyright, and trademark settings use Nuitka's native CLI options in the version-information category. Icons, signing, and installer options appear in their respective categories. The plugin does not generate PyInstaller version-resource files or SPEC files.

## Command import

Paste a command or select a command file. The parser recognizes `nuitka`, `nuitka-run`, and `python -m nuitka`, including Python startup arguments. Legacy `--standalone`, `--onefile`, `--module`, and `--package` forms are supported. Select one command before importing when multiple commands are present.

Static parsing supports CMD `set`, simple PowerShell assignments, SH `export`, and `cd`, `pushd`, `popd`, continuation lines, and quoting. Supplement variables manually or read project variables after authorization. Prerequisite commands, Python, shell expressions, and command substitutions are never executed. Variables that cannot be resolved statically must be supplied before generating a command.

Unknown options, missing values, invalid enum values or numbers, and obvious conflicts are rejected. Version-, compiler-, and package-specific runtime conditions remain the responsibility of the selected Nuitka environment. Coverage is limited to the bundled help snapshot, excluding commercial or additional plugin options absent from that snapshot.

Data mappings use `SOURCE=TARGET`, or `SOURCE=TARGET=PATTERN` for recursive file matching. Wildcards, placeholders such as `{MAIN_DIRECTORY}`, and one-file path templates are preserved. Targets must remain inside the distribution directory. Windows ICO paths may end with a `#` followed by a positive integer index.

Picking a path does not grant filesystem access. The plugin cannot read arbitrary files or execute backend commands, so it does not report successful file-existence checks. Import review identifies existence as unverified. Referenced paths lists paths resolved against the working directory, outputs, patterns, and placeholders for review.

## Storage and template format

The current draft uses `nuitka.config`; the template library uses `nuitka.templates.v1`. Both belong to this plugin's private storage and do not read or overwrite PyInstaller data. The template format is `devtoolspace.nuitka.templates`, with at most 20 templates and 60 KiB in total. Import appends new identifiers without overwriting templates or automatically changing the default.

```json
{
  "schemaVersion": 1,
  "format": "devtoolspace.nuitka.templates",
  "defaultId": "windows-gui",
  "templates": [{
    "id": "windows-gui",
    "name": "Windows single-file GUI",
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

`options` keys omit the leading `--`. Switches use booleans, single values use strings, and repeatable options use string arrays. `null` clears an explicit value; omission leaves it unchanged. Base fields also include `mode`, `inputs`, `cwd`, `runArgs`, and paired `python` and `launcher` settings. The base `mode` is the UI mode, `quick` or `fine`, distinct from the compilation mode in `options.mode`.

## File structure

Paths below are relative to `plugins/nuitka/`:

| Path | Responsibility |
| --- | --- |
| `manifest.json` | Metadata, icon, and UI entry points |
| `permissions.json` | Requested permissions, without backend execution |
| `src/NuitkaPlugin.tsx` | Quick/detailed configuration, commands, project steps, and private drafts |
| `src/model.ts` | Drafts, option types, resource mappings, basic validation, and argument arrays |
| `src/command.ts`, `src/shell.ts` | Non-executing command parsing, variable resolution, formatting, and script export |
| `src/OptionValuesEditor.tsx` | Lists, resource mappings, and path selection |
| `src/ImportCommand.tsx` | Import review and supplemental variables |
| `src/templates.ts`, `src/TemplateManager.tsx` | Templates, defaults, import/export, and conflict detection |
| `src/controls.tsx`, `src/access.tsx`, `src/nuitka.css` | Controls, permission guidance, and themed layout |
| `scripts/update-options.mjs` | Generate the option catalog from supplied help, adding Chinese labels, control types, and enum metadata |
| `src/options.generated.json` | Help option catalog and snapshot SHA-256 |
| `src/options.ts` | Option types and categories |
| `build.mjs` | Build and watch the resource package, using the SDK generated in `plugin-tools` |

The original HTML manual, text help, and `nuitka.svg` are retained as reference material and the icon. The manual is not executed as a script or embedded directly in the plugin page.

After updating the help file, run a plugin build to regenerate the catalog. New options, categories, or syntax require labels and semantic metadata in the generator. Do not treat every new option as an arbitrary string and omit repeatability, enums, or validation.

## Validation scope

Local checks cover the help catalog, round trips for 201 options across three shells (603 combinations), non-executing prerequisite statements and variable parsing, rejected invalid input, template isolation, resource review, 201 UI controls, permission denial, draft restoration, and real-browser CSP, themes, sidebar, and separate windows.

These checks do not run Python or a C compiler, perform a real Nuitka compilation, or modify plugin installations or configuration in the user's application data directory.

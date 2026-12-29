# PyInstaller parameter templates

[Chinese version](pyinstaller-templates.zh-CN.md) · [Plugin documentation](README.en.md)

The Parameter templates action at the top of the plugin manages reusable PyInstaller settings. These templates are separate from the host's project templates. Applying a template does not lock parameters or execute commands.

PyInstaller plugin 1.6.0 follows the host's Chinese or English interface language, including labels and help for 51 options, templates, command import, and the version-resource editor. Switching language preserves template drafts and selections without changing template names or resource values. Dictionaries live in the plugin's `src/locales/` directory; see [localization](localization.en.md).

## Typical workflow

1. Set commonly used parameters in quick or detailed configuration, then open Parameter templates.
2. Save the current parameters as a template, enter a name, and select the base fields and CLI options to include.
3. Optionally mark it as the default template, then save.
4. Load the template into the current configuration, or select it when creating a new build configuration. Loaded values remain editable.
5. After changing current parameters, update the corresponding template from the current configuration and review the included fields before saving. Alternatively, edit the template directly. Drafts and templates do not overwrite each other automatically.

Entry scripts and the working directory are excluded by default; select them explicitly when needed. Unselected fields are neither stored nor exported and remain unchanged when loading. A selected option set to its default or unset state clears the corresponding explicit value. Mutually exclusive options, such as one-file versus directory builds or visible versus hidden consoles, follow the normal editing rules.

An existing working draft takes precedence over the default template. The default is used when opening without a draft and when creating subsequent configurations; a blank configuration remains available. Removing a template or its default status does not modify the current build configuration.

## Storage, migration, and hand-written JSON

Templates use plugin-private storage key `pyinstaller.templates.v1`; the current draft uses `pyinstaller.config`. Plugin updates retain these values, while uninstalling removes the plugin's private data. Templates require plugin storage permission. JSON import and export additionally require file selection and import/export permission.

Export includes all templates and the default marker. Import appends templates with new identifiers, without overwriting existing templates or changing the current default. Duplicate names are distinguished automatically. You may edit exported UTF-8 JSON and import it again. Templates contain fixed parameter data; JavaScript, scripts, and expressions are not executed.

```json
{
  "schemaVersion": 1,
  "format": "devtoolspace.pyinstaller.templates",
  "defaultId": "windows-gui",
  "templates": [
    {
      "id": "windows-gui",
      "name": "Windows single-file GUI",
      "values": {
        "platform": "windows",
        "shell": "powershell",
        "options": {
          "onefile": true,
          "windowed": true,
          "clean": true,
          "noconfirm": true,
          "distpath": "./dist",
          "hidden-import": ["package.module"],
          "name": null
        }
      }
    }
  ]
}
```

Keys in `values.options` are PyInstaller option names without `--`. Switches use booleans, single-value options use strings, and repeatable options use string arrays. `null` clears an option; an omitted option is left unchanged. Base fields include `platform`, `shell`, `mode`, `cwd`, `inputs`, and `specArgs`. Python settings require both `python` and `launcher`; use an exported template to inspect the launcher structure.

Do not store passwords or other values unsuitable for migration in templates. Paths are stored as literal text and may need adjustment on another machine.

Templates can contain incomplete settings without an entry file. Command generation still validates parameters and SPEC restrictions. The library holds at most 20 templates and 60 KiB in total. A failed save retains edits and does not report success. If another plugin window changes the same template, the editor asks you to refresh instead of overwriting newer content; unrelated new templates are preserved.

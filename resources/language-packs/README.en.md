# External language packs

[Chinese version](README.zh-CN.md)

Open Settings → Display settings → Interface language → Language pack examples to view, copy, or export the minimal example or complete template. Edit the language identifier, names, and values on the right side of `messages`, then use Import language pack.

This directory also provides a [minimal German example](language-pack.example.json) and a [complete template](language-pack.template.json). All message keys are English, and the complete template starts with English values. `npm run resources:languages` synchronizes the template with the current English dictionary; copy it before editing.

## Authoring and installation

1. Copy the complete template or start with the minimal example.
2. Set `id` to a unique language tag, such as `de-DE`. Fill in the language's general name in `name` and its native name in `nativeName`.
3. Keep English message keys unchanged and translate only the values.
4. Preserve numbered placeholders such as `{0}` and `{1}`; reorder them when required by the target language. Keep variable syntax such as `${project.root}` and code examples unchanged.
5. Save as UTF-8 JSON, import the file in the application, and select the language. Alternatively, place it in `languages/` under the current configuration directory and refresh the language list.

Example:

```json
{
  "schemaVersion": 1,
  "id": "de-DE",
  "name": "German",
  "nativeName": "Deutsch",
  "direction": "ltr",
  "messages": {
    "Settings": "Einstellungen",
    "Save": "Speichern",
    "Interface language": "Oberflächensprache",
    "Project overview": "Projektübersicht",
    "Delete {0}": "{0} löschen"
  }
}
```

## Fields and loading behavior

- `id` uniquely identifies a language. External packs cannot replace built-in `en-US` or `zh-CN`. `name` is its general name, and `nativeName` is used in the list.
- `direction` is optional and defaults to `ltr`; `rtl` is also supported.
- Keys in `messages` are fixed English identifiers; values are translations. You may also copy `src/i18n/en-US.json` and change its metadata. Both built-in packs use identical English keys.
- Arguments are inserted as plain text after selecting a translation. Do not rename keys when changing a translation.

The application scans `languages/` in the current configuration directory at startup and builds the list from pack metadata. Language changes apply immediately and are saved to `language.json`. Moving the configuration directory also moves language packs. Refresh the list after editing files; importing an existing identifier requires overwrite confirmation. The list reports unparseable files and duplicate identifiers.

## Missing messages and language fallback

Partial translations are supported. Individual missing messages use this fallback order:

```text
Current language pack → Built-in English translation → Original English key
```

Placeholders are substituted after choosing the translation. A missing key does not fall back to Chinese. Explicitly selecting Simplified Chinese still displays Chinese translations.

The interface language choice is separate from individual message fallback. If no valid choice exists, or the saved language is unavailable, the default follows the system's primary language: Chinese system languages select Simplified Chinese, while other primary languages select English. A secondary Chinese preference does not override a non-Chinese primary language.

Legacy packs with Chinese keys are mapped to corresponding English keys in memory without rewriting their files. If both key forms are present in one pack, the English entry takes precedence.

## Limits and translation scope

Packs are plain-text JSON dictionaries. They do not execute JavaScript, HTML, or Markdown, and the UI escapes their text normally.

- Each file is limited to 1 MiB and 4096 messages.
- Each key and value is limited to 8192 characters.
- At most 64 external files are loaded.

Packs translate fixed host interface text. Project, workflow, and step names, user-defined environment names, scripts, variable values, terminal and log output, and custom About-page content remain unchanged. System and remote errors keep their source language. Third-party plugins manage their own UI text; the host does not rewrite plugin pages. See [business plugin localization](../plugin-docs/localization.en.md).

## Host development

Use `t('Settings')` for a message without arguments and `t('Delete {0}', [projectName])` for a parameterized message. Maintain both built-in dictionaries. `tests/languages.test.ts` checks that keys are English, literal translation calls use registered keys, and placeholders match across languages.

Older Chinese display labels in some data models are mapped to English keys at the translation boundary, without changing existing project data or scripts.

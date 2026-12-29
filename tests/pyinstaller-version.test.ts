import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatVersionResource, newVersionResource, parseVersionResource } from '../plugins/pyinstaller/src/version-resource.ts';

test('Windows version text preserves Unicode, escapes, fixed fields and multiple language translations', () => {
  const resource = newVersionResource('工具箱'); resource.fileVersion = '2.3.4.65535'; resource.flags = '0x3';
  resource.tables[0].strings[0].value = '公司 "A" \\ beta\n第二行 🐈';
  resource.tables.push({ language: '0409', codepage: '04B0', strings: [{ key: 'ProductName', value: 'App' }] });
  const text = formatVersionResource(resource), parsed = parseVersionResource(text);
  assert.equal(parsed.fileVersion, resource.fileVersion); assert.equal(Number(parsed.flags), 3); assert.deepEqual(parsed.tables, resource.tables);
  assert.match(text, /VarStruct\('Translation', \[2052, 1200, 1033, 1200\]\)/);
  assert.equal(formatVersionResource(parsed), text);
});
test('standard grab-version constructor data accepts Unicode prefixes, comments, hex values and trailing commas', () => {
  const source = `# version data\nVSVersionInfo(ffi=FixedFileInfo(filevers=(1, 2, 0, 0), prodvers=(1, 2, 0, 0), mask=0x3f, flags=0x0, OS=0x40004, fileType=0x1, subtype=0x0, date=(0, 0)), kids=[StringFileInfo([StringTable('040904b0', [StringStruct(u'ProductName', u'App'),])]), VarFileInfo([VarStruct('Translation', [1033, 1200])])])`;
  const parsed = parseVersionResource(source); assert.equal(parsed.tables[0].strings[0].value, 'App'); assert.equal(parsed.fileVersion, '1.2.0.0'); assert.equal(parsed.os, '262148');
});
test('version editing rejects malformed, duplicate and out-of-range data before exporting', () => {
  for (const version of ['1.2.3', '1.2.3.65536', '1.2.-1.4', '1.2.3.NaN']) { const resource = newVersionResource(); resource.fileVersion = version; assert.throws(() => formatVersionResource(resource)); }
  const duplicate = newVersionResource(); duplicate.tables.push(structuredClone(duplicate.tables[0])); assert.throws(() => formatVersionResource(duplicate), /不能重复/);
  const fields = newVersionResource(); fields.tables[0].strings.push({ key: 'CompanyName', value: 'duplicate' }); assert.throws(() => formatVersionResource(fields), /不能重复/);
  const invalid = newVersionResource(); invalid.os = '0x100000000'; assert.throws(() => formatVersionResource(invalid), /整数/);
});
test('version imports never evaluate Python statements, expressions or unsupported constructor syntax', () => {
  const valid = formatVersionResource(newVersionResource());
  for (const source of ["__import__('os').system('never')", 'import os\n' + valid, valid + '\nprint(1)', valid.replace('filevers=(1, 0, 0, 0)', 'filevers=(1+1, 0, 0, 0)'), valid.replace('StringFileInfo([', 'StringFileInfo([item for item in ['), valid.replace('VSVersionInfo(', 'other.VSVersionInfo('), valid.replace('flags=0', 'flags=0, flags=1')]) assert.throws(() => parseVersionResource(source));
  assert.throws(() => parseVersionResource(valid.replace('[2052, 1200]', '[1033, 1252]')), /不对应/);
  assert.throws(() => parseVersionResource(' '.repeat(100_001)), /不能超过/);
});

export type VersionString = { key: string; value: string };
export type VersionTable = { language: string; codepage: string; strings: VersionString[] };
export type VersionResource = {
  fileVersion: string; productVersion: string; mask: string; flags: string;
  os: string; type: string; subtype: string; date: [string, string]; tables: VersionTable[];
};
export const VERSION_STRING_KEYS = ['CompanyName', 'FileDescription', 'FileVersion', 'InternalName', 'LegalCopyright', 'OriginalFilename', 'ProductName', 'ProductVersion', 'Comments', 'LegalTrademarks', 'PrivateBuild', 'SpecialBuild'];
export function newVersionResource(name = 'Application'): VersionResource {
  return { fileVersion: '1.0.0.0', productVersion: '1.0.0.0', mask: '0x3f', flags: '0', os: '0x40004', type: '1', subtype: '0', date: ['0', '0'],
    tables: [{ language: '0804', codepage: '04B0', strings: VERSION_STRING_KEYS.slice(0, 8).map(key => ({ key, value: key === 'FileVersion' || key === 'ProductVersion' ? '1.0.0.0' : key === 'OriginalFilename' ? name + '.exe' : ['FileDescription', 'InternalName', 'ProductName'].includes(key) ? name : '' })) }] };
}
function integer(text: string, label: string, max = 0xffffffff) {
  if (!/^(?:0x[\da-f]+|\d+)$/i.test(text) || !Number.isSafeInteger(Number(text)) || Number(text) > max) throw new Error(`${label}必须为 0 至 ${max} 的整数, 可使用 0x 十六进制. `);
  return Number(text);
}
function version(text: string) {
  const parts = text.split('.'); if (parts.length !== 4) throw new Error('版本号需要四段数字, 例如 1.0.0.0. ');
  return parts.map(part => integer(part, '版本分段', 65535));
}
function tableId(table: VersionTable) {
  if (!/^[\da-f]{4}$/i.test(table.language) || !/^[\da-f]{4}$/i.test(table.codepage)) throw new Error('语言和代码页需要四位十六进制数字. ');
  return (table.language + table.codepage).toUpperCase();
}
// Serialize data into Python literals; no imported Python is evaluated.
function pyString(value: string) { return JSON.stringify(value).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'); }
export function formatVersionResource(resource: VersionResource) {
  const file = version(resource.fileVersion), product = version(resource.productVersion);
  const fixed = Object.fromEntries((['mask', 'flags', 'os', 'type', 'subtype'] as const).map(key => [key, integer(resource[key], key)]));
  if (!Array.isArray(resource.date) || resource.date.length !== 2) throw new Error('文件日期需要两个整数. ');
  const date = resource.date.map(value => integer(value, '文件日期'));
  if (!Array.isArray(resource.tables) || resource.tables.length < 1 || resource.tables.length > 32) throw new Error('需要 1 至 32 个语言表. ');
  const ids = resource.tables.map(tableId); if (new Set(ids).size !== ids.length) throw new Error('语言与代码页组合不能重复. ');
  const tables = resource.tables.map((table, index) => {
    if (!Array.isArray(table.strings) || table.strings.length > 64 || new Set(table.strings.map(row => row.key)).size !== table.strings.length) throw new Error('每个语言表最多 64 项, 字段名称不能重复. ');
    const strings = table.strings.map(({ key, value }) => {
      if (typeof key !== 'string' || !key || key.length > 128 || typeof value !== 'string' || value.length > 4096 || /\0/.test(key + value)) throw new Error('版本字段名称或内容不正确. ');
      return `        StringStruct(${pyString(key)}, ${pyString(value)})`;
    });
    return `      StringTable('${ids[index]}', [\n${strings.join(',\n')}\n      ])`;
  });
  const translations = resource.tables.flatMap(table => [parseInt(table.language, 16), parseInt(table.codepage, 16)]);
  return `# UTF-8\nVSVersionInfo(\n  ffi=FixedFileInfo(\n    filevers=(${file.join(', ')}),\n    prodvers=(${product.join(', ')}),\n    mask=${fixed.mask}, flags=${fixed.flags},\n    OS=${fixed.os}, fileType=${fixed.type}, subtype=${fixed.subtype},\n    date=(${date.join(', ')})\n  ),\n  kids=[\n    StringFileInfo([\n${tables.join(',\n')}\n    ]),\n    VarFileInfo([VarStruct('Translation', [${translations.join(', ')}])])\n  ]\n)\n`;
}

type Node = string | number | Node[] | { call: string; args: Node[]; fields: Record<string, Node> };
// Restricted, bounded parser for the standard pyi-grab_version constructor format.
// Rejects imports, attributes, operators, comprehensions and arbitrary calls.
function readData(source: string): Node {
  if (source.length > 100_000) throw new Error('版本资源文件不能超过 100,000 字符. ');
  let at = 0, count = 0;
  const skip = () => { while (at < source.length) { if (/\s|\uFEFF/.test(source[at])) at++; else if (source[at] === '#') { while (at < source.length && source[at] !== '\n') at++; } else break; } };
  const expect = (char: string) => { skip(); if (source[at++] !== char) throw new Error('版本资源格式不受支持. '); };
  const read = (depth = 0): Node => {
    skip(); if (++count > 5000 || depth > 12) throw new Error('版本资源内容过于复杂. ');
    if (/[uU]/.test(source[at] ?? '') && /['"]/.test(source[at + 1] ?? '')) at++;
    if (source[at] === '"' || source[at] === "'") {
      const quote = source[at++]; let text = '';
      while (at < source.length) {
        const char = source[at++]; if (char === quote) return text;
        if (char !== '\\') { if (char === '\n' || char === '\r') throw new Error('版本字符串中的换行需要转义. '); text += char; continue; }
        const escape = source[at++]; const simple: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '\\': '\\', "'": "'", '"': '"' };
        if (Object.prototype.hasOwnProperty.call(simple, escape)) text += simple[escape];
        else if (['x', 'u', 'U'].includes(escape)) {
          const length = escape === 'x' ? 2 : escape === 'u' ? 4 : 8, hex = source.slice(at, at + length); if (!new RegExp(`^[\\da-f]{${length}}$`, 'i').test(hex) || parseInt(hex, 16) > 0x10ffff) throw new Error('无效的字符转义. '); text += String.fromCodePoint(parseInt(hex, 16)); at += length;
        } else throw new Error('不支持的版本字符串转义. ');
      } throw new Error('版本字符串缺少结束引号. ');
    }
    const number = /^(?:0x[\da-f]+|\d+)/i.exec(source.slice(at)); if (number) { at += number[0].length; return integer(number[0], '版本数值'); }
    const char = source[at];
    if (char === '(' || char === '[') {
      at++; const end = char === '(' ? ')' : ']', values: Node[] = []; skip();
      while (source[at] !== end) { values.push(read(depth + 1)); skip(); if (source[at] !== ',') break; at++; skip(); }
      expect(end); return values;
    }
    const name = /^[A-Za-z_]\w*/.exec(source.slice(at))?.[0];
    if (!name || !['VSVersionInfo', 'FixedFileInfo', 'StringFileInfo', 'StringTable', 'StringStruct', 'VarFileInfo', 'VarStruct'].includes(name)) throw new Error('仅支持标准 VSVersionInfo 数据, 不执行 Python 代码. ');
    at += name.length; expect('('); const args: Node[] = [], fields: Record<string, Node> = Object.create(null); skip();
    while (source[at] !== ')') {
      const field = /^([A-Za-z_]\w*)\s*=/.exec(source.slice(at));
      if (field) { if (Object.prototype.hasOwnProperty.call(fields, field[1])) throw new Error('重复的版本字段. '); at += field[0].length; fields[field[1]] = read(depth + 1); } else args.push(read(depth + 1));
      skip(); if (source[at] !== ',') break; at++; skip();
    }
    expect(')'); return { call: name, args, fields };
  };
  const result = read(); skip(); if (at !== source.length) throw new Error('版本资源文件包含不支持的额外内容. '); return result;
}
function call(node: Node | undefined, name: string) {
  if (!node || typeof node !== 'object' || Array.isArray(node) || node.call !== name) throw new Error(`版本资源缺少 ${name}. `); return node;
}
function list(node: Node | undefined) { if (!Array.isArray(node)) throw new Error('版本列表格式不正确. '); return node; }
function string(node: Node | undefined) { if (typeof node !== 'string') throw new Error('版本字符串格式不正确. '); return node; }
function numeric(node: Node | undefined) { if (typeof node !== 'number') throw new Error('版本整数格式不正确. '); return node; }
function onlyFields(node: ReturnType<typeof call>, names: string[]) { if (Object.keys(node.fields).some(key => !names.includes(key))) throw new Error('版本资源包含不支持的字段. '); }
export function parseVersionResource(source: string): VersionResource {
  const root = call(readData(source), 'VSVersionInfo'); onlyFields(root, ['ffi', 'kids']); if (root.args.length) throw new Error('VSVersionInfo 请使用 ffi 和 kids 命名参数. ');
  const fixed = call(root.fields.ffi, 'FixedFileInfo'); onlyFields(fixed, ['filevers', 'prodvers', 'mask', 'flags', 'OS', 'fileType', 'subtype', 'date']); if (fixed.args.length) throw new Error('FixedFileInfo 请使用命名参数. ');
  const kids = list(root.fields.kids); if (kids.length !== 2) throw new Error('需要 StringFileInfo 和 VarFileInfo. ');
  const strings = call(kids[0], 'StringFileInfo'), vars = call(kids[1], 'VarFileInfo');
  if (strings.args.length !== 1 || vars.args.length !== 1 || Object.keys(strings.fields).length || Object.keys(vars.fields).length) throw new Error('版本资源子项格式不正确. ');
  const tables = list(strings.args[0]).map(node => {
    const table = call(node, 'StringTable'), id = string(table.args[0]); if (table.args.length !== 2 || Object.keys(table.fields).length || !/^[\da-f]{8}$/i.test(id)) throw new Error('语言表标识格式不正确. ');
    return { language: id.slice(0, 4), codepage: id.slice(4), strings: list(table.args[1]).map(item => { const row = call(item, 'StringStruct'); if (row.args.length !== 2 || Object.keys(row.fields).length) throw new Error('版本字符串字段格式不正确. '); return { key: string(row.args[0]), value: string(row.args[1]) }; }) };
  });
  const translations = list(vars.args[0]); if (translations.length !== 1) throw new Error('需要一个 Translation 列表. ');
  const translation = call(translations[0], 'VarStruct'); if (translation.args.length !== 2 || Object.keys(translation.fields).length || translation.args[0] !== 'Translation') throw new Error('Translation 格式不正确. ');
  const expected = tables.flatMap(table => [parseInt(table.language, 16), parseInt(table.codepage, 16)]);
  if (JSON.stringify(list(translation.args[1])) !== JSON.stringify(expected)) throw new Error('Translation 与语言表不对应, 暂不支持编辑此版本文件. ');
  const resource: VersionResource = { fileVersion: list(fixed.fields.filevers).map(numeric).join('.'), productVersion: list(fixed.fields.prodvers).map(numeric).join('.'),
    mask: String(numeric(fixed.fields.mask)), flags: String(numeric(fixed.fields.flags)), os: String(numeric(fixed.fields.OS)), type: String(numeric(fixed.fields.fileType)), subtype: String(numeric(fixed.fields.subtype)), date: list(fixed.fields.date).map(value => String(numeric(value))) as [string, string], tables };
  formatVersionResource(resource); return resource;
}

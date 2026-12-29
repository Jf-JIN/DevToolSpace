import type { CommandShell, ImportIssue } from './model.ts';
import { quoteWindowsArgument } from '../../../plugin-tools/command-quoting.js';
export type ShellPart = { text: string; expand: boolean; quote: 'none' | 'single' | 'double' };
export type ShellToken = { value: string; parts: ShellPart[]; raw: string; quoted: boolean; redirect?: boolean };
export type ShellStatement = { tokens: ShellToken[]; raw: string };
export function detectShell(text: string, fallback: CommandShell = 'powershell'): CommandShell {
  if (/\$env:|\bSet-Location\b|\$[\w:]+\s*=|^\s*&\s*['"]/im.test(text)) return 'powershell';
  if (/(?:^|[\r\n&])\s*@?(?:set\s|cd\s+\/d\b)|%[^%\r\n]+%|[a-zA-Z]:\\/i.test(text)) return 'cmd';
  if (/\bexport\s+\w+=|(?:^|\n)\s*\w+=|\$\{|^\s*#!/m.test(text)) return 'sh'; return fallback;
}
/** Tokenize a small, non-executing shell grammar. No expression is evaluated. */
export function tokenizeShell(source: string, shell: CommandShell, batch = false): ShellStatement[] {
  if (source.length > 65_536 || source.includes('\0')) throw new Error('命令过长或包含无效字符. ');
  const statements: ShellStatement[] = []; let tokens: ShellToken[] = [], parts: ShellPart[] = [], quote: '' | "'" | '"' = '', cmdQuoted = false, started = false, quoted = false, start = 0, statementStart = 0;
  const append = (text: string, expand = quote !== "'" || shell === 'cmd') => {
    const kind = quote === '"' ? 'double' : quote === "'" ? 'single' : 'none'; const last = parts[parts.length - 1];
    if (last && last.expand === expand && last.quote === kind) last.text += text; else parts.push({ text, expand, quote: kind });
  };
  const begin = (index: number) => { if (!started) { started = true; start = index; } };
  const flush = (end: number) => { if (started) tokens.push({ value: parts.map(p => p.text).join(''), parts, raw: source.slice(start, end), quoted }); parts = []; started = false; quoted = false; };
  const finish = (end: number) => { flush(end); if (tokens.length) statements.push({ tokens, raw: source.slice(statementStart, end).trim() }); tokens = []; statementStart = end + 1; };
  for (let i = 0; i < source.length; i++) {
    const char = source[i], next = source[i + 1];
    const escape = shell === 'cmd' ? '^' : shell === 'powershell' ? '`' : '\\';
    if (shell === 'cmd' && batch && char === '%' && next === '%') { begin(i); append('%', false); i++; continue; }
    if (char === escape && quote !== "'" && !(shell === 'cmd' && cmdQuoted)) {
      if (next === '\r' || next === '\n') { i += next === '\r' && source[i + 2] === '\n' ? 2 : 1; continue; }
      if (next !== undefined && !(shell === 'sh' && quote === '"' && !['$', '`', '"', '\\'].includes(next))) {
        begin(i); const value = shell === 'powershell' ? ({ n: '\n', r: '\r', t: '\t' } as Record<string, string>)[next] ?? next : next; append(value, false); quoted = true; i++; continue;
      }
    }
    if (shell === 'cmd' && char === '\\') {
      let end = i; while (source[end] === '\\') end++;
      if (source[end] === '"') { begin(i); cmdQuoted = !cmdQuoted; append('\\'.repeat(Math.floor((end - i) / 2)));
        if ((end - i) % 2) append('"', false); else { quote = quote === '"' ? '' : '"'; quoted = true; } i = end; continue;
      }
    }
    if ((char === '"' || (char === "'" && shell !== 'cmd')) && (!quote || quote === char)) {
      begin(i); quoted = true;
      if (shell === 'cmd') cmdQuoted = !cmdQuoted;
      if (quote && next === char && shell === 'powershell') { append(char, false); i++; continue; }
      quote = quote ? '' : char; continue;
    }
    if (quote) { begin(i); append(char); continue; }
    if ((char === '#' && shell !== 'cmd' && !started) || (shell === 'sh' && char === '#' && i === 0)) { while (i < source.length && source[i] !== '\n') i++; finish(i); continue; }
    if (char === '\r' || char === '\n' || (char === ';' && shell !== 'cmd') || char === '|' || char === '&') {
      if (char === '&' && shell === 'powershell' && !started && !tokens.length && next !== '&') { begin(i); append(char); flush(i + 1); continue; }
      finish(i); if ((char === '&' && next === '&') || (char === '|' && next === '|') || (char === '\r' && next === '\n')) { i++; statementStart = i + 1; } continue;
    }
    if (/\s/.test(char)) { flush(i); continue; }
    if (char === '>' || char === '<') {
      const current = parts.map(p => p.text).join(''); const prefix = started && /^\d+$/.test(current) && !quoted ? current : '';
      if (!prefix) flush(i); else { parts = []; started = false; quoted = false; }
      const beginAt = prefix ? start : i; let op = prefix + char;
      if (next === char) { op += char; i++; }
      if (source[i + 1] === '&' && /[0-9-]/.test(source[i + 2] ?? '')) { op += '&' + source[i + 2]; i += 2; }
      tokens.push({ value: op, raw: source.slice(beginAt, i + 1), parts: [], quoted: false, redirect: true }); continue;
    }
    begin(i); append(char);
  }
  if (quote) throw new Error('命令中的引号未闭合. '); finish(source.length);
  if (statements.length > 200 || statements.reduce((n, s) => n + s.tokens.length, 0) > 4000) throw new Error('命令包含过多语句或参数. '); return statements;
}
function lookup(values: Record<string, string>, name: string, shell: CommandShell) {
  const key = Object.keys(values).find(key => shell === 'sh' ? key === name : key.toLowerCase() === name.toLowerCase()); return key === undefined ? undefined : values[key];
}
export function expandVariables(text: string, values: Record<string, string>, shell: CommandShell) {
  const missing = new Set<string>(); let current = text; const seen = new Set<string>();
  const pattern = shell === 'cmd' ? /%(~[a-zA-Z]*[0-9])|%([^%\r\n]+)%|!([^!\r\n]+)!/g : /\$\{([^}]+)\}|\$env:([\w]+)|\$([a-zA-Z_][\w]*)/g;
  for (let depth = 0; depth < 16; depth++) {
    if (seen.has(current)) break; seen.add(current); let changed = false;
    let size = current.length;
    const next = current.replace(pattern, (token, a: string, b: string, c: string) => {
      let name = a ?? b ?? c; if (shell !== 'cmd' && b !== undefined) name = 'env:' + b;
      const fallback = shell === 'sh' ? /^([a-zA-Z_]\w*):-([^]*)$/.exec(name) : null;
      if (fallback) name = fallback[1];
      let value = lookup(values, name, shell); if (value === undefined && name.startsWith('env:')) value = lookup(values, name.slice(4), shell);
      if ((value === undefined || value === '') && fallback) value = fallback[2];
      if (value === undefined) { missing.add(name); return token; } size += value.length - token.length; if (size > 65_536) throw new Error('变量展开后的命令过长. '); changed = true; return value;
    });
    current = next; if (!changed) break;
  }
  current.replace(pattern, (token, a: string, b: string, c: string) => { missing.add(a ?? (shell === 'cmd' ? b ?? c : b !== undefined ? 'env:' + b : c)); return token; });
  if (current.length > 65_536) throw new Error('变量展开后的命令过长. '); return { text: current, unresolved: [...missing] };
}
export function expandToken(token: ShellToken, values: Record<string, string>, shell: CommandShell, unresolved: Set<string>, issues: ImportIssue[]): string[] {
  let value = ''; let changed = false;
  for (const part of token.parts) { const result = part.expand ? expandVariables(part.text, values, shell) : { text: part.text, unresolved: [] }; value += result.text; changed ||= result.text !== part.text; result.unresolved.forEach(name => unresolved.add(name)); }
  if (changed && !token.quoted && shell !== 'powershell') {
    if (shell === 'sh') return value.split(/[ \t\r\n]+/).filter(Boolean);
    const statements = tokenizeShell(value, 'cmd'); if (statements.length > 1) issues.push({ code: 'variable-control', message: '变量中含有 Shell 操作符, 仅导入其首个参数段. ', value: token.value });
    return statements[0]?.tokens.filter(t => !t.redirect).map(t => t.value) ?? [];
  }
  return [value];
}
export function resolvePath(base: string, path: string): string {
  const normalized = path.replace(/\\/g, '/'); const absolute = /^(?:[a-zA-Z]:\/|\/)/.test(normalized);
  const joined = absolute || !base ? normalized : base.replace(/\\/g, '/').replace(/\/$/, '') + '/' + normalized;
  const prefix = joined.startsWith('//') ? '//' : joined.startsWith('/') ? '/' : '';
  const parts: string[] = []; for (const part of joined.split('/')) { if (!part || part === '.') continue; if (part === '..' && parts.length && parts[parts.length - 1] !== '..' && !/^[a-zA-Z]:$/.test(parts[parts.length - 1])) parts.pop(); else if (part === '..' && (prefix || /^[a-zA-Z]:$/.test(parts[parts.length - 1] ?? ''))) continue; else parts.push(part); }
  return prefix + parts.join('/');
}
export function quoteArgument(value: string, shell: CommandShell): string {
  if (shell === 'powershell') return "'" + value.replace(/'/g, "''") + "'";
  if (shell === 'sh') return "'" + value.replace(/'/g, "'\\''") + "'";
  return quoteWindowsArgument(value);
}

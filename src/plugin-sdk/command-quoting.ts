/** Windows CRT quoting followed by protection of CMD shell metacharacters. */
export function quoteWindowsArgument(value: string, batch = false): string {
  if (/[\r\n\0]/.test(value)) throw new Error('CMD 参数不能包含换行或 NUL. ');
  const quoted = '"' + value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"';
  let inside = false, result = '';
  for (const char of quoted) { if (char === '"') inside = !inside; result += char === '%' && batch ? '%%' : !inside && /[&|<>^()]/.test(char) ? '^' + char : char; }
  return result;
}

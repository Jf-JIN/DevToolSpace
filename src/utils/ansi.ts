import type { LogEntry } from '../types/index';
const timestamp = (log: LogEntry, label: string) => '\x1b[0m\x1b[38;2;113;133;157m[' + new Date(log.timestamp).toLocaleTimeString('sv-SE') + ']' + (label ? ' [' + label + ']' : '') + ' \x1b[0m';
/** Timestamp logical lines while allowing a command to refresh its current line. */
export function ansiLogChunks(logs: LogEntry[], taskLabel: (log: LogEntry) => string = () => ''): string[] {
  const streams = new Map<string, { escape: string; sgr: string; cr: boolean }>();
  let lineStart = true, current = '';
  return logs.map(log => {
    const key = JSON.stringify([log.task_id, log.stream]);
    const state = streams.get(key) ?? { escape: '', sgr: '', cr: false }; streams.set(key, state);
    const base = log.stream === 'Stderr' ? '\x1b[31m' : log.stream === 'System' ? '\x1b[38;2;142;163;189m' : '\x1b[0m';
    let output = '';
    function newline(explicit = false) { if (!lineStart || explicit) { output += '\x1b[0m\r\n'; lineStart = true; } }
    function begin() {
      if (current !== key) { if (!lineStart) newline(); current = key; }
      if (state.cr && !lineStart) {
        // The saved cursor anchors the logical row, including wrapped physical rows.
        // Only this stream's unfinished tail can be rewritten; committed logs stay intact.
        output += '\x1b8\x1b[0J'; lineStart = true;
      }
      state.cr = false;
      if (lineStart) { output += '\x1b7' + timestamp(log, taskLabel(log)) + base + state.sgr; lineStart = false; }
    }
    for (const char of log.text) {
      if (state.escape) {
        state.escape += char;
        if (state.escape.length === 2 && !['[',']','P','^','_'].includes(char)) { state.escape = ''; continue; }
        if (state.escape[1] === '[' && state.escape.length > 2 && /[@-~]/.test(char)) {
          const code = state.escape, parameter = code.slice(2,-1);
          if (char === 'm') {
            if (/^\x1b\[(?:0)?m$/.test(code)) state.sgr = '';
            else state.sgr = state.sgr.length + code.length > 1024 ? code : state.sgr + code;
            if (!lineStart && current === key && !state.cr) output += code;
          } else if (char === 'G' && (parameter === '' || parameter === '1')) {
            state.cr = true;
          } else if (char === 'K' && /^[012]?$/.test(parameter)) {
            if (parameter === '2' || parameter === '1') state.cr = true;
            begin(); output += '\x1b[0K';
          } else if (char === 'J' && (parameter === '' || parameter === '0')) {
            begin(); output += '\x1b[0J';
          }
          // Cursor movement into earlier log rows, screen switching and full-screen clears
          // cannot overwrite other commands or timestamps in the log viewer.
          state.escape = '';
        } else if (['\x07','\x1b\\'].some(end => state.escape.endsWith(end)) || state.escape.length > 4096) state.escape = '';
        continue;
      }
      if (char === '\x1b') { state.escape = char; continue; }
      if (char === '\r') { state.cr = true; continue; }
      if (char === '\n') { state.cr = false; newline(true); continue; }
      if (char < ' ' && char !== '\t' || char === '\x7f') continue;
      begin(); output += char;
    }
    return output;
  });
}
export function ansiLogChunk(log: LogEntry, taskLabel = '') { return ansiLogChunks([log], () => taskLabel)[0]; }
export function stripAnsi(text: string) { return text.replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\x1b[78]/g, ''); }
/** Estimate a safe horizontal viewport; save/restore markers must not accumulate progress widths. */
export function terminalLineColumns(chunks: string[]): number {
  let column=0,saved=0,longest=0;
  for(const chunk of chunks)for(const token of chunk.split(/(\x1b[78]|\x1b\[[0-?]*[ -/]*[@-~])/g)){
    if(token==='\x1b7'){saved=column;continue;}if(token==='\x1b8'){column=saved;continue;}if(token.startsWith('\x1b'))continue;
    for(const char of token){if(char==='\r')column=0;else if(char==='\n'){longest=Math.max(longest,column);column=0;}else if(char==='\t')column+=8-column%8;else if(char>=' '&&!/\p{Mark}/u.test(char))column+=char.codePointAt(0)!>255?2:1;longest=Math.max(longest,column);}
  }
  return Math.min(4096,Math.max(1,longest+1));
}

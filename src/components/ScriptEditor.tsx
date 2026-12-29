import { t as tr } from "../i18n";
import { useEffect, useRef, type RefObject } from 'react';
import { EditorState, Compartment } from '@codemirror/state';
import { EditorView, keymap, rectangularSelection } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { indentWithTab } from '@codemirror/commands';
import { StreamLanguage, HighlightStyle, syntaxHighlighting, type StreamParser } from '@codemirror/language';
import { powerShell } from '@codemirror/legacy-modes/mode/powershell';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { python } from '@codemirror/legacy-modes/mode/python';
import { javascript } from '@codemirror/legacy-modes/mode/javascript';
import { tags } from '@lezer/highlight';
import { useTerminalPreferences } from '../hooks/useTerminalPreferences';
import type { CommandKind, InterpreterSyntax } from '../types';
export type ScriptEditorHandle = { insert: (text: string) => void; focus: () => void };
const batch: StreamParser<null> = { startState: () => null, token(stream) {
  if (stream.sol() && stream.match(/\s*(rem\b.*|::.*)/i)) return 'comment';
  if (stream.eatSpace()) return null;
  if (stream.match(/"[^"]*"/)) return 'string';
  if (stream.match(/%[^%]+%|![^!]+!|%[0-9*]/)) return 'variableName';
  if (stream.match(/\b(if|else|for|in|do|set|echo|call|exit|goto|pushd|popd|cd|mkdir|copy|del|pause|errorlevel|not|exist)\b/i)) return 'keyword';
  if (stream.match(/\b\d+\b/)) return 'number';
  if (stream.match(/[&|><=@]+/)) return 'operator';
  stream.next(); return null;
} };
const highlight = HighlightStyle.define([
  { tag: tags.keyword, color: '#c586c0' }, { tag: tags.comment, color: '#6a9955', fontStyle: 'italic' },
  { tag: tags.string, color: '#ce9178' }, { tag: tags.number, color: '#b5cea8' },
  { tag: [tags.variableName, tags.propertyName], color: '#9cdcfe' }, { tag: tags.function(tags.variableName), color: '#dcdcaa' },
  { tag: [tags.operator, tags.punctuation], color: '#d4d4d4' }, { tag: [tags.meta, tags.typeName, tags.bool], color: '#569cd6' },
]);
const editorTheme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--terminal)', color: '#d4d4d4', fontSize: 'var(--font-code)' },
  '.cm-scroller': { overflow: 'auto', fontFamily: 'Consolas, "Microsoft YaHei", monospace', lineHeight: '1.7' },
  '.cm-content': { padding: '12px 0', caretColor: '#eee' }, '.cm-line': { padding: '0 12px 0 6px' },
  '.cm-gutters': { backgroundColor: 'var(--terminal)', color: '#738399', border: 'none' },
  '.cm-activeLineGutter, .cm-activeLine': { backgroundColor: '#ffffff08' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#ddd' }, '&.cm-focused': { outline: 'none' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: '#365575 !important' },
  '.cm-searchMatch': { backgroundColor: '#7c6338' }, '.cm-panels': { backgroundColor: 'var(--terminal)', color: '#ddd' },
}, { dark: true });
function language(kind: CommandKind, syntax?: InterpreterSyntax) {
  const name = syntax ?? (kind === 'PowerShell7' || kind === 'WindowsPowerShell' ? 'powershell' : kind === 'Cmd' ? 'batch' : kind === 'Custom' ? 'plain' : 'shell');
  if (name === 'plain') return [];
  return StreamLanguage.define(name === 'powershell' ? powerShell : name === 'batch' ? batch : name === 'python' ? python : name === 'javascript' ? javascript : shell);
}
export function ScriptEditor({ value, kind, syntax, onChange, editorRef }: { value: string; kind: CommandKind; syntax?: InterpreterSyntax; onChange: (value: string) => void; editorRef: RefObject<ScriptEditorHandle | null> }) {
  const { scriptWrap } = useTerminalPreferences(); const wrapping = useRef(new Compartment());
  const host = useRef<HTMLDivElement>(null); const view = useRef<EditorView | null>(null); const onEdit = useRef(onChange); onEdit.current = onChange; const compartment = useRef(new Compartment());
  useEffect(() => {
    const editor = new EditorView({ parent: host.current!, state: EditorState.create({ doc: value, extensions: [
      basicSetup, keymap.of([indentWithTab]), compartment.current.of(language(kind, syntax)), editorTheme, syntaxHighlighting(highlight),
      rectangularSelection({ eventFilter: event => event.button === 1 || (event.button === 0 && event.altKey) }),
      wrapping.current.of(scriptWrap ? EditorView.lineWrapping : []),
      EditorView.domEventHandlers({ auxclick(event) { if(event.button===1){event.preventDefault();return true;}return false;} }),
      EditorView.contentAttributes.of({ 'aria-label': tr("Command script"), 'aria-multiline': 'true', role: 'textbox', spellcheck: 'false' }),
      EditorState.changeFilter.of(tr => tr.newDoc.length <= 1_000_000),
      EditorView.updateListener.of(update => { if (update.docChanged) onEdit.current(update.state.doc.toString()); }),
    ] }) }); view.current = editor;
    editorRef.current = { insert(text) { const range = editor.state.selection.main; editor.dispatch({ changes: { from: range.from, to: range.to, insert: text }, selection: { anchor: range.from + text.length }, scrollIntoView: true }); editor.focus(); }, focus() { editor.focus(); } };
    return () => { view.current = null; editorRef.current = null; editor.destroy(); };
    // External edits and language changes are synchronized without rebuilding editor history.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { const editor = view.current; if (editor && editor.state.doc.toString() !== value) editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value } }); }, [value]);
  useEffect(() => { view.current?.dispatch({ effects: compartment.current.reconfigure(language(kind, syntax)) }); }, [kind, syntax]);
  useEffect(() => { view.current?.dispatch({ effects: wrapping.current.reconfigure(scriptWrap ? EditorView.lineWrapping : []) }); }, [scriptWrap]);
  return <div ref={host} className="script-editor" data-variable="command" />;
}

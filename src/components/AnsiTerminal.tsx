import { t as tr } from "../i18n";
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { useTheme } from '../hooks/useTheme';
import { useTerminalPreferences } from '../hooks/useTerminalPreferences';
import { desktop } from '../api/desktop';
import { useFeedback } from './Feedback';
import '@xterm/xterm/css/xterm.css';
import './select.css';
import { terminalLineColumns } from '../utils/ansi';
export function AnsiTerminal({ chunks, viewKey, follow, label }: { chunks: string[]; viewKey: string; follow: boolean; label: string }) {
  const host = useRef<HTMLDivElement>(null); const terminal = useRef<Terminal | null>(null); const written = useRef<string[]>([]); const followRef = useRef(follow); followRef.current = follow;
  const resizeTerminal = useRef<() => void>(()=>{});
  const [menu, setMenu] = useState<{ x: number; y: number; text: string } | null>(null);
  const menuElement = useRef<HTMLDivElement>(null);
  const preferences = useTerminalPreferences(); const autoCopy = useRef(preferences.copyOnSelect); autoCopy.current = preferences.copyOnSelect;
  const wrapping = useRef(preferences.terminalWrap); wrapping.current = preferences.terminalWrap;
  const horizontalColumns = useRef(terminalLineColumns(chunks)); horizontalColumns.current = terminalLineColumns(chunks);
  const { toast } = useFeedback(); const report = useRef(toast); report.current = toast;
  const { active, themes } = useTheme(); const theme = themes.find(t => t.id === active)!;
  useEffect(() => {
    const term = new Terminal({ disableStdin: true, convertEol: true, fontFamily: 'Consolas, "Microsoft YaHei", monospace', fontSize: theme.fonts.code,
      lineHeight: 1.4, scrollback: 5000, screenReaderMode: true, cursorBlink: false, cursorInactiveStyle: 'none', rightClickSelectsWord: false,
      theme: { background: theme.colors.terminal, foreground: '#d4d4d4', selectionBackground: '#365575', black: '#1e1e1e', red: '#f14c4c', green: '#6a9955', yellow: '#d7ba7d', blue: '#569cd6', magenta: '#c586c0', cyan: '#4ec9b0', white: '#d4d4d4', brightBlack: '#808080', brightRed: '#f48771', brightGreen: '#b5cea8', brightYellow: '#dcdcaa', brightBlue: '#9cdcfe', brightMagenta: '#d670d6', brightCyan: '#4ec9b0', brightWhite: '#ffffff' },
    }); const fit = new FitAddon(); term.loadAddon(fit); term.open(host.current!); terminal.current = term; written.current = [];
    let dragging = false; let timer: ReturnType<typeof setTimeout> | undefined;
    const copy = () => { const text = term.getSelection(); if (text) void desktop.copyPluginText(text).catch(error => report.current(String(error), true)); };
    const selected = term.onSelectionChange(() => { clearTimeout(timer); if (autoCopy.current && !dragging) timer = setTimeout(copy, 180); });
    const down = (event: PointerEvent) => { if (event.button === 0) { dragging = true; clearTimeout(timer); } };
    const up = () => { if (!dragging) return; dragging = false; if (autoCopy.current) { clearTimeout(timer); timer = setTimeout(copy, 0); } };
    const context = (event: MouseEvent) => { event.preventDefault(); event.stopPropagation(); clearTimeout(timer); const rect = element.getBoundingClientRect(); setMenu({ x: event.clientX || rect.left + 16, y: event.clientY || rect.top + 16, text: term.getSelection() }); };
    const key = (event: KeyboardEvent) => { if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "c") { event.preventDefault(); event.stopPropagation(); if (!event.repeat && term.hasSelection()) copy(); } };
    const nativeCopy = (event: ClipboardEvent) => { if (term.hasSelection() && event.clipboardData) { event.preventDefault(); event.clipboardData.setData('text/plain', term.getSelection()); } };
    const element = host.current!;
    element.addEventListener('pointerdown', down, true); window.addEventListener('pointerup', up);
    element.addEventListener('contextmenu', context, true); element.addEventListener('keydown', key, true); element.addEventListener('copy', nativeCopy, true);
    const resizeToHost=()=>{if(!host.current?.clientWidth||!host.current.clientHeight)return;const dimensions=fit.proposeDimensions();if(!dimensions)return;term.resize(wrapping.current?dimensions.cols:Math.max(dimensions.cols,horizontalColumns.current),dimensions.rows);if(term.element)term.element.style.width=wrapping.current?'':term.element.querySelector<HTMLElement>('.xterm-screen')?.style.width??'';if(followRef.current)term.scrollToBottom();};
    resizeTerminal.current=resizeToHost;
    const resize = new ResizeObserver(resizeToHost); resize.observe(host.current!); resizeToHost();
    return () => { clearTimeout(timer); selected.dispose(); element.removeEventListener('pointerdown', down, true); window.removeEventListener('pointerup', up); element.removeEventListener('contextmenu', context, true); element.removeEventListener('keydown', key, true); element.removeEventListener('copy', nativeCopy, true); resize.disconnect(); terminal.current = null; resizeTerminal.current=()=>{}; term.dispose(); };
    // The theme is updated below without replacing scrollback or text selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { const term = terminal.current; if (!term) return; term.options.fontSize = theme.fonts.code; term.options.theme = { ...term.options.theme, background: theme.colors.terminal }; resizeTerminal.current(); }, [theme]);
  useEffect(()=>{resizeTerminal.current();},[preferences.terminalWrap,chunks]);
  const previousView = useRef(viewKey);
  useEffect(() => {
    const term = terminal.current; if (!term) return;
    const reset = previousView.current !== viewKey || written.current.length > chunks.length || written.current.some((text, index) => text !== chunks[index]);
    const from = reset ? 0 : written.current.length; const viewport = term.buffer.active.viewportY;
    if (reset) term.reset();
    if (chunks.length > from) term.write(chunks.slice(from).join(''), () => { if (terminal.current !== term) return; if (followRef.current) term.scrollToBottom(); else if (!reset) term.scrollToLine(viewport); });
    written.current = chunks; previousView.current = viewKey;
  }, [chunks, viewKey]);
  useEffect(() => { if (follow) terminal.current?.scrollToBottom(); }, [follow]);
  useEffect(() => { setMenu(null); }, [viewKey]);
  useLayoutEffect(() => {
    const element = menuElement.current; if (!menu || !element) return;
    element.showPopover?.();
    const rect = element.getBoundingClientRect();
    element.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - rect.width - 8))}px`;
    element.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - rect.height - 8))}px`;
    (element.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? element).focus();
    const dismiss = (event: PointerEvent) => { if (!element.contains(event.target as Node)) setMenu(null); };
    const close = () => setMenu(null);
    document.addEventListener('pointerdown', dismiss, true); window.addEventListener('resize', close);
    return () => { document.removeEventListener('pointerdown', dismiss, true); window.removeEventListener('resize', close); };
  }, [menu]);
  function copyFromMenu() { if (menu?.text) void desktop.copyPluginText(menu.text).catch(error => report.current(String(error), true)); setMenu(null); terminal.current?.focus(); }
  return <><div className={`ansi-terminal${preferences.terminalWrap?'':' no-wrap'}`} ref={host} role="log" aria-label={label} />{menu && createPortal(<div ref={menuElement} popover="manual" role="menu" aria-label={tr("Terminal context menu")} tabIndex={-1} className="picker-menu terminal-context-menu" style={{ left: menu.x, top: menu.y }} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setMenu(null); terminal.current?.focus(); } else if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'c') { event.preventDefault(); event.stopPropagation(); if (!event.repeat && menu.text) copyFromMenu(); } }}>
    <button type="button" role="menuitem" disabled={!menu.text} title={menu.text ? tr("Copy terminal selection") : tr("Select terminal text first")} onClick={copyFromMenu}><span>{tr("Copy")}</span><span className="muted">Ctrl+C</span></button>
  </div>, host.current?.closest('dialog') ?? document.body)}</>;
}

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './select.css';
const MenuIcon = ({ check = false }: { check?: boolean }) => <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d={check ? 'm5 12 4 4L19 6' : 'm6 9 6 6 6-6'} /></svg>;
export type MenuOption = { value: string; label: ReactNode; title?: string; disabled?: boolean };
export function MenuPicker({ label, value, options, onSelect, title, ariaLabel, className = '', restoreFocus = true, disabled = false, combobox = false }: {
  label: ReactNode; value: string; options: MenuOption[]; onSelect: (value: string) => void; title?: string; ariaLabel: string; className?: string; restoreFocus?: boolean; disabled?: boolean; combobox?: boolean;
}) {
  const [open, setOpen] = useState(false); const [active, setActive] = useState(0); const [position, setPosition] = useState<React.CSSProperties>({ left: 0, top: 0, width: 260 });
  const trigger = useRef<HTMLButtonElement>(null); const menu = useRef<HTMLDivElement>(null); const id = useId();
  // Native modal dialogs make nodes outside their subtree inert, even visible popovers.
  // Keep the popup inside its owning dialog so pointer and keyboard input can reach it.
  function close() { setOpen(false); if (restoreFocus) trigger.current?.focus(); }
  function select(index: number) { const option = options[index]; if (!option || option.disabled) return; close(); onSelect(option.value); }
  useLayoutEffect(() => {
    if (!open || disabled) return;
    function place() { const rect = trigger.current!.getBoundingClientRect(); const width = Math.min(Math.max(rect.width, combobox ? 160 : 240), window.innerWidth - 16); const styles = getComputedStyle(trigger.current!); const colors = Object.fromEntries(['surface','text','line','accent','accent-soft','muted','font-label'].map(key => [`--${key}`, styles.getPropertyValue(`--${key}`)])); setPosition({ ...colors, left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)), top: Math.max(8, Math.min(rect.bottom + 5, window.innerHeight - Math.min(300, options.length * 38 + 12) - 8)), width }); }
    place(); menu.current?.showPopover?.();
    const selected = options.findIndex(item => item.value === value && !item.disabled); const index = selected < 0 ? Math.max(0, options.findIndex(item => !item.disabled)) : selected; setActive(index); menu.current?.querySelector<HTMLButtonElement>(`[data-index="${index}"]`)?.focus();
    const dismiss = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setOpen(false); };
    const scroll = (event: Event) => { if (!menu.current?.contains(event.target as Node)) setOpen(false); };
    window.addEventListener('resize', place); document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('scroll', scroll, true);
    return () => { window.removeEventListener('resize', place); document.removeEventListener('pointerdown', dismiss, true); document.removeEventListener('scroll', scroll, true); };
  }, [open, options.length, value, disabled, combobox]);
  function move(delta: number) { let index = active; for (let count = 0; count < options.length; count++) { index = (index + delta + options.length) % options.length; if (!options[index].disabled) break; } setActive(index); menu.current?.querySelector<HTMLButtonElement>(`[data-index="${index}"]`)?.focus(); }
  return <div className={`menu-picker ${className}`}><button ref={trigger} type="button" role={combobox ? 'combobox' : undefined} disabled={disabled} className="menu-picker-trigger" aria-label={ariaLabel} aria-haspopup="listbox" aria-expanded={open && !disabled} aria-controls={open ? id : undefined} title={title} onClick={() => setOpen(!open)} onKeyDown={e => { if (['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); setOpen(true); } }}>{label}<MenuIcon /></button>
    {open && !disabled && createPortal(<div ref={menu} id={id} popover="manual" role="listbox" aria-label={ariaLabel} className="picker-menu" style={position} onKeyDown={e => { if (e.key === 'Escape' || e.key === 'Tab') { if (e.key === 'Escape') e.preventDefault(); e.stopPropagation(); close(); } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); } else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); const enabled = options.map((o,i) => o.disabled ? -1 : i).filter(i => i >= 0); const index = e.key === 'Home' ? enabled[0] : enabled[enabled.length - 1]; if (index !== undefined) { setActive(index); menu.current?.querySelector<HTMLButtonElement>(`[data-index="${index}"]`)?.focus(); } } }}>
      {options.map((option, index) => <button key={option.value} type="button" role="option" data-index={index} aria-selected={value === option.value} disabled={option.disabled} title={option.title} tabIndex={active === index ? 0 : -1} onClick={() => select(index)}>{option.label}{value === option.value && <MenuIcon check />}</button>)}
    </div>, trigger.current?.closest('dialog') ?? document.body)}
  </div>;
}

import { Children, isValidElement, useRef, useState, type ReactNode, type SelectHTMLAttributes } from 'react';
import { MenuPicker } from './MenuPicker';
type Option = { value: string; label: ReactNode; disabled: boolean; hidden: boolean; title?: string };
function optionsOf(children: ReactNode, parentDisabled = false): Option[] {
  return Children.toArray(children).flatMap(child => {
    if (!isValidElement<{ value?: string | number; children?: ReactNode; disabled?: boolean; hidden?: boolean; title?: string }>(child)) return [];
    if (child.type === 'option') return [{ value: String(child.props.value ?? child.props.children ?? ''), label: child.props.children, disabled: Boolean(parentDisabled || child.props.disabled), hidden: Boolean(child.props.hidden), title: child.props.title }];
    return optionsOf(child.props.children, parentDisabled || child.props.disabled);
  });
}
/** Same form API as select; one themed, keyboard-accessible popup throughout the app. */
export function Select({ children, className = '', style, onChange, value, defaultValue, disabled, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  const options = optionsOf(children);
  const native = useRef<HTMLSelectElement>(null); const [local, setLocal] = useState(String(defaultValue ?? options[0]?.value ?? ''));
  const current = String(value ?? local);
  const label = options.find(option => option.value === current)?.label ?? options[0]?.label ?? '';
  return <div className={`select-control ${className}`} style={style} title={props.title}>
    <select {...props} hidden aria-hidden="true" tabIndex={-1} ref={native} disabled={disabled} value={value === undefined ? undefined : value} defaultValue={defaultValue} onChange={event => { setLocal(event.target.value); onChange?.(event); }}>{children}</select>
    <MenuPicker combobox disabled={disabled} className="select-picker" label={<span className="select-label">{label}</span>} value={current} options={options.filter(option => !option.hidden)} title={props.title} ariaLabel={props['aria-label'] ?? props.title ?? props.name ?? '选择'} onSelect={selected => {
      if (!native.current) return;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(native.current, selected);
      native.current.dispatchEvent(new Event('change', { bubbles: true }));
    }} />
  </div>;
}

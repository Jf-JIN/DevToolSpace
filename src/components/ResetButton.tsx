import { Icon } from './Icon';

export function ResetButton({ changed, title, label = title, disabled = false, onClick }: {
  changed: boolean; title: string; label?: string; disabled?: boolean; onClick: () => void;
}) {
  if (!changed) return null;
  return <button type="button" className="icon-button reset-button" title={title} aria-label={label} disabled={disabled} onClick={onClick}><Icon name="refresh" size={14} /></button>;
}

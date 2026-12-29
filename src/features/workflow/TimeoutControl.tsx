import { t as tr } from "../../i18n";
import { useEffect, useState } from 'react';
export function TimeoutControl({ timeout, onChange }: { timeout: number; onChange: (seconds: number) => void }) {
  const [value, setValue] = useState(String(timeout || 60));
  useEffect(() => { if (timeout > 0) setValue(String(timeout)); }, [timeout]);
  const valid = (text: string) => /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= 86400;
  return <div className="timeout-control">
    <label className="checkbox-row" title={tr("Unchecked means no execution limit; manual stopping remains available. Enable to set 1–86400 seconds.")}><input type="checkbox" aria-label={tr("Enable step timeout")} checked={timeout > 0} onChange={event => onChange(event.target.checked ? valid(value) ? Number(value) : 60 : 0)} />{tr("Enable timeout")}</label>
    <input aria-label={tr("Timeout seconds")} type="number" min="1" max="86400" disabled={timeout === 0} value={value} title={timeout === 0 ? tr("No time limit; enable to set seconds") : tr("Timeout seconds")} onChange={event => { setValue(event.target.value); if (valid(event.target.value)) onChange(Number(event.target.value)); }} onBlur={() => { if (!valid(value)) setValue(String(timeout || 60)); }} />
  </div>;
}

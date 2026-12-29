import { useEffect, useState } from 'react';
const key = 'devtoolspace.ui.font-size';
function initial() { try { const value = Number(localStorage.getItem(key)); return [16, 18, 20].includes(value) ? value : 16; } catch { return 16; } }
export function useFontSize() {
  const [size, setSize] = useState(initial);
  useEffect(() => { document.documentElement.style.setProperty('--app-font-size', `${size}px`); try { localStorage.setItem(key, String(size)); } catch { /* The selected font size still applies for this session. */ } }, [size]);
  return [size, setSize] as const;
}

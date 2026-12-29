import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { DevToolSpacePluginSDK } from '@devtoolspace/plugin-sdk';
import {createTranslator} from '@devtoolspace/plugin-sdk';
import {useTranslation} from '@devtoolspace/plugin-sdk/ui/useTranslation.js';
import en from './locales/en-US.json';
import zh from './locales/zh-CN.json';
import { Select } from '@devtoolspace/plugin-sdk/ui/Select.js';
import './style.css';
const sdk: DevToolSpacePluginSDK = window.devtoolspace;
const language=sdk.i18n?.createTranslator({messages:{'en-US':en,'zh-CN':zh}})??createTranslator({messages:{'en-US':en,'zh-CN':zh}});
const commands = { python: 'python -m PyInstaller --onefile app.py', rust: 'cargo build --release' };
function App() {
  const {t,resolvedLocale,direction}=useTranslation(language);
  const [command, setCommand] = useState(commands.python), [status, setStatus] = useState('Loading…'), [busy, setBusy] = useState(true);
  useEffect(() => { let active = true; void sdk.storage.get('command').then(saved => { if (active && typeof saved === 'string') setCommand(saved); }).catch(error => { if (active) setStatus(String(error)); }).finally(() => { if (active) setBusy(false); }); return () => { active = false; }; }, []);
  async function action(work: () => Promise<unknown>, message: string) { setBusy(true); try { await work(); setStatus(message); } catch (error) { setStatus(String(error)); } finally { setBusy(false); } }
  return <main lang={resolvedLocale} dir={direction}><h2>{t('React Command Notes')}</h2><label>{t('Preset')}<Select aria-label={t('Command preset')} defaultValue="python" disabled={busy} onChange={event => setCommand(commands[event.target.value as keyof typeof commands])}><option value="python">Python</option><option value="rust">Rust</option></Select></label><label>{t('Command')}<textarea spellCheck={false} disabled={busy} value={command} onChange={event => setCommand(event.target.value)} /></label><div className="actions"><button disabled={busy} onClick={() => void action(() => sdk.ui.copyText(command), 'Copied')}>{t('Copy')}</button><button disabled={busy} onClick={() => void action(() => sdk.storage.set('command', command), 'Draft saved')}>{t('Save draft')}</button><button disabled={busy} onClick={() => void action(() => sdk.ui.openWindow('main'), 'Window opened')}>{t('Separate window')}</button></div><p role="status">{t(busy ? 'Loading…' : status === 'Loading…' ? 'Ready. This plugin never executes commands.' : status)}</p></main>;
}
createRoot(document.getElementById('root')!).render(<App />);

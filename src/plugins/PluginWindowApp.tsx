import { t as tr, syncWindowLanguage } from "../i18n";
import { useCallback, useEffect, useRef, useState } from 'react';
import { desktop } from '../api/desktop';
import { connectPluginWindow } from './window-bridge';
import { PluginContent } from './PluginSurface';
import type { PluginContext, PluginWindowSnapshot } from './types';
import { Icon } from '../components/Icon';
import { afterWindowLayout } from '../utils/window-ready';
declare global { interface Window { __DEVTOOLSPACE_PLUGIN_SESSION__?: string; } }
export function pluginWindowSession() { return window.__DEVTOOLSPACE_PLUGIN_SESSION__ ?? new URLSearchParams(window.location.search).get('pluginWindow'); }
export function PluginWindowApp({ sessionId }: { sessionId: string }) {
  const [client, setClient] = useState<Awaited<ReturnType<typeof connectPluginWindow>> | null>(null); const [snapshot, setSnapshot] = useState<PluginWindowSnapshot | null>(null);
  const [error, setError] = useState(''); const [retry, setRetry] = useState(0); const [generation, setGeneration] = useState(0);
  const lastLocale=useRef<PluginContext['locale']>(undefined);
  const acceptLocale=useCallback((locale:NonNullable<PluginContext['locale']>)=>{if((locale.revision??0)<(lastLocale.current?.revision??0))return false;lastLocale.current=locale;syncWindowLanguage(locale.id);return true;},[]);
  useEffect(() => {
    void desktop.tracePluginWindow('child-start', sessionId);
    let disposed = false; let connection: Awaited<ReturnType<typeof connectPluginWindow>> | undefined; let cancelReveal: (() => void) | undefined;let stopLocale:(()=>void)|undefined;
    void (async () => { try { connection = await connectPluginWindow(sessionId); if (disposed) { connection.dispose(); return; } void desktop.tracePluginWindow('child-connected', sessionId); const data = await connection.request('$hello') as PluginWindowSnapshot;
      if (disposed) { connection.dispose(); return; }
      Object.entries(data.theme).forEach(([key, value]) => { if (key.startsWith('--')) document.documentElement.style.setProperty(key, value); }); document.documentElement.style.colorScheme = data.theme['color-scheme'] || 'light';
      const latest=connection.latestLocale();if(latest&&(latest.revision??0)>=(data.locale?.revision??0))data.locale=latest;
      lastLocale.current=undefined;if(data.locale)acceptLocale(data.locale);
      void desktop.tracePluginWindow('child-snapshot', sessionId); setSnapshot(data); setClient(connection); setError('');
      stopLocale=connection.onLocaleChange(locale=>{if(!disposed&&acceptLocale(locale))setSnapshot(current=>current&&(locale.revision??0)>=(current.locale?.revision??0)?{...current,locale}:current);});
    } catch (reason) { void desktop.tracePluginWindow('child-error', String(reason)); if (!disposed) setError((reason as Error).message); }
    finally { if (!disposed) cancelReveal = afterWindowLayout(() => { if (!disposed) void desktop.showWindow().catch(() => undefined); }); } })();
    return () => { disposed = true;stopLocale?.(); cancelReveal?.(); connection?.dispose(); };
  }, [sessionId, retry,acceptLocale]);
  useEffect(() => {
    if (!client) return; let stopped = false, inFlight = false, lastTheme = '';
    const timer = setInterval(() => { if (inFlight) return; inFlight = true;
      void client.request('context.get').then(value => { if (stopped) return; const context = value as PluginContext;
        if(context.locale&&acceptLocale(context.locale))setSnapshot(current=>current&&JSON.stringify(current.locale)!==JSON.stringify(context.locale)&&(context.locale!.revision??0)>=(current.locale?.revision??0)?{...current,locale:context.locale}:current);
        const key = JSON.stringify(context.theme); if (key === lastTheme) return; lastTheme = key;
        Object.entries(context.theme).forEach(([key, value]) => { if (key.startsWith('--')) document.documentElement.style.setProperty(key, value); }); document.documentElement.style.colorScheme = context.theme['color-scheme'] || 'light';
      }).catch(() => undefined).finally(() => { inFlight = false; });
    }, 1800); return () => { stopped = true; clearInterval(timer); };
  }, [client,acceptLocale]);
  const call = useCallback((method: string, args?: unknown) => client ? client.request(method, args) : Promise.reject(new Error(tr("Plugin window is not connected yet."))), [client]);
  async function close() { if (desktop.isNative()) { const { getCurrentWindow } = await import('@tauri-apps/api/window'); await getCurrentWindow().destroy(); } else window.close(); }
  return <div className="plugin-window-shell"><div className="plugin-window-toolbar"><Icon name="plugin" size={17} /><strong>{snapshot?.pack.manifest.name ?? tr("Plugin window")}</strong><span className="toolbar-spacer" /><button className="icon-button" title={tr("Reload plugin view")} aria-label={tr("Reload plugin view")} onClick={() => setGeneration(n => n + 1)}><Icon name="refresh" size={15} /></button><button className="button small" onClick={() => void close()}>{tr("Close")}</button></div>
    {error ? <div className="plugin-window-error"><div className="notice notice-error" role="alert">{error}</div><button className="button" onClick={() => { setError(''); setRetry(n => n + 1); }}>{tr("Retry connection")}</button></div> : snapshot && client ? <PluginContent locale={snapshot.locale} permissions={snapshot.permissions} debug={snapshot.debug} key={generation} pack={snapshot.pack} viewId={snapshot.session.viewId} call={call} onError={message => { void client.request('$error', message).catch(() => undefined); }} /> : <div className="page-loading"><span className="loading-spinner" />{tr("Connecting to main window…")}</div>}
  </div>;
}

import { t as tr, getLanguageSnapshot, subscribeLanguage } from "../i18n";
import { useEffect, useRef, useState } from 'react';
import { connect, PortMessenger, type Connection } from 'penpal';
import { Icon } from '../components/Icon';
import { previewId as id } from '../utils/id';
import { createFrameDocument } from './frame-document';
import type { PluginView } from './types';
import { readPluginTheme } from './theme';
import type { DebugScript } from './development-maps';
import type {PluginLocale} from '../plugin-sdk/types';
type FrameMethods = { updateTheme(theme: Record<string, string>): void; updateLocale(locale:PluginLocale):void };
export type PluginCaller = (method: string, args?: unknown) => Promise<unknown>;
export function PluginFrame({ view, call, onError, onReady, debug, allowCompute = false, locale }: { view: PluginView; call: PluginCaller; onError: (message: string) => void; onReady?: () => void; debug?:DebugScript; allowCompute?:boolean; locale?:PluginLocale }) {
  const ref = useRef<HTMLIFrameElement>(null); const handlers = useRef({ call, onError, onReady }); handlers.current = { call, onError, onReady };
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading'); const [error, setError] = useState(''); const [reload, setReload] = useState(0);
  const localeOverride=useRef(locale);localeOverride.current=locale;const pushLocale=useRef<(()=>void)|undefined>(undefined);
  useEffect(()=>{pushLocale.current?.();},[locale]);
  useEffect(() => {
    const frame = ref.current!; const frameId = id(); let connection: Connection<FrameMethods> | undefined; let disposed = false, failed = false, ready = false, phase = 'bootstrap';
    const document = createFrameDocument(view, frameId, debug, allowCompute); setState('loading'); setError('');
    function fail(message: string) { if (disposed || failed) return; failed = true; clearTimeout(timeout); setState('error'); setError(message); handlers.current.onError(message); }
    const timeout = setTimeout(() => fail(phase === 'bootstrap' ? tr("Plugin startup script did not load. Reload to try again.") : phase === 'context' ? tr("Plugin context request timed out. Reload to try again.") : tr("Plugin view initialization timed out. Reload to try again.")), 15000);
    const message = (event: MessageEvent) => {
      if (disposed || failed || event.source !== frame.contentWindow || event.data?.frameId !== frameId) return;
      if (event.data.type === 'dts-plugin-phase') { phase = String(event.data.phase); return; }
      if (event.data.type === 'dts-plugin-bootstrap-error') { clearTimeout(timeout); fail(String(event.data.message).slice(0, 500)); return; }
      if (event.data.type !== 'dts-plugin-ready' || connection) return;
      phase = 'connection';
      const channel = new MessageChannel();
      connection = connect<FrameMethods>({ messenger: new PortMessenger({ port: channel.port1 }), timeout: 10000, methods: {
        call: (method: string, args?: unknown) => handlers.current.call(method, args),
        ready: () => { if (!disposed && !failed && !ready) { ready = true; clearTimeout(timeout); setState('ready'); handlers.current.onReady?.(); } },
        reportError: (message: string) => { clearTimeout(timeout); fail(String(message).slice(0, 500)); },
      } });
      void connection.promise.then(remote=>{if(!disposed)return remote.updateLocale(localeOverride.current??getLanguageSnapshot());}).catch(reason => fail(String(reason?.message ?? reason)));
      frame.contentWindow!.postMessage(document.connectMessage, '*', [channel.port2]);
    };
    const observer = new MutationObserver(() => { if (connection) void connection.promise.then(remote => { if (!disposed) return remote.updateTheme(readPluginTheme()); }).catch(() => undefined); });
    observer.observe(window.document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
    const updateLocale=()=>{if(connection)void connection.promise.then(remote=>{if(!disposed)return remote.updateLocale(localeOverride.current??getLanguageSnapshot());}).catch(()=>undefined);};
    pushLocale.current=updateLocale;const stopLanguage=subscribeLanguage(updateLocale);
    window.addEventListener('message', message); frame.srcdoc = document.document;
    return () => { disposed = true;pushLocale.current=undefined;stopLanguage(); clearTimeout(timeout); observer.disconnect(); window.removeEventListener('message', message); connection?.destroy(); frame.srcdoc = ''; };
  }, [view.id, view.html, view.css, view.js, reload, debug?.name, debug?.sourceMap, allowCompute]);
  return <div className={`plugin-frame-container frame-${state}`}>
    <iframe ref={ref} sandbox="allow-scripts" title={view.title} className="plugin-frame" referrerPolicy="no-referrer" />
    {state === 'loading' && <div className="plugin-frame-loading" role="status"><span className="loading-spinner" />{tr("Opening…")}</div>}
    {state === 'error' && <div className="plugin-frame-error" role="alert"><Icon name="warning" /><span>{error}</span><button className="button small" onClick={() => setReload(n => n + 1)}><Icon name="refresh" size={14} />{tr("Reload")}</button></div>}
  </div>;
}

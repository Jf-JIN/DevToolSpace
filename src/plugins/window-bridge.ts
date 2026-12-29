import { desktop } from '../api/desktop';
import { previewId as id } from '../utils/id';
import type { PluginService } from './service';
import type { PluginWindowSnapshot } from './types';
import type {PluginLocale} from '../plugin-sdk/types';
import {getLanguageSnapshot,subscribeLanguage} from '../i18n';
const REQUEST = 'devtoolspace-plugin-request', REPLY = 'devtoolspace-plugin-reply';
const LOCALE='devtoolspace-plugin-locale';
type Request = { type: typeof REQUEST; sessionId: string; requestId: string; method: string; args?: unknown };
type Reply = { type: typeof REPLY; sessionId: string; requestId: string; ok: boolean; value?: unknown; error?: string };
function validRequest(value: unknown): value is Request { const p = value as Request; return Boolean(p && p.type === REQUEST && typeof p.sessionId === 'string' && p.sessionId.length < 100 && typeof p.requestId === 'string' && p.requestId.length < 100 && typeof p.method === 'string' && p.method.length < 80); }
export type PluginWindowHost = { open(sessionId: string, title: string): Promise<void>; close(sessionId: string): void; dispose(): void };
export function createPluginWindowHost(service: PluginService,debug?: (pluginId:string,viewId:string)=>PluginWindowSnapshot['debug']): PluginWindowHost {
  const windows = new Map<string, Window>(); let disposed = false; let stopNative: (() => void) | undefined; let stopClosed: (() => void) | undefined;
  async function handle(request: Request, reply: (value: Reply) => void) {
    const session = service.session(request.sessionId); if (!session) { reply({ type: REPLY, sessionId: request.sessionId, requestId: request.requestId, ok: false, error: '插件窗口会话已结束. ' }); return; }
    try { let value: unknown;
      if (request.method === '$close') { service.endSession(session.id); }
      else if (request.method === '$hello') { const plugin = service.validateView(session.pluginId, session.viewId);
        void desktop.tracePluginWindow('host-hello', request.sessionId);
        value = { pack: plugin.pack, permissions: plugin.grants.permissions, session, theme: service.context(session.pluginId).theme,locale:service.context(session.pluginId).locale, debug:debug?.(session.pluginId,session.viewId) } satisfies PluginWindowSnapshot;
      } else if (request.method === '$error') { service.reportError(session.pluginId, String(request.args).slice(0, 500)); }
      else { value = await service.invoke(session.pluginId, request.method, request.args); }
      reply({ type: REPLY, sessionId: request.sessionId, requestId: request.requestId, ok: true, value });
    } catch (reason) { reply({ type: REPLY, sessionId: request.sessionId, requestId: request.requestId, ok: false, error: reason instanceof Error ? reason.message : String(reason) }); }
  }
  function message(event: MessageEvent) { if (!validRequest(event.data)) return; const child = windows.get(event.data.sessionId); if (!child || event.source !== child) return;
    void handle(event.data, value => { if (!child.closed) child.postMessage(value, '*'); }); }
  window.addEventListener('message', message);
  const stopLanguage=subscribeLanguage(()=>{
    const locale=getLanguageSnapshot();
    for(const session of service.getSnapshot().sessions){
      if(!service.get(session.pluginId)?.enabled)continue;
      const payload={type:LOCALE,sessionId:session.id,locale};const child=windows.get(session.id);
      if(child&&!child.closed)child.postMessage(payload,'*');
      if(desktop.isNative()&&session.windowLabel)void import('@tauri-apps/api/window').then(({getCurrentWindow})=>getCurrentWindow().emitTo(session.windowLabel!,LOCALE,payload)).catch(()=>undefined);
    }
  });
  const nativeReady = desktop.isNative() ? (async () => {
    const { getCurrentWindow } = await import('@tauri-apps/api/window'); const current = getCurrentWindow();
    const off = await current.listen<Request>(REQUEST, event => { if (!validRequest(event.payload)) return; const session = service.session(event.payload.sessionId); if (!session?.windowLabel) return;
      void handle(event.payload, value => { void current.emitTo(session.windowLabel!, REPLY, value).catch(reason => { void desktop.tracePluginWindow('reply-error', String(reason)); }); }); });
    const closed = await current.listen<string>('plugin-window-closed', event => { service.endSession(event.payload); });
    if (disposed) { off(); closed(); } else { stopNative = off; stopClosed = closed; }
  })() : Promise.resolve();
  // Avoid an unhandled rejection before the first window request; open() reports it.
  void nativeReady.then(() => { void desktop.tracePluginWindow('listeners-ready'); }, reason => { void desktop.tracePluginWindow('listeners-error', String(reason)); });
  const timer = setInterval(() => { for (const [session, child] of windows) if (child.closed) { windows.delete(session); service.endSession(session); } }, 1200);
  return {
    async open(sessionId, title) {
      if (disposed) throw new Error('插件窗口宿主已关闭. ');
      if (desktop.isNative()) { void desktop.tracePluginWindow('listeners-wait', sessionId); await nativeReady; void desktop.tracePluginWindow('native-invoke', sessionId); await desktop.openPluginWindow(sessionId, title); void desktop.tracePluginWindow('native-open-returned', sessionId); return; }
      const existing = windows.get(sessionId); if (existing && !existing.closed) { existing.focus(); return; }
      const url = new URL(window.location.href); url.searchParams.set('pluginWindow', sessionId); url.hash = '';
      const child = window.open(url.href, `devtoolspace-plugin-${sessionId}`, 'width=940,height=680,resizable=yes,scrollbars=yes');
      if (!child) throw new Error('独立窗口被浏览器拦截, 请允许此页面打开窗口后重试. '); windows.set(sessionId, child);
    },
    close(sessionId) { const child = windows.get(sessionId); if (child && !child.closed) child.close(); windows.delete(sessionId);
      if (desktop.isNative()) void desktop.closePluginWindow(sessionId).catch(() => undefined); },
    dispose() { disposed = true;stopLanguage(); clearInterval(timer); window.removeEventListener('message', message); stopNative?.(); stopClosed?.();
      if (desktop.isNative()) for (const session of service.getSnapshot().sessions) { void desktop.closePluginWindow(session.id).catch(() => undefined); }
      for (const [session, child] of windows) { if (!child.closed) child.close(); service.endSession(session); } windows.clear();
    },
  };
}
export async function connectPluginWindow(sessionId: string) {
  const pending = new Map<string, { resolve(value: unknown): void; reject(error: Error): void; timer?: ReturnType<typeof setTimeout> }>();
  let send: (request: Request) => void; let stop: () => void;
  let latestLocale:PluginLocale|undefined;const localeListeners=new Set<(locale:PluginLocale)=>void>();
  function receiveLocale(value:{type?:string;sessionId?:string;locale?:PluginLocale}) {
    const next=value?.locale;if(value?.type!==LOCALE||value.sessionId!==sessionId||!next||typeof next.id!=='string'||next.id.length>64||!['ltr','rtl'].includes(next.direction)||(next.revision??0)<(latestLocale?.revision??0))return;
    latestLocale=next;for(const listener of localeListeners)listener(next);
  }
  function receive(reply: Reply) { if (!reply || reply.type !== REPLY || reply.sessionId !== sessionId) return; const request = pending.get(reply.requestId); if (!request) return; clearTimeout(request.timer); pending.delete(reply.requestId);
    if (reply.ok) request.resolve(reply.value); else request.reject(new Error(reply.error ?? '插件请求失败. ')); }
  if (desktop.isNative()) {
    const { getCurrentWindow } = await import('@tauri-apps/api/window'); const current = getCurrentWindow();
    const offReply=await current.listen<Reply>(REPLY,event=>receive(event.payload));let offLocale:()=>void;
    try {offLocale=await current.listen<{type:string;sessionId:string;locale:PluginLocale}>(LOCALE,event=>receiveLocale(event.payload));}catch(error){offReply();throw error;}
    stop=()=>{offReply();offLocale();};send = request => { void current.emitTo('main', REQUEST, request).catch(() => receive({ type: REPLY, sessionId, requestId: request.requestId, ok: false, error: '无法连接主窗口. ' })); };
  } else {
    const opener = window.opener as Window | null; if (!opener || opener.closed) throw new Error('主窗口不可用, 请从主窗口重新打开插件. ');
    const listener = (event: MessageEvent) => { if (event.source === opener){receive(event.data);receiveLocale(event.data);} }; window.addEventListener('message', listener); stop = () => window.removeEventListener('message', listener);
    send = request => opener.postMessage(request, '*');
  }
  return {
    onLocaleChange(listener:(locale:PluginLocale)=>void){localeListeners.add(listener);if(latestLocale)listener(latestLocale);return()=>{localeListeners.delete(listener);};},
    latestLocale:()=>latestLocale,
    request(method: string, args?: unknown): Promise<unknown> {
      const requestId = id(); return new Promise((resolve, reject) => { const dialog = ['ui.pickPath', 'ui.readText', 'ui.saveText'].includes(method);
        const timer = dialog ? undefined : setTimeout(() => { pending.delete(requestId); reject(new Error('主窗口响应超时, 请确认主窗口仍然打开. ')); }, 10_000); pending.set(requestId, { resolve, reject, timer });
        send({ type: REQUEST, sessionId, requestId, method, args }); });
    },
    dispose() { stop();localeListeners.clear(); for (const request of pending.values()) { clearTimeout(request.timer); request.reject(new Error('插件窗口连接已关闭. ')); } pending.clear(); },
  };
}

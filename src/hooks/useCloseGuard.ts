import { useEffect, useRef, useState } from 'react';
import { api, hasActiveWork, previewMode } from '../api/client';
import { useWorkspace } from '../stores/WorkspaceStore';
import { useFeedback } from '../components/Feedback';
import { errorText } from '../utils/format';

/** Use the same unsaved-change flow for the menu and native window close. */
export function useCloseGuard() {
  const store = useWorkspace(); const { toast, confirm } = useFeedback();
  const [requested, setRequested] = useState(false); const [closed, setClosed] = useState(false); const [busy, setBusy] = useState(false);
  const current = useRef(store); current.current = store;
  const closing = useRef(false);
  async function close(discard = false) {
    if (current.current.hasUnsaved() && !discard) { setRequested(true); return; }
    if (closing.current) return; closing.current = true; setBusy(true);
    try { await api.closeWindow(); setRequested(false); setClosed(true); } finally { closing.current = false; setBusy(false); }
  }
  const performClose = useRef(close); performClose.current = close;
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => { if (!closing.current && (current.current.dirty || current.current.running)) { event.preventDefault(); event.returnValue = ''; } };
    let checking = false, disposed = false, unlisten: (() => void) | undefined;
    const request = () => { void (async () => {
      if (checking || closing.current) return; checking = true;
      try {
        if (previewMode && current.current.running) { toast('演示仍在运行, 请先取消或等待结束. '); current.current.setPage('run'); return; }
        if (!previewMode && (current.current.running || await hasActiveWork()) && !await confirm({ title: '结束运行并关闭? ', description: '取消正在执行的流程和插件构建, 保留运行记录. ', label: '结束并关闭', danger: true })) return;
        if (current.current.hasUnsaved()) setRequested(true); else await performClose.current();
      } catch (error) { toast(errorText(error), true); } finally { checking = false; }
    })();
    };
    if (!previewMode) void import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow().onCloseRequested(event => { event.preventDefault(); request(); })).then(stop => { if (disposed) stop(); else unlisten = stop; }).catch(error => toast(errorText(error), true));
    window.addEventListener('beforeunload', beforeUnload); window.addEventListener('ui-request-close', request);
    return () => { disposed = true; unlisten?.(); window.removeEventListener('beforeunload', beforeUnload); window.removeEventListener('ui-request-close', request); };
  }, [toast, confirm]);
  async function reopen() { setBusy(true); try { await store.reload(); setClosed(false); } finally { setBusy(false); } }
  async function discardAndClose() {
    if (!await confirm({ title: '确认不保存退出? ', description: `将放弃 ${current.current.changes.length} 项未保存更改. `, label: '不保存并退出', danger: true })) return;
    await close(true);
  }
  return { requested, closed, busy, dismiss: () => { if (!closing.current) setRequested(false); }, close: () => close(), discardAndClose, reopen };
}

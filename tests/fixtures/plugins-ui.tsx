import {writeCacheLocal} from '../../src/utils/cache';
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import App from '../../src/App';
import { mockControl } from '../../src/api/mock/control';
import { pyinstaller } from './plugin-packages';
import { workspaceProbe } from './workspace-probe';
import { pluginRecord } from '../../src/plugins/catalog';
import {selectLanguage} from '../../src/i18n';
export { createFrameDocument } from '../../src/plugins/frame-document';
export { storageProbe } from './plugin-packages';
export function seedLegacyCatalog() {
 writeCacheLocal('devtoolspace.onboarding.v1',JSON.stringify({version:1,status:'completed'}));
 selectLanguage('zh-CN');
 const plugins=[workspaceProbe,pyinstaller].map(pack=>pluginRecord(pack,{permissions:pack.manifest.permissions.filter(p=>p.name!=='workspace.variables'&&(pack!==workspaceProbe||p.name!=='workspace.read')).map(p=>p.name),projects:'*',readPaths:[]}));
 const entry=plugins.find(p=>p.pack.manifest.id===pyinstaller.manifest.id)!;entry.data.saved='keep';localStorage.setItem('devtoolspace.plugins.v1',JSON.stringify(plugins));return entry.grants;
}
export function mount(container: HTMLElement) {
  mockControl.configure({ mode: 'success', delay: 'instant', next: null });
  let mounts = 0, cleanups = 0;
  function Probe() { useEffect(() => { mounts++; return () => { cleanups++; }; }, []); return <App />; }
  const root = createRoot(container); flushSync(() => root.render(<StrictMode><Probe /></StrictMode>));
  return { lifecycle: () => ({ mounts, cleanups }), unmount: () => flushSync(() => root.unmount()), failNext: () => mockControl.configure({ next: { operation: 'pluginBackend', outcome: 'failure' } }) };
}

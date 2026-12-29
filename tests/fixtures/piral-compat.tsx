import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { createInstance, ExtensionSlot, PiralContext } from 'piral-core';

export function mount(container: HTMLElement) {
  const instance = createInstance({ id: 'compatibility', requestPilets: async () => [], loadPilet: async () => { throw new Error('Remote loading disabled'); } });
  const api = instance.createApi({ name: 'compat.test', version: '1.0.0', spec: 'v0', basePath: '', link: '', config: {}, dependencies: {} });
  function Counter() { const [count, setCount] = useState(0); return <button onClick={() => setCount(n => n + 1)}>点击 {count}</button>; }
  const dispose = api.registerExtension('compat.slot', Counter); const root = createRoot(container);
  flushSync(() => root.render(<StrictMode><PiralContext instance={instance}><ExtensionSlot name="compat.slot" /></PiralContext></StrictMode>));
  return { instance, disable() { flushSync(dispose); }, enable() { flushSync(() => { api.registerExtension('compat.slot', Counter); }); }, unmount() { flushSync(() => root.unmount()); } };
}

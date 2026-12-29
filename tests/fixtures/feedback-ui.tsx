import {writeCacheLocal} from '../../src/utils/cache';
import {selectLanguage} from '../../src/i18n';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { Select } from '../../src/components/Select';
import { useState } from 'react';
import { ServerDialog } from '../../src/features/servers/ServerDialog';
import App from '../../src/App';
import { Icon } from '../../src/components/Icon';
import { mockApi as api } from '../../src/api/mock';
import { mockControl } from '../../src/api/mock/control';
import { initialWorkspace, newProject, newStep, newBinding, newFlow } from '../../src/api/mock/factories';
export { desktop } from '../../src/api/desktop';
export { api, mockControl, initialWorkspace, newProject, newStep, newBinding, newFlow };
export function mountIcons(container: HTMLElement) {
  const drawing = `<svg width="80" height="40" viewBox="0 0 80 40"><defs><linearGradient id="paint"><stop stop-color="#ff0000"/></linearGradient><clipPath id="clip"><rect width="80" height="40"/></clipPath></defs><rect id="shape" width="80" height="40" style="fill:url('#paint');stroke:#123456;stroke-width:3" clip-path="url(#clip)"/><use href="#shape"/><circle cx="10" cy="10" r="3" changeable="f" fill="#000"/></svg>`;
  const root=createRoot(container);flushSync(()=>root.render(<><Icon name="settings" size={26} data-test="settings" /><Icon svg={drawing} size={20} data-test="raw-a" /><Icon svg={drawing} size={22} data-test="raw-b" /><Icon svg={<svg width={64} height={32}><rect width={64} height={32} fill="#ff9900" /></svg>} size={32} aria-label="自定义图标" data-test="jsx" /><Icon name="play" data-test="path" /></>));return ()=>flushSync(()=>root.unmount());
}
export function mount(container: HTMLElement, kind: string, callbacks: { close?: () => void; save?: (value: unknown) => void } = {}) {
  selectLanguage('zh-CN');
  writeCacheLocal('devtoolspace.onboarding.v1',JSON.stringify({version:1,status:'completed'}));
  function Picker() { const [value,setValue] = useState('a'); return <Select aria-label="统一菜单" value={value} onChange={event => setValue(event.target.value)}><option value="a">甲</option><option value="b">乙</option><option value="c" disabled>禁用</option></Select>; }
  const root=createRoot(container);flushSync(()=>root.render(kind === 'select' ? <Picker /> : kind === 'server' ? <ServerDialog server={newBinding('测试服务器','开发环境','127.0.0.1')} onClose={() => callbacks.close?.()} onSave={value => callbacks.save?.(value)} /> : <App />));return () => flushSync(()=>root.unmount());
}

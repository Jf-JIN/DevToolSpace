import { t as tr } from "../i18n";
import { Select } from '../components/Select';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Icon } from '../components/Icon';
import { readCache, writeCacheLocal } from '../utils/cache';
import { PluginToolButtons, usePlugins } from './PluginProvider';
import { PluginSurface } from './PluginSurface';
const widthKey = 'devtoolspace.plugins.panel-width';
function limit(width: number) { return Math.min(Math.max(350, Number.isFinite(width) ? width : 500), Math.max(350, Math.min(900, window.innerWidth - 94))); }
export function PluginTools() {
  const { active, panels, snapshot, service, openPanel, closePanel, openWindow } = usePlugins();
  const [width, setWidth] = useState(() => limit(Number(readCache(widthKey) || 500))), [expanded, setExpanded] = useState(false);
  const widthRef = useRef(width); widthRef.current = width; const drag = useRef<{ x: number; width: number } | null>(null);
  const plugin = snapshot.plugins.find(p => p.enabled && p.pack.manifest.id === active?.pluginId);
  useEffect(() => { const resize = () => setWidth(old => limit(old)); window.addEventListener('resize', resize); return () => { window.removeEventListener('resize', resize); document.body.classList.remove('resizing-plugin-panel'); }; }, []);
  useEffect(() => { if (!active) setExpanded(false); }, [active]);
  const saveWidth = (next: number) => { const value = limit(next); setWidth(value); writeCacheLocal(widthKey, String(value)); };
  return <>
    <aside className="plugin-tools-rail" aria-label={tr("Plugin toolbar")}><PluginToolButtons /></aside>
    <aside className={`plugin-tool-window ${expanded ? 'expanded' : ''}`} hidden={!plugin} aria-label={plugin ? tr("{0} tool window",[plugin.pack.manifest.name]) : tr("Plugin tool window")} style={{ '--plugin-width': `${width}px` } as CSSProperties}>
      <div className="plugin-panel-resizer" role="separator" aria-label={tr("Resize plugin panel")} aria-orientation="vertical" aria-valuemin={350} aria-valuemax={900} aria-valuenow={width} tabIndex={0} hidden={expanded}
        onKeyDown={event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); saveWidth(width + (event.key === 'ArrowLeft' ? 32 : -32)); } }}
        onPointerDown={event => { if (event.button !== 0) return; event.currentTarget.setPointerCapture(event.pointerId); drag.current = { x: event.clientX, width }; document.body.classList.add('resizing-plugin-panel'); }}
        onPointerMove={event => { if (drag.current) setWidth(limit(drag.current.width + drag.current.x - event.clientX)); }}
        onPointerUp={event => { if (!drag.current) return; drag.current = null; document.body.classList.remove('resizing-plugin-panel'); event.currentTarget.releasePointerCapture(event.pointerId); saveWidth(widthRef.current); }}
        onPointerCancel={() => { drag.current = null; document.body.classList.remove('resizing-plugin-panel'); }} />
      {plugin && active && <header className="plugin-tool-header"><strong title={plugin.pack.manifest.id}>{plugin.pack.manifest.name}</strong><span className="toolbar-spacer" />{plugin.pack.views.length > 1 && <Select aria-label={tr("Plugin view")} value={active.viewId} onChange={event => openPanel(active.pluginId, event.target.value)}>{plugin.pack.views.map(view => <option value={view.id} key={view.id}>{view.title}</option>)}</Select>}<button className="icon-button" aria-label={tr("Reload plugin view")} title={tr("Reload")} onClick={() => service.restart(active.pluginId)}><Icon name="refresh" size={14} /></button><button className="icon-button" aria-label={tr("Open plugin in separate window")} title={plugin.grants.permissions.includes('ui.window') ? tr("Separate window") : tr("Grant separate-window permission first")} disabled={!plugin.grants.permissions.includes('ui.window')} onClick={() => void openWindow(active.pluginId, active.viewId)}><Icon name="external" size={14} /></button><button className="icon-button" aria-label={expanded ? tr("Restore plugin panel") : tr("Expand plugin panel")} title={expanded ? tr("Restore") : tr("Expand")} onClick={() => setExpanded(old => !old)}><Icon name={expanded ? 'collapse' : 'expand'} size={14} /></button><button className="icon-button" aria-label={tr("Collapse plugin panel")} title={tr("Collapse")} onClick={closePanel}><Icon name="close" size={15} /></button></header>}
      <div className="plugin-tool-content">{panels.map(panel => snapshot.plugins.some(p => p.enabled && p.pack.manifest.id === panel.pluginId) && <div className="plugin-tool-page" key={`${panel.pluginId}:${panel.viewId}`} hidden={active?.pluginId !== panel.pluginId} inert={active?.pluginId !== panel.pluginId}><PluginSurface pluginId={panel.pluginId} viewId={panel.viewId} /></div>)}</div>
    </aside>
  </>;
}

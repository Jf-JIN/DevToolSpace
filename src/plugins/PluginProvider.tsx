import { t as tr, getLanguageSnapshot } from "../i18n";
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createInstance, ExtensionSlot, PiralContext } from 'piral-core';
import { useWorkspace } from '../stores/WorkspaceStore';
import { useFeedback } from '../components/Feedback';
import { PluginIcon } from './PluginIcon';
import { newStep } from '../api/mock/factories';
import { readPluginCatalog, writePluginCatalog } from './catalog';
import { PluginService } from './service';
import { createPluginWindowHost, type PluginWindowHost } from './window-bridge';
import type { PluginPermission } from './types';
import { errorText } from '../utils/format';
import { readPluginTheme } from './theme';
import { desktop } from '../api/desktop';
import { usePluginDevelopment } from './usePluginDevelopment';
type ActivePlugin = { pluginId: string; viewId: string };
type PluginStore = { service: PluginService; snapshot: ReturnType<PluginService['getSnapshot']>; active: ActivePlugin | null; panels: ActivePlugin[]; catalogError: string;
  development: ReturnType<typeof usePluginDevelopment>;
  settingsRequest: { pluginId: string; tab: string } | null; openSettings(pluginId: string): void; consumeSettingsRequest(): void;
  openPanel(pluginId: string, viewId: string): void; closePanel(): void; togglePanel(pluginId: string, viewId: string): void; openWindow(pluginId: string, viewId: string): Promise<void>; closeWindow(sessionId: string): void };
const Context = createContext<PluginStore | null>(null);
export function PluginProvider({ children }: { children: ReactNode }) {
  const store = useWorkspace(); const feedback = useFeedback(); const current = useRef({ store, feedback }); current.current = { store, feedback };
  const [active, setActive] = useState<ActivePlugin | null>(null); const bridge = useRef<PluginWindowHost | null>(null);
  const [panels, setPanels] = useState<ActivePlugin[]>([]);
  const [settingsRequest, setSettingsRequest] = useState<PluginStore['settingsRequest']>(null);
  const showSettings = (pluginId: string) => { setSettingsRequest({ pluginId, tab: 'permissions' }); current.current.store.setPage('plugins'); void desktop.showWindow(true).catch(error => current.current.feedback.toast(errorText(error), true)); };
  const showPanel = (pluginId: string, viewId: string) => {
    setPanels(old => old.some(p => p.pluginId === pluginId && p.viewId === viewId) ? old : [...old.filter(p => p.pluginId !== pluginId), { pluginId, viewId }]);
    setActive({ pluginId, viewId });
  };
  const catalog = useMemo(readPluginCatalog, []);
  const service: PluginService = useMemo(() => new PluginService(catalog.plugins, {
    projects: () => current.current.store.workspace?.projects ?? [], selection: () => ({ projectId: current.current.store.projectId, flowId: current.current.store.flowId }), theme: readPluginTheme,locale:getLanguageSnapshot,
    notify: message => current.current.feedback.toast(message), persist: writePluginCatalog,
    pickPath: (kind,path) => desktop.pickPath(kind,path), readText: () => desktop.readText('commands'), saveText: (text, filename, signal) => desktop.saveText(text, filename, { signal }),
    copyText: text => desktop.copyPluginText(text),
    secrets: desktop.isNative() ? {
      get: (pluginId, key) => desktop.pluginSecret(pluginId, key, 'get'),
      set: async (pluginId, key, value) => { await desktop.pluginSecret(pluginId, key, 'set', value); },
      remove: async (pluginId, key) => { await desktop.pluginSecret(pluginId, key, 'remove'); },
    } : undefined,
    appendCommand: input => {
      const step = newStep(input.name); if (step.step_config.body.type === 'LocalCommand') { const config = step.step_config.body.config; config.command = input.command; if (input.kind) config.kind = input.kind; if (input.cwd !== undefined) config.cwd = input.cwd || null; }
      const project = current.current.store.workspace?.projects.find(p => p.project_id === input.projectId); const flow = project?.flows.find(f => f.flow_id === input.flowId);
      if (!flow) throw new Error(tr("The target flow no longer exists."));
      if (flow.steps.length && !flow.groups?.length) step.depends_on = [flow.steps[flow.steps.length - 1].step_id];
      current.current.store.updateProject(input.projectId, p => { p.flows.find(f => f.flow_id === input.flowId)!.steps.push(step); });
      current.current.feedback.toast(tr("Command step added")); return { stepId: step.step_id };
    },
    openPanel: showPanel,
    openSettings: showSettings,
    openWindow: async (pluginId, viewId) => {
      void desktop.tracePluginWindow('ui-open', `${pluginId}/${viewId}`);
      if (!bridge.current) throw new Error(tr("Window host is not ready. Try again."));
      const existing = service.getSnapshot().sessions.find(s => s.pluginId === pluginId && s.viewId === viewId);
      const session = existing ?? service.createSession(pluginId, viewId);
      const generation = service.generation(pluginId);
      session.windowLabel = `plugin-${session.id}`;
      const name = service.get(pluginId)!.pack.manifest.name;
      try { await bridge.current.open(session.id, name);
        if (!service.session(session.id) || !service.get(pluginId)?.enabled || service.generation(pluginId) !== generation) { bridge.current.close(session.id); service.endSession(session.id); throw new Error(tr("Plugin permissions or state changed; the window was closed.")); }
      } catch (reason) { service.endSession(session.id); throw reason; }
    },
    closeSession: session => bridge.current?.close(session.id),
  }), [catalog]);
  const snapshot = useSyncExternalStore(service.subscribe, service.getSnapshot, service.getSnapshot);
  const development = usePluginDevelopment(service);
  const piral = useMemo(() => createInstance({ id: 'devtoolspace.extensions', requestPilets: async () => [], loadPilet: async () => { throw new Error(tr("Only installed local plugins are allowed.")); } }), []);
  const epochKey = snapshot.plugins.map(p => `${p.pack.manifest.id}:${p.enabled}:${service.generation(p.pack.manifest.id)}`).join('|');
  useEffect(() => { const host = createPluginWindowHost(service,(id,view)=>{const current=development.controller.getSnapshot();return current.enabled?current.sources[id]?.debug[view]:undefined;}); bridge.current = host; return () => { host.dispose(); bridge.current = null; }; }, [service,development.controller]);
  useLayoutEffect(() => {
    const cleanup: (() => void)[] = [];
    for (const plugin of snapshot.plugins.filter(p => p.enabled)) {
      const manifest = plugin.pack.manifest; const api = piral.createApi({ name: manifest.id, version: manifest.version, spec: 'v0', basePath: '', link: '', config: {}, dependencies: {} });
      const links = (['navigation', 'project', 'toolbar', 'step'] as const).flatMap(area => {
        const permission = ({ navigation: 'ui.navigation', project: 'ui.project', toolbar: 'ui.toolbar', step: 'ui.step' } as const)[area] satisfies PluginPermission;
        return plugin.grants.permissions.includes(permission) ? manifest.contributes[area] : [];
      });
      // The tool rail lists every installed UI. Placement grants select a preferred
      // view; opening one's own panel never grants workspace or backend access.
      const defaultView = links[0]?.view ?? plugin.pack.views[0]?.id;
      if (defaultView) {
        const Component = () => {
          const { active: selected, togglePanel } = usePlugins(); const opened = selected?.pluginId === manifest.id;
          return <button className={`plugin-tool-button ${opened ? 'active' : ''}`} data-plugin-id={manifest.id} aria-label={tr("{0} plugin {1}",[opened ? '收起' : '打开',manifest.name])} aria-pressed={opened} title={manifest.name} onClick={() => togglePanel(manifest.id, defaultView)}><PluginIcon icon={manifest.icon} size={16} /></button>;
        };
        Component.displayName = `PluginTool_${manifest.id}`; cleanup.push(api.registerExtension('devtoolspace.tools', Component));
      }
      cleanup.push(() => { delete piral.context.apis[manifest.id]; });
    }
    return () => cleanup.reverse().forEach(fn => fn());
  }, [epochKey, piral, service]);
  useEffect(() => {
    if (active && !service.get(active.pluginId)?.enabled) setActive(null);
    setPanels(old => { const next = old.filter(panel => service.get(panel.pluginId)?.enabled); return next.length === old.length ? old : next; });
  }, [snapshot.plugins, active, service]);
  const value: PluginStore = { service, snapshot, active, panels, development, catalogError: catalog.error,
    settingsRequest, openSettings: showSettings, consumeSettingsRequest() { setSettingsRequest(null); },
    openPanel(pluginId, viewId) { service.validateView(pluginId, viewId); showPanel(pluginId, viewId); },
    closePanel() { setActive(null); },
    togglePanel(pluginId, viewId) { if (active?.pluginId === pluginId) { setActive(null); return; } const previous = panels.find(p => p.pluginId === pluginId); const selectedView = previous && service.get(pluginId)?.pack.views.some(v => v.id === previous.viewId) ? previous.viewId : viewId; service.validateView(pluginId, selectedView); showPanel(pluginId, selectedView); },
    async openWindow(pluginId, viewId) { try { await service.invoke(pluginId, 'ui.openWindow', { viewId }); } catch (reason) { const message = errorText(reason); void desktop.tracePluginWindow('ui-open-error', message); service.reportError(pluginId, message); current.current.feedback.toast(message, true); } },
    closeWindow(sessionId) { bridge.current?.close(sessionId); service.endSession(sessionId); },
  };
  return <Context.Provider value={value}><PiralContext instance={piral}>{children}</PiralContext></Context.Provider>;
}
export function usePlugins() { const value = useContext(Context); if (!value) throw new Error(tr("Plugin host has not loaded.")); return value; }
export function PluginToolButtons() {
  return <ExtensionSlot name="devtoolspace.tools" />;
}

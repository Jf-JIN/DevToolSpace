import { t as tr } from "../i18n";
import { Component, useMemo, type ReactNode } from 'react';
import { usePlugins } from './PluginProvider';
import { PluginFrame, type PluginCaller } from './PluginFrame';
import type { PluginPackage } from './types';
import { EmptyState } from '../components/Fields';
import type { DebugScript } from './development-maps';
import type {PluginLocale} from '../plugin-sdk/types';
class PluginBoundary extends Component<{ children: ReactNode; onError: (message: string) => void }, { error: string }> {
  state = { error: '' };
  static getDerivedStateFromError(error: Error) { return { error: error.message }; }
  componentDidCatch(error: Error) { this.props.onError(error.message); }
  render() { return this.state.error ? <div className="notice notice-error" role="alert">{this.state.error}</div> : this.props.children; }
}
export function PluginContent({ pack, viewId, call, onError, onReady, debug, permissions = [],locale }: { pack: PluginPackage; viewId: string; call: PluginCaller; onError: (message: string) => void; onReady?: () => void; debug?:DebugScript; permissions?: string[];locale?:PluginLocale }) {
  const view = pack.views.find(v => v.id === viewId); if (!view) return <EmptyState title={tr("Plugin view does not exist")} description="" />;
  return <PluginBoundary onError={onError}><PluginFrame locale={locale} allowCompute={permissions.includes('compute.local')} view={view} call={call} onError={onError} onReady={onReady} debug={debug} /></PluginBoundary>;
}
export function PluginSurface({ pluginId, viewId }: { pluginId: string; viewId: string }) {
  const { service, snapshot, development } = usePlugins(); const plugin = snapshot.plugins.find(p => p.pack.manifest.id === pluginId); const generation = service.generation(pluginId);
  const client = useMemo(() => service.createClient(pluginId), [service, pluginId, generation]);
  if (!plugin?.enabled) return <EmptyState icon="plugin" title={tr("Plugin disabled or removed")} description="" />;
  return <PluginContent key={`${pluginId}:${viewId}:${generation}`} permissions={plugin.grants.permissions} pack={plugin.pack} viewId={viewId} call={client.call} onError={message => service.reportError(pluginId, message)} onReady={() => service.clearError(pluginId)} debug={development.snapshot.enabled?development.snapshot.sources[pluginId]?.debug[viewId]:undefined} />;
}

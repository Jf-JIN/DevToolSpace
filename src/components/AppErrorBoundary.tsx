import { t as tr } from "../i18n";
import { Component, type ReactNode } from 'react';
import { desktop } from '../api/desktop';
import { afterWindowLayout } from '../utils/window-ready';
export class AppErrorBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(error: unknown) { return { error: error instanceof Error ? error.message : String(error) }; }
  private cancelReveal?: () => void;
  componentDidCatch() {
    this.cancelReveal?.();
    this.cancelReveal = afterWindowLayout(() => { void desktop.showWindow().catch(() => undefined); });
  }
  componentWillUnmount() { this.cancelReveal?.(); }
  render() { return this.state.error ? <div className="startup-screen"><h1>{tr("Interface failed to load")}</h1><pre data-selectable>{this.state.error}</pre><button className="button" onClick={() => location.reload()}>{tr("Reload")}</button></div> : this.props.children; }
}

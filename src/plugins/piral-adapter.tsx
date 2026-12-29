import { t as tr } from "../i18n";
import { Fragment } from 'react';
import type { GlobalState, NavigationApi } from 'piral-core';

// Piral normally generates this module through its CLI. This host uses its own
// navigation and layout, so only the extension registry needs to be connected.
export const publicPath = '/';
export function createDefaultState(): GlobalState {
  return {
    app: { loading: false, error: undefined, wrap: false },
    components: { Layout: Fragment, Router: Fragment, RouteSwitch: () => null,
      LoadingIndicator: () => null, ErrorInfo: () => <span role="alert">{tr("Extension failed to load")}</span> },
    errorComponents: {}, registry: { extensions: {}, pages: {}, wrappers: {} },
    routes: {}, data: {}, portals: {}, modules: [],
  };
}
export function createNavigation(): NavigationApi {
  const unavailable = () => { throw new Error(tr("Open this view through the DevToolSpace plugin SDK.")); };
  return { publicPath, path: '/', url: '/', router: null, push: unavailable, replace: unavailable, go: unavailable,
    block: () => () => {}, listen: () => () => {} };
}
export function createRedirect() { return () => null; }
export function fillDependencies() { /* Installed code never loads into the trusted module realm. */ }
export function applyStyle(element: HTMLElement) { element.style.display = 'contents'; }
export function useRouteFilter<T>(paths: T) { return paths; }
export function integrateDebugger() { /* No networked Piral emulator in the desktop app. */ }
export function integrateEmulator() { /* Offline, locally managed plugins only. */ }

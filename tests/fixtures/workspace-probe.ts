import { parsePluginPackage } from '../../src/plugin-sdk/package.ts';
import { CORE_PERMISSIONS } from '../../src/plugin-sdk/permissions.ts';

/** Minimal test data for permission/scope checks; no deployable example plugin or application dependency. */
export const workspaceProbe = parsePluginPackage({
  schemaVersion: 1,
  manifest: {
    id: 'test.workspace-probe', name: '权限范围测试', version: '1.0.0', apiVersion: 1, author: 'Tests', description: '',
    permissions: ['ui.navigation', 'ui.window', 'workspace.read'].map(name => ({ name, reason: 'Exercise host permission checks' })),
    contributes: { navigation: [{ id: 'probe', title: 'Probe', view: 'main' }] },
  },
  views: [{ id: 'main', title: 'Probe', html: '<div>Permission fixture</div>', css: '', js: '' }],
}, Object.keys(CORE_PERMISSIONS));

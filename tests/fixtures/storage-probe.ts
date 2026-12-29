import { parsePluginPackage } from '../../src/plugin-sdk/package.ts';
import { CORE_PERMISSIONS } from '../../src/plugin-sdk/permissions.ts';

/** Test-only executable UI for storage RPC/iframe checks, never built or distributed as a business plugin. */
export const storageProbe = parsePluginPackage({
  schemaVersion: 1,
  manifest: {
    id: 'test.storage-probe', name: '存储测试', version: '1.0.0', apiVersion: 1, author: 'Tests', description: '',
    permissions: ['ui.navigation', 'ui.project', 'ui.window', 'storage'].map(name => ({ name, reason: 'Exercise private storage RPC' })),
    contributes: { navigation: [{ id: 'storage', title: 'Storage', view: 'main' }], project: [{ id: 'storage', title: 'Storage', view: 'main' }] },
  },
  views: [{ id: 'main', title: 'Storage test', html: '<div class="panel"><textarea id="note"></textarea><button id="save">Save</button><span id="status"></span></div>', css: '',
    js: `const sdk=window.devtoolspace; const note=document.getElementById('note'); note.value=String(await sdk.storage.get('note')??''); document.getElementById('save').onclick=async()=>{try{await sdk.storage.set('note',note.value);document.getElementById('status').textContent='已保存';}catch(error){document.getElementById('status').textContent=String(error);}};`,
  }],
}, Object.keys(CORE_PERMISSIONS));

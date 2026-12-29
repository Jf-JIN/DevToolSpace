import { createRoot } from 'react-dom/client';
import App from '../../src/App';
import { mockApi } from '../../src/api/mock';
import { mockControl } from '../../src/api/mock/control';
import { newProject, newStep, newFlow, newBinding } from '../../src/api/mock/factories';
import {installLanguage,refreshLanguages} from '../../src/i18n';
import {desktop} from '../../src/api/desktop';
import kit from '../../src/plugins/devkit.generated.json';
import {parsePluginFolder} from '../../src/plugin-sdk/folder';
import {CORE_PERMISSIONS} from '../../src/plugin-sdk/permissions';
import {pluginRecord} from '../../src/plugins/catalog';
import {writeCacheLocal} from '../../src/utils/cache';
import {developmentHost} from '../../src/plugins/usePluginDevelopment';

const ready = (async () => {
  mockControl.configure({ mode: 'success', delay: 'instant' });
  if (!sessionStorage.getItem('ordering-seeded')) {
    const boot = await mockApi.restoreDemo();
    boot.workspace.settings.project_groups = ['组甲', '组乙', '组丙'];
    boot.workspace.projects = ['项目甲', '项目乙', '项目丙'].map(name => {
      const p = newProject('blank', name);
      p.flows = ['流程甲', '流程乙', '流程丙'].map(flowName => {
        const flow = newFlow(flowName);
        flow.steps = ['步骤甲', '步骤乙', '步骤丙', '步骤丁'].map(stepName => {
          const step = newStep(stepName); step.step_config.body.config.command = 'echo ' + stepName; return step;
        });
        flow.groups = [
          { id: flow.flow_id + '-a', name: '执行组甲', mode: 'sequence', step_ids: flow.steps.slice(0, 2).map(s => s.step_id) },
          { id: flow.flow_id + '-b', name: '执行组乙', mode: 'parallel-all', step_ids: flow.steps.slice(2).map(s => s.step_id) },
        ];
        return flow;
      });
      return p;
    });
    boot.workspace.servers = ['服务器甲', '服务器乙', '服务器丙'].map((name, i) => newBinding(name, '开发环境', '127.0.0.' + (i + 1)));
    await mockApi.saveWorkspace(boot.workspace);
    sessionStorage.setItem('ordering-seeded', 'true');
  }
  writeCacheLocal('devtoolspace.onboarding.v1',JSON.stringify({version:1,status:'completed'}));
  createRoot(document.getElementById('root')!).render(<App />);
})();
Object.assign(window, { orderingReady: ready, orderingSaved: () => mockApi.loadWorkspace(), orderingLanguages: {installLanguage,refreshLanguages}, orderingDesktop:desktop });
Object.assign(window, { orderingSeedDevkitPlugins: () => {
  const files=Object.fromEntries(kit.files.filter(f=>f.path.startsWith('examples/html-javascript/')).map(f=>[f.path.slice('examples/html-javascript/'.length),f.content]));
  const custom=parsePluginFolder(files,Object.keys(CORE_PERMISSIONS)),fallback=structuredClone(custom);
  fallback.manifest.id='example.default-icon';fallback.manifest.name='Default icon';delete fallback.manifest.icon;
  writeCacheLocal('devtoolspace.plugins.v1',JSON.stringify([custom,fallback].map(pack=>pluginRecord(pack,{permissions:pack.manifest.permissions.map(p=>p.name),projects:'*',readPaths:[]}))));
} });
Object.assign(window,{orderingMockDevelopment:()=>{
  const files=Object.fromEntries(kit.files.filter(f=>f.path.startsWith('examples/html-javascript/')).map(f=>[f.path.slice('examples/html-javascript/'.length),f.content]));
  const source={token:'browser-authorized-directory',path:'mock-selected-directory',revision:'1',files,maps:{}};
  let revision='1';
  Object.assign(window,{developmentSource:source,developerToolsRequests:[],forgottenDeveloperTokens:[]});
  developmentHost.available=()=>true;developmentHost.choose=async()=>structuredClone(source);
  developmentHost.refresh=async(_,force)=>{if(!force&&source.revision===revision)return null;revision=source.revision;return structuredClone(source);};
  developmentHost.forget=async token=>{(window as any).forgottenDeveloperTokens.push(token);};
  developmentHost.tools=async label=>{(window as any).developerToolsRequests.push(label??'main');};
}});

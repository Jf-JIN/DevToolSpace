import { Icon } from '../components/Icon';
import { useFeedback } from '../components/Feedback';
import { t } from '../i18n';
import { usePlugins } from './PluginProvider';
import { openDeveloperTools } from './usePluginDevelopment';
import type { PluginPackage } from './types';
export function PluginDevelopmentControls({pluginId,onReview}:{pluginId:string;onReview:(pack:PluginPackage)=>void}){
  const {development}=usePlugins(),{toast}=useFeedback(),source=development.snapshot.sources[pluginId];
  if(!development.snapshot.enabled||!source)return null;
  return <div className="plugin-development-controls"><div className="button-row"><span className="subtle-tag" title={source.directory.path}>{t('Development')}</span><label className="checkbox-row" title={t('Reload after file changes; unsaved UI input resets and separate windows close.')}><input type="checkbox" checked={source.watching} onChange={e=>development.controller.watch(pluginId,e.target.checked)}/>{t('Auto reload')}</label><span className="toolbar-spacer"/><button className="icon-button" title={t('Reload development files')} onClick={()=>void development.controller.refresh(pluginId,true)}><Icon name="refresh" size={14}/></button><button className="icon-button" title={t('Developer tools')} onClick={()=>void openDeveloperTools().catch(e=>toast(String(e),true))}><Icon name="code" size={14}/></button><button className="icon-button" title={t('Detach development directory; keep the installed snapshot')} onClick={()=>development.controller.detach(pluginId)}><Icon name="close" size={14}/></button></div>{source.error&&<div className="notice notice-error" role="alert">{t(source.error)}{source.pending&&<button className="button small" onClick={()=>onReview(source.pending!.pack)}>{t('Review permissions')}</button>}</div>}</div>;
}

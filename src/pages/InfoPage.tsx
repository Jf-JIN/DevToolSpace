import { BrandIcon } from '../components/BrandIcon';
import { t as tr } from "../i18n";
import { useMemo } from 'react';
import { Icon } from '../components/Icon';
import { useWorkspace } from '../stores/WorkspaceStore';
import information from '../content/information.json';
import { markdownContent, sanitizeInformation } from '../utils/information-content';
declare const __BUILD_METADATA__: {version:string;builtAt:string;platform:string};
export function InfoPage() {
  const {boot}=useWorkspace();const build=__BUILD_METADATA__;
  const platform=boot?.app_paths?.platform??build.platform;
  const sections=useMemo(()=>information.sections.map(section=>({...section,html:sanitizeInformation(section.format==='html'?section.content:markdownContent(section.content))})),[]);
  const facts=[[tr("Version"),boot?.app_paths?.version??build.version],[tr("Build time"),build.builtAt],[tr("Platform"),platform],[tr("Technology"),'Tauri · Rust · React · TypeScript'],[tr("Workspace format"),'v1'],...information.facts.map((fact:{label:string;value:string})=>[fact.label,fact.value])];
  return <div className="page-content info-page"><div className="software-identity"><span className="brand-mark"><BrandIcon/></span><div><h2>{information.name}</h2><p>{information.description}</p></div></div><dl className="software-details">{facts.map(([label,value])=><div key={label}><dt>{label}</dt><dd data-selectable>{value}</dd></div>)}</dl>{sections.map((section,index)=><section className="release-notes" key={index}><h3><Icon name={section.icon==='history'?'history':'info'} size={16}/>{section.title}</h3><div className="information-content" data-selectable dangerouslySetInnerHTML={{__html:section.html}}/></section>)}</div>;
}

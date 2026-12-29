import {StrictMode,useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import App from '../../src/App';
import {mockControl} from '../../src/api/mock/control';
import {mockApi} from '../../src/api/mock';
import {selectLanguage} from '../../src/i18n';
import {configureCachePersistence,writeCacheLocal} from '../../src/utils/cache';
import {guideState} from '../../src/features/onboarding/state';
import {builtinThemes} from '../../src/hooks/useTheme';
import {useOnboarding} from '../../src/features/onboarding/useOnboarding';

mockControl.configure({mode:'success',delay:'instant',next:null});
const root=createRoot(document.getElementById('root')!);
root.render(<StrictMode><App/></StrictMode>);
let probeMount=0;
function StartupProbe({ready:initialReady,active:initialActive}:{ready:boolean;active:boolean}){
  const [ready,setReady]=useState(initialReady),[active,setActive]=useState(initialActive);
  const guide=useOnboarding(ready,active);
  useEffect(()=>{Object.assign(window,{startupProbe:{setReady,setActive,start:guide.start,close:guide.close}});},[]);
  return <output id="startup-probe" data-open={guide.open} data-ready={ready} data-active={active}/>;
}
Object.assign(window,{guideTest:{
  language:selectLanguage,
  dark:()=>Object.entries(builtinThemes.find(theme=>theme.id==='night')!.colors).forEach(([name,value])=>document.documentElement.style.setProperty('--'+name,value)),
  state:guideState,
  workspace:async()=>JSON.stringify((await mockApi.loadWorkspace()).workspace),
  failSave:()=>configureCachePersistence(async()=>{throw Error('Test storage failure');}),
  probe:(ready:boolean,active:boolean)=>{
    writeCacheLocal('devtoolspace.onboarding.v1','null');
    root.render(<StrictMode><StartupProbe key={++probeMount} ready={ready} active={active}/></StrictMode>);
  },
}});

import {useEffect,useRef,useState} from 'react';
import {guideState} from './state';
/** Called only by the main workspace after authoritative storage bootstrap. */
export function useOnboarding(ready:boolean, runActive = false) {
  const checked=useRef(false),[open,setOpen]=useState(false);
  useEffect(()=>{
    if(!ready||checked.current)return;
    checked.current=true;
    // A recovered run takes priority for this launch; manual replay stays available.
    if(!runActive && !guideState())setOpen(true);
  },[ready,runActive]);
  return {open,start:()=>setOpen(true),close:()=>setOpen(false)};
}

import {readCache,writeCacheDurable} from '../../utils/cache.ts';
export const ONBOARDING_KEY='devtoolspace.onboarding.v1';
type GuideState={version:1;status:'dismissed'|'completed'};
export function guideState():GuideState|null {
  try {
    const value=JSON.parse(readCache(ONBOARDING_KEY)??'null');
    return value?.version===1&&(value.status==='dismissed'||value.status==='completed')?value:null;
  } catch { return null; }
}
export async function rememberGuide(status:GuideState['status']) {
  const next=guideState()?.status==='completed'?'completed':status;
  await writeCacheDurable(ONBOARDING_KEY,JSON.stringify({version:1,status:next}));
}

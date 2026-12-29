import { useSyncExternalStore } from 'react';
import type { InterpreterProbeTarget } from '../types';
import { interpreterSnapshot, refreshInterpreterCandidates, subscribeInterpreters } from '../stores/InterpreterStore';
export function useInterpreterCandidates(target: InterpreterProbeTarget | null, platform: string) {
  const snapshot = useSyncExternalStore(subscribeInterpreters, () => interpreterSnapshot(target, platform));
  return { ...snapshot, refresh: () => target ? refreshInterpreterCandidates(target, platform) : Promise.reject(new Error('请先选择目标服务器. ')) };
}

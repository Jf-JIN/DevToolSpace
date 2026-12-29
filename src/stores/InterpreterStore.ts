import { desktop } from '../api/desktop.ts';
import { api } from '../api/client.ts';
import { initialInterpreterProbe } from '../api/mock/interpreters.ts';
import type { InterpreterCandidate, InterpreterProbeTarget } from '../types/index';
import { interpreterTargetKey, parseInterpreterProbe } from '../utils/interpreters.ts';
import { errorText } from '../utils/format.ts';
export type InterpreterSnapshot = { candidates: InterpreterCandidate[]; status: 'idle' | 'loading' | 'ready' | 'error'; error: string; updatedAt?: number };
const snapshots = new Map<string, InterpreterSnapshot>();
const pending = new Map<string, Promise<InterpreterCandidate[]>>();
const listeners = new Set<() => void>();
function publish(key: string, value: InterpreterSnapshot) { snapshots.set(key, value); listeners.forEach(fn => fn()); }
export const subscribeInterpreters = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function interpreterSnapshot(target: InterpreterProbeTarget | null, platform: string): InterpreterSnapshot {
  const key = interpreterTargetKey(target, platform);
  if (!snapshots.has(key)) snapshots.set(key, { candidates: target && !desktop.isNative() ? parseInterpreterProbe(initialInterpreterProbe(target, platform)) : [], status: 'idle', error: '' });
  return snapshots.get(key)!;
}
export function refreshInterpreterCandidates(target: InterpreterProbeTarget, platform: string): Promise<InterpreterCandidate[]> {
  const key = interpreterTargetKey(target, platform); const running = pending.get(key); if (running) return running;
  const previous = interpreterSnapshot(target, platform); publish(key, { ...previous, status: 'loading', error: '' });
  const request = api.refreshInterpreters(target, platform).then(output => {
    const candidates = parseInterpreterProbe(output); publish(key, { candidates, status: 'ready', error: '', updatedAt: Date.now() }); return candidates;
  }).catch(error => { publish(key, { ...previous, status: 'error', error: errorText(error) }); throw error; }).finally(() => { pending.delete(key); });
  pending.set(key, request); return request;
}

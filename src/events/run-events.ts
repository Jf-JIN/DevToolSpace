import type { RunEvent } from '../types';
import type { RunEventChannel } from '../types/mock';
export function createRunChannel(onEvent: (event: RunEvent) => void): RunEventChannel { return { onmessage: onEvent }; }

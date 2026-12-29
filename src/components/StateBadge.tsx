import { t as tr } from "../i18n";
import type { TaskState } from '../types';
import { STATE_LABEL } from '../constants/ui';
export function StateBadge({ state }: { state: TaskState }) { return <span className={`state-badge state-${state.toLowerCase()}`}><i />{tr(STATE_LABEL[state])}</span>; }

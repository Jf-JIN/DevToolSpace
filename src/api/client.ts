import { desktop } from './desktop.ts';
import { mockApi } from './mock/index.ts';
import { nativeApi, nativeHasActiveWork } from './native.ts';

export const previewMode = !desktop.isNative();
export const api = previewMode ? mockApi : nativeApi;
export const hasActiveWork = () => previewMode ? Promise.resolve(false) : nativeHasActiveWork();

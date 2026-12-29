export function abortError() { return new DOMException('操作已取消', 'AbortError'); }
export function isAborted(error: unknown) { return error instanceof Error && error.name === 'AbortError'; }
/** Reject immediately, detach listeners, and consume any late completion. */
export function abortable<T>(operation: () => Promise<T>, signal?: AbortSignal, cancel?: () => void): Promise<T> {
  if (signal?.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (action: () => void) => { if (!settled) { settled = true; signal?.removeEventListener('abort', aborted); action(); } };
    const aborted = () => { finish(() => reject(abortError())); cancel?.(); };
    signal?.addEventListener('abort', aborted, { once: true });
    Promise.resolve().then(() => { if (signal?.aborted) throw abortError(); return operation(); }).then(value => finish(() => resolve(value)), error => finish(() => reject(error)));
  });
}

export type SaveStage = 'selecting' | 'writing';
export type SaveOptions = { signal?: AbortSignal; onStage?: (stage: SaveStage) => void };
export type SaveDestination = { ticket: string; path: string };
export type SaveTransport = { choose: (filename: string) => Promise<SaveDestination | null>; write: (ticket: string, contents: Uint8Array) => Promise<void>; discard: (ticket: string) => Promise<void> };
export function isSaveCancelled(error: unknown) { return error instanceof Error && error.name === 'AbortError'; }
function abortError() { const error = new Error('已取消导出'); error.name = 'AbortError'; return error; }
/** Abort only file selection. A late dialog response must never write a file. */
export async function saveNativeFile(transport: SaveTransport, filename: string, contents: Uint8Array, options: SaveOptions = {}): Promise<string | null> {
  const { signal, onStage } = options;
  if (signal?.aborted) throw abortError(); onStage?.('selecting');
  const selected = await new Promise<SaveDestination | null>((resolve, reject) => {
    let abandoned = false;
    const cancel = () => { abandoned = true; signal?.removeEventListener('abort', cancel); reject(abortError()); };
    signal?.addEventListener('abort', cancel, { once: true });
    Promise.resolve().then(() => signal?.aborted ? Promise.reject(abortError()) : transport.choose(filename)).then(destination => {
      signal?.removeEventListener('abort', cancel);
      if (abandoned || signal?.aborted) { if (destination) void transport.discard(destination.ticket).catch(() => undefined); if (!abandoned) reject(abortError()); return; }
      resolve(destination);
    }, error => { signal?.removeEventListener('abort', cancel); if (!abandoned) reject(error); });
  });
  if (!selected) return null;
  if (signal?.aborted) { await transport.discard(selected.ticket); throw abortError(); }
  onStage?.('writing');
  await transport.write(selected.ticket, contents); return selected.path;
}

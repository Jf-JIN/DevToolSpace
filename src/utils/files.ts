export type ChosenTextFile = { path: string; contents: string };
function browserInput(directory = false): Promise<File[] | null> {
  if (typeof document === 'undefined') return Promise.reject(new Error('文件选择需要桌面窗口或浏览器界面. '));
  return new Promise(resolve => {
    const input = document.createElement('input'); input.type = 'file'; input.hidden = true;
    if (directory) input.setAttribute('webkitdirectory', '');
    const finish = (files: File[] | null) => { input.remove(); resolve(files); };
    input.addEventListener('change', () => finish(input.files?.length ? Array.from(input.files) : null), { once: true });
    input.addEventListener('cancel', () => finish(null), { once: true }); document.body.append(input); input.click();
  });
}
export async function browserPickPath(kind: 'file' | 'directory'): Promise<string | null> {
  if (kind === 'directory' && typeof window !== 'undefined') {
    const picker = (window as unknown as { showDirectoryPicker?: () => Promise<{ name: string }> }).showDirectoryPicker;
    if (picker) { try { return (await picker.call(window)).name; } catch (error) { if ((error as Error).name === 'AbortError') return null; if ((error as Error).name !== 'SecurityError') throw error; } }
  }
  const files = await browserInput(kind === 'directory');
  return files ? kind === 'directory' ? files[0].webkitRelativePath.split('/')[0] : files[0].name : null;
}
export async function browserReadText(): Promise<ChosenTextFile | null> {
  const files = await browserInput(); if (!files) return null; const file = files[0];
  if (file.size > 16 * 1024 * 1024) throw new Error('导入文件超过 16 MiB. ');
  return { path: file.name, contents: await file.text() };
}
export function browserSaveText(contents: string, filename: string): string {
  return browserSaveFile(new TextEncoder().encode(contents), filename, 'text/plain;charset=utf-8');
}
export function browserSaveFile(contents: Uint8Array, filename: string, mime = 'application/octet-stream'): string {
  if (typeof document === 'undefined') throw new Error('文件导出需要桌面窗口或浏览器界面. ');
  const url = URL.createObjectURL(new Blob([new Uint8Array(contents)], { type: mime }));
  const link = document.createElement('a'); link.href = url; link.download = filename; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); return filename;
}

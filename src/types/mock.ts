import type { RunEvent } from './index';
export type RunEventChannel = { onmessage: (event: RunEvent) => void };
export type FileDialogRequest = {
  id: number;
  kind: 'file' | 'directory' | 'save';
  title: string;
  initialPath: string;
  filename?: string;
  contents?: string;
};

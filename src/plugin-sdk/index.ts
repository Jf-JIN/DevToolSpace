import type { AppendCommand, PluginContext, PluginProject } from './types.ts';
import type {PluginI18n} from './i18n.ts';
/** Public API. Host operations use RPC; i18n is a synchronous, local optional API. */
export interface DevToolSpacePluginSDK {
  context: { get(): Promise<PluginContext> };
  ui: { notify(message: string): Promise<void>; openPanel(viewId: string): Promise<void>; openWindow(viewId: string): Promise<void>; openSettings(): Promise<void>;
    pickPath(kind: 'file' | 'directory', initialPath?: string): Promise<string | null>; readText(): Promise<{ path: string; contents: string } | null>; saveText(text: string, filename: string): Promise<string | null>; copyText(text: string): Promise<void> };
  workspace: { listProjects(): Promise<PluginProject[]>; variables(projectId: string): Promise<{ project: Record<string, string>; environment: Record<string, string>; builtins: Record<string, string> }>; appendCommand(input: AppendCommand): Promise<{ stepId: string }> };
  storage: { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void>; remove(key: string): Promise<void> };
  /** Available in SDK 1.4+; requires storage.secrets and desktop support. */
  secrets?: { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void>; remove(key: string): Promise<void> };
  /** SDK 1.5+: current host locale, live notifications and optional local translator. */
  i18n?: PluginI18n;
}
declare global { interface Window { devtoolspace: DevToolSpacePluginSDK; } }
export type { AppendCommand, PluginContext, PluginProject, PluginLocale } from './types.ts';
export {createTranslator} from './i18n.ts';
export type {PluginI18n, PluginI18nOptions, PluginTranslator, PluginMessages, TranslationValues, PluginLocaleSource} from './i18n.ts';

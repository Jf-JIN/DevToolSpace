export type MockOutcome = 'random' | 'success' | 'failure' | 'timeout';
export type MockRunOutcome = MockOutcome | 'retry';
export type MockOperation = 'load' | 'save' | 'project' | 'flow' | 'step' | 'binding' | 'duplicate' | 'templates' | 'templateEdit' | 'plugins' | 'pluginEdit' | 'pluginUse' | 'pluginBackend' | 'preview' | 'start' | 'cancel' | 'input' | 'history' | 'import' | 'export' | 'path' | 'fingerprint' | 'connection' | 'close' | 'cleanup' | 'interpreters';
export const OPERATION_LABELS: Record<MockOperation, string> = {
  interpreters: '刷新解释器',
  cleanup: '清理运行记录',
  load: '加载工作区', save: '保存工作区', project: '创建项目', flow: '创建流程', step: '创建步骤', binding: '添加服务器',
  duplicate: '复制项目', templates: '加载模板', preview: '执行预检', start: '启动运行', cancel: '取消运行', input: '发送输入',
  history: '读取历史', import: '校验导入', export: '导出文件', path: '选择路径', fingerprint: '获取主机指纹', connection: '测试连接', close: '关闭窗口',
  templateEdit: '修改模板', plugins: '读取插件', pluginEdit: '修改插件', pluginUse: '使用插件生成命令', pluginBackend: '插件后端请求',
};
export type MockCall = { id: number; operation: MockOperation; label: string; outcome: 'pending' | 'success' | 'failure' | 'timeout' | 'cancelled'; startedAt: number; duration?: number; detail?: string };
export type MockSettings = { mode: MockOutcome; failureRate: number; delay: 'instant' | 'normal' | 'slow'; runOutcome: MockRunOutcome; runSpeed: 'normal' | 'fast'; next: { operation: MockOperation | 'any'; outcome: Exclude<MockOutcome, 'random'> } | null };
type Snapshot = { settings: MockSettings; calls: MockCall[] };
let snapshot: Snapshot = { settings: { mode: 'random', failureRate: 30, delay: 'normal', runOutcome: 'random', runSpeed: 'normal', next: null }, calls: [] };
const listeners = new Set<() => void>();
let sequence = 0;
function publish(next: Snapshot) { snapshot = next; listeners.forEach(listener => listener()); }
export const mockControl = {
  getSnapshot: () => snapshot,
  subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  configure: (patch: Partial<MockSettings>) => publish({ ...snapshot, settings: { ...snapshot.settings, ...patch } }),
  clearCalls: () => publish({ ...snapshot, calls: [] }),
};
export function randomInt(min: number, max: number) { return min + Math.floor(Math.random() * (max - min + 1)); }
export function sleep(ms: number, signal?: AbortSignal): Promise<boolean> {
  return new Promise(resolve => {
    if (signal?.aborted) { resolve(false); return; }
    const finish = (completed: boolean) => { clearTimeout(timer); signal?.removeEventListener('abort', abort); resolve(completed); };
    const abort = () => finish(false);
    const timer = setTimeout(() => finish(true), ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}
const failureMessages: Partial<Record<MockOperation, string[]>> = {
  load: ['工作区暂时不可用, 请重试. ', '工作区配置读取失败, 请重试. '],
  save: ['保存失败: 磁盘空间不足. 你的编辑内容仍然保留. ', '保存失败: 文件写入权限不足. 请重试. '],
  connection: ['认证失败: 请检查用户名和认证方式. ', '连接被拒绝: 请检查服务器地址及 SSH 端口. ', '服务器主机密钥与已保存的指纹不一致, 请重新核实. '],
  fingerprint: ['服务器暂时不可达, 无法获取主机指纹. '],
  preview: ['预检失败: 目标服务器绑定失效, 请检查目标配置后重试. '],
  start: ['启动失败: 执行资源繁忙. 本次运行尚未创建, 可以重试. '],
  cancel: ['取消请求暂未送达, 任务仍在运行, 可以再次尝试. '],
  input: ['输入通道暂时不可用, 内容尚未发送. '],
  history: ['运行记录暂时无法读取, 请重试. '],
  import: ['导入预检失败: 配置包读取异常, 当前工作区未被修改. '],
  export: ['导出失败: 目标目录无法写入. '],
  path: ['路径读取失败: 目录访问权限不足. '],
};
export async function mockRequest<T>(operation: MockOperation, action: () => T | Promise<T>): Promise<T> {
  const settings = { ...snapshot.settings };
  let outcome = settings.mode;
  if (settings.next && (settings.next.operation === 'any' || settings.next.operation === operation)) {
    outcome = settings.next.outcome; mockControl.configure({ next: null });
  }
  if (outcome === 'random' && operation === 'load') outcome = 'success';
  if (outcome === 'random') {
    const roll = Math.random() * 100;
    outcome = roll < settings.failureRate * 0.18 ? 'timeout' : roll < settings.failureRate ? 'failure' : 'success';
  }
  const id = ++sequence; const startedAt = Date.now();
  const call: MockCall = { id, operation, label: OPERATION_LABELS[operation], outcome: 'pending', startedAt };
  publish({ ...snapshot, calls: [call, ...snapshot.calls].slice(0, 30) });
  function finish(state: MockCall['outcome'], detail?: string) {
    publish({ ...snapshot, calls: snapshot.calls.map(call => call.id === id ? { ...call, outcome: state, duration: Date.now() - startedAt, detail } : call) });
  }
  const latency = settings.delay === 'instant' ? 0 : settings.delay === 'slow' ? randomInt(1800, 3000) : randomInt(280, 850);
  await sleep(outcome === 'timeout' && settings.delay !== 'instant' ? Math.max(latency, 3200) : latency);
  try {
    if (outcome === 'timeout') throw new Error(`${OPERATION_LABELS[operation]}超时, 请稍后重试. `);
    if (outcome === 'failure') {
      const messages = failureMessages[operation] ?? [`${OPERATION_LABELS[operation]}失败, 请重试. `];
      throw new Error(messages[randomInt(0, messages.length - 1)]);
    }
    const result = await action(); finish(result === null ? 'cancelled' : 'success'); return result;
  } catch (error) {
    finish(outcome === 'timeout' ? 'timeout' : 'failure', error instanceof Error ? error.message : String(error)); throw error;
  }
}
export function runOutcome(): Exclude<MockRunOutcome, 'random'> {
  const outcome = snapshot.settings.runOutcome;
  if (outcome !== 'random') return outcome;
  const roll = Math.random(); return roll < .5 ? 'success' : roll < .72 ? 'failure' : roll < .86 ? 'retry' : 'timeout';
}

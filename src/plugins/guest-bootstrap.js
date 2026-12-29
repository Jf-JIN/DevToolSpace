/* This trusted loader has one build-time CSP hash. Plugin code stays in the opaque frame. */
(async function () {
  const frameId = document.currentScript.dataset.frameId;
  const send = (type, extra = {}) => parent.postMessage({ type, frameId, ...extra }, '*');
  const reportFailure = error => send('dts-plugin-bootstrap-error', { message: String(error?.message || error) });
  addEventListener('contextmenu', event => event.preventDefault(), { capture: true });
  const payload = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('插件通信连接超时')), 10000);
    function receive(event) {
      if (event.source !== parent || event.data?.type !== 'dts-plugin-connect' || event.data.frameId !== frameId || !event.ports[0]) return;
      clearTimeout(timer); removeEventListener('message', receive);
      if (typeof event.data.code !== 'string' || event.data.code.length > 800000) { reject(new Error('插件脚本内容无效')); return; }
      const debug = event.data.debug;
      resolve({ port: event.ports[0], code: event.data.code, debug: debug && typeof debug.name === 'string' && !/[\r\n]/.test(debug.name) && typeof debug.sourceMap === 'string' && debug.sourceMap.length <= 8 * 1024 * 1024 ? debug : undefined });
    }
    addEventListener('message', receive); send('dts-plugin-ready');
  }).catch(error => { reportFailure(error); throw error; });
  const applyTheme = theme => {
    Object.entries(theme).forEach(([key, value]) => { if (key.startsWith('--')) document.documentElement.style.setProperty(key, String(value)); });
    document.documentElement.style.colorScheme = theme['color-scheme'] || 'light';
  };
  let locale = Object.freeze({id:'en-US',name:'English',nativeName:'English',direction:'ltr'});
  const localeListeners = new Set();
  const applyLocale = next => {
    if(!next||typeof next.id!=='string'||next.id.length>64||!['ltr','rtl'].includes(next.direction))return;
    if((next.revision??0)<(locale.revision??0))return;
    if(JSON.stringify(next)===JSON.stringify(locale))return;
    locale=Object.freeze({...next});for(const listener of [...localeListeners]){try{listener({...locale});}catch(error){queueMicrotask(()=>{throw error;});}}
  };
  const connection = Penpal.connect({ messenger: new Penpal.PortMessenger({ port: payload.port }), timeout: 10000, methods: { updateTheme: applyTheme, updateLocale: applyLocale } });
  try {
    const host = await connection.promise; const call = (method, args) => host.call(method, args);
    const sdk = Object.freeze({
      context: Object.freeze({ get: () => call('context.get') }),
      ui: Object.freeze({ notify: message => call('ui.notify', { message }), openPanel: viewId => call('ui.openPanel', { viewId }), openWindow: viewId => call('ui.openWindow', { viewId }), openSettings: () => call('ui.openSettings'), pickPath: (kind, initialPath) => call('ui.pickPath', { kind, initialPath }), readText: () => call('ui.readText'), saveText: (text, filename) => call('ui.saveText', { text, filename }), copyText: text => call('ui.copyText', { text }) }),
      workspace: Object.freeze({ listProjects: () => call('workspace.listProjects'), variables: projectId => call('workspace.variables', { projectId }), appendCommand: args => call('workspace.appendCommand', args) }),
      storage: Object.freeze({ get: key => call('storage.get', { key }), set: (key, value) => call('storage.set', { key, value }), remove: key => call('storage.remove', { key }) }),
      secrets: Object.freeze({ get: key => call('secrets.get', { key }), set: (key, value) => call('secrets.set', { key, value }), remove: key => call('secrets.remove', { key }) }),
      i18n:Object.freeze({getLocale:()=>({...locale}),onLocaleChange:listener=>{localeListeners.add(listener);return()=>localeListeners.delete(listener);},createTranslator:options=>DTSPluginI18n.createTranslator(options,{getLocale:()=>locale,onLocaleChange:listener=>{localeListeners.add(listener);return()=>localeListeners.delete(listener);}})}),
    });
    Object.defineProperty(window, 'devtoolspace', { value: sdk, writable: false, configurable: false });
    const report = message => { void host.reportError(String(message)).catch(() => undefined); };
    addEventListener('error', event => report(event.message));
    addEventListener('unhandledrejection', event => report(event.reason?.message || event.reason));
    addEventListener('dts-plugin-complete', () => { void host.ready().catch(() => undefined); }, { once: true });
    addEventListener('dts-plugin-failed', event => report(event.detail));
    send('dts-plugin-phase', { phase: 'context' });
    const context = await sdk.context.get(); applyTheme(context.theme);if(context.locale)applyLocale(context.locale);
    // Blob URLs belong to their creator. Create this one inside this sandbox,
    // never in the parent window's different origin / storage partition.
    let code = `(async function() {\n${payload.code}\n})().then(() => dispatchEvent(new Event('dts-plugin-complete')), error => dispatchEvent(new CustomEvent('dts-plugin-failed', { detail: String(error?.stack || error?.message || error) })));`;
    if (payload.debug) {
      try {
        const map = { version: 3, sections: [{ offset: { line: 1, column: 0 }, map: JSON.parse(payload.debug.sourceMap) }] };
        const bytes = new TextEncoder().encode(JSON.stringify(map)); let binary = '';
        for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        code += '\n//# sourceURL=' + payload.debug.name + '\n//# sourceMappingURL=data:application/json;base64,' + btoa(binary);
      } catch { code += '\n//# sourceURL=' + payload.debug.name; }
    }
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const entry = document.createElement('script'); entry.src = url;
    entry.onload = () => URL.revokeObjectURL(url);
    entry.onerror = () => { URL.revokeObjectURL(url); report('无法加载插件脚本. '); };
    send('dts-plugin-phase', { phase: 'script' }); document.body.appendChild(entry);
    addEventListener('pagehide', () => { localeListeners.clear();connection.destroy(); URL.revokeObjectURL(url); }, { once: true });
  } catch (error) { reportFailure(error); connection.destroy(); }
})().catch(() => undefined);

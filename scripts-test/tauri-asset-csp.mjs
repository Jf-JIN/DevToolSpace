import { createHash, randomBytes } from 'node:crypto';
import { JSDOM } from 'jsdom';

/** Model Tauri's asset transforms for browser integration tests, not production.
 * tauri-codegen::context hashes inline scripts and injects nonce placeholders;
 * tauri::manager::set_csp resolves those placeholders into response sources.
 * Loading only the configured CSP misses this extra release-build policy.
 */
export function processTauriAsset(source, security) {
  const dom = new JSDOM(source), document = dom.window.document;
  const policy = new Map(security.csp.split(';').map(part => part.trim()).filter(Boolean).map(part => {
    const [key, ...values] = part.split(/\s+/); return [key, values];
  }));
  const disabled = security.dangerousDisableAssetCspModification;
  const canModify = directive => disabled !== true && !(Array.isArray(disabled) && disabled.includes(directive));
  const add = (directive, value) => {
    const values = policy.get(directive) ?? [];
    if (!values.includes("'self'")) values.push("'self'");
    if (!values.includes(value)) values.push(value);
    policy.set(directive, values);
  };
  if (canModify('script-src')) {
    for (const script of document.querySelectorAll('script:not([src])')) {
      if (script.textContent) add('script-src', "'sha256-" + createHash('sha256').update(script.textContent.replace(/\r\n?/g, '\n')).digest('base64') + "'");
    }
    const scripts = [...document.querySelectorAll('script[src^="http"]:not([nonce])')];
    if (scripts.length) {
      const nonce = randomBytes(16).toString('base64');
      for (const script of scripts) script.nonce = nonce;
      add('script-src', "'nonce-" + nonce + "'");
    }
  }
  if (canModify('style-src')) {
    const styles = [...document.querySelectorAll('style:not([nonce])')];
    if (styles.length) {
      const nonce = randomBytes(16).toString('base64');
      for (const style of styles) style.nonce = nonce;
      add('style-src', "'nonce-" + nonce + "'");
    }
  }
  const html = dom.serialize(); dom.window.close();
  return { html, csp: [...policy].map(([key, values]) => [key, ...values].join(' ')).join('; ') };
}

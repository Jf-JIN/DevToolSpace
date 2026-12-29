import path from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import ts from 'typescript';
const root = path.resolve(import.meta.dirname, '..');
const penpal = await readFile(path.join(root, 'node_modules/penpal/dist/penpal.min.js'), 'utf8');
const loader = await readFile(path.join(root, 'src/plugins/guest-bootstrap.js'), 'utf8');
const translation=ts.transpileModule(await readFile(path.join(root,'src/plugin-sdk/i18n.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
const library='const DTSPluginI18n = (() => { const exports = {};\n'+translation+'\nreturn exports; })();\n';
// Hash exactly the bytes embedded in srcdoc; no frame ID or plugin code enters this script.
const script = (penpal + '\n' + library + loader).replace(/\r\n/g, '\n').replace(/<\/script/gi, '<\\/script');
const cspHash = 'sha256-' + createHash('sha256').update(script, 'utf8').digest('base64');
async function writeChanged(file, contents) { if (await readFile(file, 'utf8').catch(() => '') !== contents) await writeFile(file, contents); }
await writeChanged(path.join(root, 'src/plugins/runtime.generated.json'), JSON.stringify({ script, cspHash }) + '\n');
const file = path.join(root, 'src-tauri/tauri.conf.json'), config = JSON.parse(await readFile(file, 'utf8'));
for (const key of ['csp', 'devCsp']) config.app.security[key] = config.app.security[key].replace(/script-src\s+([^;]+)/, (_, sources) => `script-src ${sources.replace(/\s*'sha256-[^']+'/g, '')} '${cspHash}'`);
await writeChanged(file, JSON.stringify(config, null, 2) + '\n');
console.log('Plugin runtime generated; trusted bootstrap CSP hash synchronized.');

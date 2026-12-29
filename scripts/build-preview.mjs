import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
let html = await readFile(path.join(dist, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script\b[^>]*src="([^"]+)"[^>]*><\/script>/g)];
if (scripts.length !== 1) throw new Error('Expected one bundled application entry. Run npm run build first.');
const entry = scripts[0];
const js = await readFile(path.join(dist, entry[1].replace(/^\//, '')), 'utf8');
html = html.replace(entry[0], () => '<script type="module">' + js.replace(/<\/script/gi, '<\\/script') + '</script>');
for (const stylesheet of [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g)]) {
  const css = await readFile(path.join(dist, stylesheet[1].replace(/^\//, '')), 'utf8');
  html = html.replace(stylesheet[0], () => '<style>' + css.replace(/<\/style/gi, '<\\/style') + '</style>');
}
const output = path.join(root, 'artifacts', 'DevToolSpace-UI.html');
await mkdir(path.dirname(output), { recursive: true }); await writeFile(output, html, 'utf8');
console.log('Standalone UI preview: ' + output);

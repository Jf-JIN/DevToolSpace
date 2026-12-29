import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { watchPlugin } from './watch.mjs';
import { readFile, writeFile, copyFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('./', import.meta.url));
const watchMode=process.argv.includes('--watch');
async function buildOnce(){
await build({ root, configFile: false, plugins: [react()], resolve: { dedupe: ['react', 'react-dom'] }, define: { 'process.env.NODE_ENV': JSON.stringify('production') }, build: {
  outDir: 'dist', emptyOutDir: true, sourcemap: watchMode, minify: true, target: 'es2020', cssCodeSplit: false,
  lib: { entry: path.join(root, 'src/main.tsx'), name: 'CommandNotes', formats: ['iife'], fileName: () => 'plugin.js' },
} });
const css = (await Promise.all((await readdir(path.join(root, 'dist'))).filter(name => name.endsWith('.css')).map(name => readFile(path.join(root, 'dist', name), 'utf8')))).join('\n');
await writeFile(path.join(root, 'dist/plugin.css'), css);
for (const name of ['manifest.json', 'permissions.json', 'index.html', 'icon.svg']) await copyFile(path.join(root, name), path.join(root, 'dist', name));
if(watchMode){const file=path.join(root,'dist/plugin.js.map'),map=JSON.parse(await readFile(file,'utf8'));map.sourcesContent=map.sourcesContent?.map((value,index)=>map.sources[index].includes('node_modules')?null:value);await writeFile(file,JSON.stringify(map));}
console.log('Install the dist folder in DevToolSpace, or select dist/plugin.js as a compiled plugin.');

}
if(watchMode)await watchPlugin(root,buildOnce);else await buildOnce();

import path from 'node:path';
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { watchPlugin } from './watch-plugin.mjs';
export async function buildReactPlugin(directory, rootId) {
  const folder = fileURLToPath(directory), out = path.join(folder, 'dist');
  const watchMode=process.argv.includes('--watch');
  async function buildOnce(){
  const permissions = JSON.parse(await readFile(new URL('permissions.json', directory), 'utf8'));
  const manifest = JSON.parse(await readFile(new URL('manifest.json', directory), 'utf8'));
  const icon = manifest.icon ? await readFile(new URL(manifest.icon, directory), 'utf8') : undefined;
  await build({ root: folder, configFile: false, plugins: [react()], logLevel: 'warn', define: { 'process.env.NODE_ENV': JSON.stringify('production') }, build: {
    outDir: out, emptyOutDir: true, sourcemap: watchMode, minify: true, target: 'es2020', cssCodeSplit: false,
    lib: { entry: path.join(folder, 'src/entry.tsx'), name: manifest.id.replace(/\W/g, '_'), formats: ['iife'], fileName: () => 'plugin.js' },
  } });
  const notices = await readFile(path.join(folder, 'THIRD_PARTY_NOTICES.txt'), 'utf8').catch(error => { if(error.code==='ENOENT') return ''; throw error; });
  const js = await readFile(path.join(out, 'plugin.js'), 'utf8') + (notices ? '\n/*!\n' + notices.replace(/\*\//g,'* /') + '\n*/\n' : '');
  if(notices) await writeFile(path.join(out,'plugin.js'),js);
  const css = (await Promise.all((await readdir(out)).filter(name => name.endsWith('.css')).map(name => readFile(path.join(out, name), 'utf8')))).join('\n');
  if(watchMode){const mapPath=path.join(out,'plugin.js.map');const map=JSON.parse(await readFile(mapPath,'utf8'));map.sourcesContent=map.sourcesContent?.map((content,index)=>map.sources[index].includes('node_modules')?null:content);await writeFile(mapPath,JSON.stringify(map));}
  const html=`<div id="${rootId}"></div>`;
  const runtimeManifest={...manifest,views:[{id:'main',title:manifest.name,html:'index.html',css:['plugin.css'],js:['plugin.js']}]};
  await writeFile(path.join(out,'manifest.json'),JSON.stringify(runtimeManifest,null,2));
  await writeFile(path.join(out,'permissions.json'),JSON.stringify(permissions,null,2));
  await writeFile(path.join(out,'index.html'),html);
  await writeFile(path.join(out,'plugin.css'),css);
  if(icon) {
    const iconPath=path.resolve(out,manifest.icon);
    if(!iconPath.startsWith(path.resolve(out)+path.sep))throw new Error('Icon must stay inside the plugin output directory');
    await mkdir(path.dirname(iconPath),{recursive:true});await writeFile(iconPath,icon);
  }
  const pack = { schemaVersion: 1, manifest:{...manifest,...(icon?{icon}:{}),permissions}, views: [{ id: 'main', title: manifest.name, html: `<div id="${rootId}"></div>`, css, js }] };
  const content = JSON.stringify(pack) + '\n';
  if (Buffer.byteLength(content) > 1024 * 1024) throw new Error(`${manifest.id} exceeds the 1 MiB package limit`);
  const file = new URL('plugin.generated.json', directory);
  if (await readFile(file, 'utf8').catch(() => '') !== content) await writeFile(file, content);
  console.log(`${manifest.name}: ${Buffer.byteLength(content)} bytes`);
  }
  if(watchMode)await watchPlugin(folder,buildOnce);else await buildOnce();
}

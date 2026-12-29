import path from 'node:path';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

export async function buildPluginDevkit(root) {
  const sdkDirectory = path.join(root, 'plugin-tools');
  const sdk = JSON.parse(await readFile(path.join(sdkDirectory, 'package.json'), 'utf8'));
  const app = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const { PLUGIN_API_VERSION } = await import(pathToFileURL(path.join(sdkDirectory, 'types.js')).href);
  const { CORE_PERMISSIONS } = await import(pathToFileURL(path.join(sdkDirectory, 'permissions.js')).href);
  const { parsePluginFolder } = await import(pathToFileURL(path.join(sdkDirectory, 'folder.js')).href);
  const files = [];
  async function collect(folder, prefix) {
    for (const entry of (await readdir(folder, { withFileTypes: true })).sort((a,b) => a.name.localeCompare(b.name))) {
      const file = path.join(folder, entry.name), relative = prefix + entry.name;
      if (entry.isDirectory()) await collect(file, relative + '/');
      else if (entry.isFile()) files.push({ path: relative, content: await readFile(file, 'utf8') });
      else throw new Error('SDK templates must contain only regular files: ' + file);
    }
  }
  await collect(sdkDirectory, 'sdk/');
  await collect(path.join(root, 'resources/plugin-devkit/examples'), 'examples/');
  files.push({path:'examples/react-typescript/watch.mjs',content:await readFile(path.join(root,'scripts/watch-plugin.mjs'),'utf8')});
  // Ship the same tested tool versions as the app, rather than resolving newer versions on first install.
  const require=createRequire(path.join(root,'package.json'));
  async function installedVersion(name) {
    let file;
    try { file=require.resolve(name+'/package.json'); }
    catch {
      let directory=path.dirname(require.resolve(name));
      while(true) {
        const candidate=path.join(directory,'package.json');
        try { const pkg=JSON.parse(await readFile(candidate,'utf8')); if(pkg.name===name) { file=candidate; break; } }
        catch(error) { if(error.code!=='ENOENT')throw error; }
        const parent=path.dirname(directory); if(parent===directory)throw new Error('Cannot locate installed dependency: '+name); directory=parent;
      }
    }
    const pkg=JSON.parse(await readFile(file,'utf8')); if(!pkg.version)throw new Error('Installed dependency has no version: '+name);return pkg.version;
  }
  const reactPackageFile=files.find(file=>file.path==='examples/react-typescript/package.json');
  const reactPackage=JSON.parse(reactPackageFile.content);
  for(const field of ['dependencies','devDependencies'])for(const name of Object.keys(reactPackage[field])) {
    if(name==='@devtoolspace/plugin-sdk')continue;
    reactPackage[field][name]=await installedVersion(name);
  }
  reactPackageFile.content=JSON.stringify(reactPackage,null,2)+'\n';
  for (const language of ['en', 'zh-CN']) files.push({ path: `docs/README.${language}.md`, content: await readFile(path.join(root, `resources/plugin-devkit/docs/README.${language}.md`), 'utf8') });
  const compatibility = { sdkVersion: sdk.version, pluginApiVersion: PLUGIN_API_VERSION, builtWithHostVersion: app.version, nodeForReactExample: '>=22.12.0', iconFormats: ['svg'] };
  files.push({ path: 'compatibility.json', content: JSON.stringify(compatibility, null, 2) + '\n' });
  const permissions = Object.entries(CORE_PERMISSIONS).map(([name,value]) => ({ name, labelZhCN: value.label, descriptionZhCN: value.description }));
  const purposes = {
    'ui.navigation': 'Register the plugin in the right tool rail.', 'ui.project': 'Provide a project-related tool view.',
    'ui.toolbar': 'Register a tool action in the plugin tool rail.', 'ui.step': 'Provide a step editing tool.',
    'ui.window': 'Open a separate plugin window.', 'ui.dialogs': 'Ask the user to choose files, import or export text.',
    'ui.clipboard': 'Copy generated text to the clipboard.', 'workspace.read': 'Read summaries of authorized projects.',
    'workspace.write': 'Append an unsaved command step to an authorized flow.', 'workspace.variables': 'Read authorized project and default local environment values.',
    storage: 'Read and write only this plugin’s private JSON settings.',
    'storage.secrets': 'Store this plugin’s secret values using the desktop host and operating-system credential store. No plaintext fallback.',
    'compute.local': 'Run local WebAssembly calculations in isolated blob workers. No network or backend command execution.',
  };
  for(const entry of permissions) { if(!purposes[entry.name])throw new Error('Missing English permission documentation: '+entry.name); entry.descriptionEn=purposes[entry.name]; }
  files.push({ path: 'permissions.json', content: JSON.stringify(permissions,null,2)+'\n' });
  files.push({ path: 'README.md', content: '# DevToolSpace Plugin Development Kit\n\nEnglish: [Development guide](docs/README.en.md)\n\n简体中文：[插件开发说明](docs/README.zh-CN.md)\n\nSDK '+sdk.version+' · Plugin API '+PLUGIN_API_VERSION+' · Host '+app.version+'\n\nStart with examples/html-javascript (no build needed), or build examples/react-typescript using the local sdk directory.\n\n请保持解压后的目录结构。HTML 示例可直接加载；React 示例使用包内 SDK，构建后加载 dist。\n' });
  const plain = Object.fromEntries(files.filter(f => f.path.startsWith('examples/html-javascript/')).map(f => [f.path.slice('examples/html-javascript/'.length), f.content]));
  parsePluginFolder(plain, Object.keys(CORE_PERMISSIONS));
  const kit = { ...compatibility, files };
  await writeFile(path.join(root, 'src/plugins/devkit.generated.json'), JSON.stringify(kit) + '\n');
  console.log(`Bundled plugin development kit: SDK ${sdk.version}, API ${PLUGIN_API_VERSION}, ${files.length} files.`);
}

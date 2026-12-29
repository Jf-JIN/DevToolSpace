import { mkdir, writeFile } from 'node:fs/promises';
import { readFile } from 'node:fs/promises';
import { CORE_PERMISSIONS } from '../src/plugin-sdk/permissions.ts';
import { parsePluginPackage } from '../src/plugin-sdk/package.ts';
await import('../plugins/pyinstaller/build.mjs');
await import('../plugins/nuitka/build.mjs');
await import('../plugins/crypto-tools/build.mjs');
const out = new URL('../artifacts/plugins/', import.meta.url);
await mkdir(out, { recursive: true });
for (const name of ['pyinstaller','nuitka','crypto-tools']) {
  const pack = parsePluginPackage(JSON.parse(await readFile(new URL(`../plugins/${name}/plugin.generated.json`, import.meta.url), 'utf8')), Object.keys(CORE_PERMISSIONS));
  await writeFile(new URL(`${pack.manifest.id}.plugin.json`, out), JSON.stringify(pack, null, 2));
}
console.log('Exported PyInstaller, Nuitka and Crypto Tools; plugins are not installed or bundled into the application.');

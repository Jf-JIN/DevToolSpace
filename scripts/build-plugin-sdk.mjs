import ts from 'typescript';
import path from 'node:path';
import { mkdir, readdir, copyFile, writeFile, readFile, rm } from 'node:fs/promises';
import { buildPluginDevkit } from './build-plugin-devkit.mjs';
const root = path.resolve(import.meta.dirname, '..'), source = path.join(root, 'src/plugin-sdk'), output = path.join(root, 'plugin-tools');
if (path.dirname(path.resolve(output)) !== root || path.basename(output) !== 'plugin-tools') throw new Error('SDK output must be project/plugin-tools');
await readdir(source);
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
const config = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
const files = [];
async function collect(folder) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) await collect(file);
    else if (/\.tsx?$/.test(file)) { files.push(file); if (file.endsWith('.d.ts')) await copyFile(file, path.join(output, path.relative(source, file))); }
    else if (entry.name.endsWith('.css')) { const target = path.join(output, path.relative(source, file)); await mkdir(path.dirname(target), { recursive: true }); await copyFile(file, target); }
  }
}
await collect(source);
const program = ts.createProgram(files, { ...parsed.options, noEmit: false, declaration: true, emitDeclarationOnly: false, rewriteRelativeImportExtensions: true, rootDir: source, outDir: output, incremental: false, composite: false });
const result = program.emit(), diagnostics = [...ts.getPreEmitDiagnostics(program), ...result.diagnostics];
if (diagnostics.length) { console.error(ts.formatDiagnosticsWithColorAndContext(diagnostics, { getCanonicalFileName: f => f, getCurrentDirectory: () => root, getNewLine: () => '\n' })); process.exitCode = 1; }
else {
  const declarations = path.join(output, 'index.d.ts');
  await writeFile(declarations, '/// <reference path="./assets.d.ts" />\n' + await readFile(declarations, 'utf8'));
  await writeFile(path.join(output, 'package.json'), JSON.stringify({ name: '@devtoolspace/plugin-sdk', version: '1.5.0', private: true, type: 'module', main: './index.js', types: './index.d.ts', sideEffects: ['**/*.css'], peerDependencies: { react: '^18.3.0 || ^19.0.0', 'react-dom': '^18.3.0 || ^19.0.0' }, peerDependenciesMeta: { react: {optional:true}, 'react-dom': {optional:true} } }, null, 2));
  console.log('Generated plugin-tools: JavaScript, CSS and TypeScript declarations. Source: src/plugin-sdk.');
  await buildPluginDevkit(root);
}

import { zipFiles } from '../utils/archive';

/** Generated during application builds and bundled as a local, lazy-loaded resource. */
export async function pluginDevkitArchive() {
  const { default: kit } = await import('./devkit.generated.json');
  return {
    contents: zipFiles(kit.files.map(file => ({ ...file, path: 'devtoolspace-plugin-devkit/' + file.path }))),
    filename: `DevToolSpace-plugin-devkit-${kit.sdkVersion}-api${kit.pluginApiVersion}.zip`,
    mime: 'application/zip',
  };
}

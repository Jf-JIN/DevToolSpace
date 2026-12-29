import { parsePluginPackage as parse } from '../plugin-sdk/package.ts';
import { PERMISSIONS } from './types.ts';
export { serializePluginPackage } from '../plugin-sdk/package.ts';
export function parsePluginPackage(input: string | unknown) { return parse(input, Object.keys(PERMISSIONS)); }

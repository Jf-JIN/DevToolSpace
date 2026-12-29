import './scripts/update-options.mjs';
import { buildReactPlugin } from '../../scripts/build-react-plugin.mjs';
await buildReactPlugin(new URL('./', import.meta.url), 'nuitka-root');

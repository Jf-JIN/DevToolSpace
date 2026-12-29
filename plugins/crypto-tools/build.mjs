import {buildReactPlugin} from '../../scripts/build-react-plugin.mjs';
await buildReactPlugin(new URL('./',import.meta.url),'crypto-tools-root');

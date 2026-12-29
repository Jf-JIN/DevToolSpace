import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import packageInfo from "./package.json" with { type: "json" };
// @ts-expect-error type error without @types/node package
import process from "node:process";
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(() => ({
  define: { __BUILD_METADATA__: JSON.stringify({version:packageInfo.version,builtAt:new Date().toISOString(),platform:process.env.TAURI_ENV_PLATFORM||process.platform}) },
  plugins: [{
    name: 'devtoolspace-piral-host',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source.endsWith('app.codegen') && importer?.replace(/\\/g, '/').includes('/piral-core/')) {
        return decodeURIComponent(new URL('./src/plugins/piral-adapter.tsx', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1');
      }
    },
  }, react()],
  // The host supplies app.codegen; Vite's dependency optimizer must not evaluate
  // Piral's CLI-only codegen entry as browser code.
  optimizeDeps: { exclude: ['piral-core'], include: ['piral-base', 'piral-debug-utils', 'zustand', 'tslib'] },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || "127.0.0.1",
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**", "**/target/**", "**/dist/**", "**/artifacts/**"],
    },
  },
}));

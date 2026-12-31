import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

const sveltePlugins = svelte().map((plugin) => {
  if (
    process.env.VITEST &&
    plugin.name === 'vite-plugin-svelte-module' &&
    typeof plugin.transform === 'function'
  ) {
    const origTransform = plugin.transform;
    return {
      ...plugin,
      transform(code: string, id: string, opts?: { ssr?: boolean }) {
        return origTransform.call(this, code, id, { ...opts, ssr: false });
      },
    };
  }
  return plugin;
});

export default defineConfig({
  plugins: sveltePlugins,
  resolve: process.env.VITEST ? { conditions: ['browser'] } : undefined,
  ssr: process.env.VITEST
    ? { resolve: { conditions: ['browser', 'svelte', 'module', 'import', 'default'] } }
    : undefined,
  // la build dell'app desktop (la CLI di Tauri imposta la variabile) esclude i dati simulati
  define: { __APP_BUILD__: JSON.stringify(Boolean(process.env.TAURI_ENV_PLATFORM)) },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    assetsInlineLimit: 0,
  },
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.mjs'],
    environment: 'node',
  },
});

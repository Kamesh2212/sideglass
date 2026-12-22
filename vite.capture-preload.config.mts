import { defineConfig } from 'vite';

// The capture window's sandboxed preload: one CommonJS file that imports only `electron`.
export default defineConfig({
  build: {
    rollupOptions: {
      output: { entryFileNames: 'capture-preload.js', format: 'cjs' },
    },
  },
});

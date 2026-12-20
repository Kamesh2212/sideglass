import { defineConfig } from 'vite';

// A sandboxed preload must be a single CommonJS file that imports only `electron`.
export default defineConfig({
  build: {
    rollupOptions: {
      output: { entryFileNames: 'preload.js', format: 'cjs' },
    },
  },
});

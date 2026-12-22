import { defineConfig } from 'vite';

// The parser process: one CommonJS file next to main.js, with its libraries bundled in.
export default defineConfig({
  build: {
    rollupOptions: {
      output: { entryFileNames: 'knowledge-worker.js' },
    },
  },
});

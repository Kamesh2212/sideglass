import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// The hidden capture window's page: plain TypeScript, no UI. Its own folder holds its index.html. The output folder
// is absolute because Forge's relative one would be resolved against `root`.
export default defineConfig({
  root: 'src/capture',
  build: {
    outDir: fileURLToPath(new URL('.vite/renderer/capture_window', import.meta.url)),
    emptyOutDir: true,
  },
});

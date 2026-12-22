import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const ban = (name, message) => ({ group: [name], message });
const toLayer = (layer) => ban(`**/${layer}/**`, `Import boundary: this layer must not import from ${layer}.`);
const typeOnly = { allowTypeImports: true };

/** Import boundaries from docs/ARCHITECTURE.md section 5. */
const boundary = (files, patterns, paths = []) => ({
  files,
  rules: { '@typescript-eslint/no-restricted-imports': ['error', { paths, patterns }] },
});

const electron = { name: 'electron', message: 'Import boundary: only main and preload may import electron.' };
const nodeBuiltin = ban('node:*', 'Import boundary: no Node built-ins in this layer.');

export default tseslint.config(
  { ignores: ['node_modules/**', 'out/**', '.vite/**', 'dist/**', 'coverage/**', 'test-results/**', '.claude/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { languageOptions: { globals: { ...globals.node, ...globals.browser } } },
  // renderer: only renderer and shared
  boundary(
    ['src/renderer/**/*.{ts,tsx}'],
    [toLayer('main'), toLayer('services'), toLayer('preload'), nodeBuiltin],
    [electron],
  ),
  // capture window page: like the renderer (no electron, no node), plus it cannot reach services
  boundary(
    ['src/capture/**/*.ts'],
    [toLayer('main'), toLayer('services'), toLayer('renderer'), toLayer('preload'), nodeBuiltin],
    [electron],
  ),
  // capture window preload: sandboxed, so only electron at runtime
  boundary(
    ['src/capture/preload.ts'],
    [
      toLayer('main'),
      toLayer('services'),
      toLayer('renderer'),
      { group: ['**/shared/**'], message: 'The preload may import shared as types only.', ...typeOnly },
      nodeBuiltin,
    ],
    [{ name: 'zod', message: 'No runtime zod in the sandboxed preload; import types only.', ...typeOnly }],
  ),
  // services: never electron or main
  boundary(['src/services/**/*.ts'], [toLayer('main'), toLayer('renderer'), toLayer('preload')], [electron]),
  // shared: imports nothing from the app
  boundary(
    ['src/shared/**/*.ts'],
    [toLayer('main'), toLayer('services'), toLayer('renderer'), toLayer('preload'), nodeBuiltin],
    [electron],
  ),
  // main: not the renderer or preload
  boundary(['src/main/**/*.ts'], [toLayer('renderer'), toLayer('preload')]),
  // preload: sandboxed, so only electron at runtime; shared may be imported as types only
  boundary(
    ['src/preload/**/*.ts'],
    [
      toLayer('main'),
      toLayer('services'),
      toLayer('renderer'),
      { group: ['**/shared/**'], message: 'The preload may import shared as types only.', ...typeOnly },
      nodeBuiltin,
    ],
    [{ name: 'zod', message: 'No runtime zod in the sandboxed preload; import types only.', ...typeOnly }],
  ),
);

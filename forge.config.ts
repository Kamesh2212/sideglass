import type { ForgeConfig } from '@electron-forge/shared-types';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { MakerSquirrel } from '@electron-forge/maker-squirrel';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { FuseV1Options, FuseVersion } from '@electron/fuses';

const config: ForgeConfig = {
  packagerConfig: {
    name: 'Sideglass',
    executableName: 'Sideglass',
    asar: true,
    icon: 'assets/icon',
    win32metadata: { CompanyName: 'Sideglass', FileDescription: 'Sideglass', ProductName: 'Sideglass' },
    extraResource: ['assets'],
  },
  makers: [
    // No code signing yet (none available): Windows SmartScreen shows an unknown-publisher warning.
    new MakerSquirrel({
      name: 'sideglass',
      authors: 'Sideglass',
      setupExe: 'SideglassSetup.exe',
      setupIcon: 'assets/icon.ico',
    }),
  ],
  plugins: [
    new VitePlugin({
      build: [
        { entry: 'src/main/index.ts', config: 'vite.main.config.mts', target: 'main' },
        { entry: 'src/preload/index.ts', config: 'vite.preload.config.mts', target: 'preload' },
        { entry: 'src/main/knowledge-worker.ts', config: 'vite.knowledge-worker.config.mts', target: 'main' },
        { entry: 'src/capture/preload.ts', config: 'vite.capture-preload.config.mts', target: 'preload' },
      ],
      renderer: [
        { name: 'main_window', config: 'vite.renderer.config.mts' },
        // The hidden audio capture window (no React, no Tailwind).
        { name: 'capture_window', config: 'vite.capture.config.mts' },
      ],
    }),
    // Keep in step with scripts/check-fuses.mjs, which fails the build if any of these is changed.
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;

// Fails unless the packaged exe has exactly the fuses the security design requires (ARCHITECTURE.md section 12).
import { getCurrentFuseWire, FuseV1Options, FuseState } from '@electron/fuses';
import { existsSync } from 'node:fs';
import path from 'node:path';

const exe = process.argv[2] ?? path.join('out', 'Sideglass-win32-x64', 'Sideglass.exe');
if (!existsSync(exe)) {
  console.error(`check-fuses: ${exe} not found. Run npm run package first.`);
  process.exit(1);
}

const expected = {
  RunAsNode: false,
  EnableNodeOptionsEnvironmentVariable: false,
  EnableNodeCliInspectArguments: false,
  EnableEmbeddedAsarIntegrityValidation: true,
  OnlyLoadAppFromAsar: true,
};

const wire = await getCurrentFuseWire(exe);
let failed = false;
for (const [name, want] of Object.entries(expected)) {
  const state = wire[FuseV1Options[name]];
  const got = state === FuseState.ENABLE;
  const ok = state !== FuseState.REMOVED && got === want;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} = ${got ? 'on' : 'off'} (want ${want ? 'on' : 'off'})`);
  if (!ok) failed = true;
}
process.exit(failed ? 1 : 0);

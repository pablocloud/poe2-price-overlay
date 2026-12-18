'use strict';
// npm run smoke: compila la app (debug) y la arranca en modo prueba. El informe
// lo imprime la propia app (src/renderer/smoke.js) y el código de salida dice si pasó.
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const tauriDir = path.join(__dirname, '..', 'src-tauri');
const build = spawnSync('cargo', ['build'], { cwd: tauriDir, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status || 1);

const exe = path.join(tauriDir, 'target', 'debug', `poe2-price-overlay${process.platform === 'win32' ? '.exe' : ''}`);
const run = spawnSync(exe, [], {
  stdio: 'inherit',
  env: { ...process.env, POE2_OVERLAY_SMOKE: '1' },
  timeout: Number(process.env.SMOKE_TIMEOUT || 180000),
});
if (run.error) console.error(run.error.message);
process.exit(run.status ?? 1);

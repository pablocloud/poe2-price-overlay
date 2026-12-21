'use strict';
// El actualizador, el enlace a Releases y el permiso de la ventana deben apuntar al mismo repositorio.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('el actualizador está configurado y todo apunta al mismo repositorio', () => {
  const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
  const updater = conf.plugins && conf.plugins.updater;
  assert.ok(updater, 'falta plugins.updater en tauri.conf.json');
  assert.match(Buffer.from(updater.pubkey, 'base64').toString(), /minisign public key/, 'pubkey no es una clave pública de Tauri');
  const [endpoint] = updater.endpoints;
  const m = endpoint.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/releases\/latest\/download\/latest\.json$/);
  assert.ok(m, `endpoint inesperado: ${endpoint}`);
  const repo = m[1];

  const backendRepo = (read('src/renderer/backend.js').match(/const REPO = '([^']*)';/) || [])[1];
  assert.strictEqual(backendRepo, repo, 'REPO de backend.js');
  const caps = read('src-tauri/capabilities/default.json');
  assert.ok(caps.includes(`https://github.com/${repo}/releases*`), 'enlace a Releases en capabilities');
  assert.ok(caps.includes('"updater:default"') && caps.includes('"process:allow-restart"'), 'permisos del actualizador');

  // Firmar exige la clave privada: solo en la compilación de GitHub, no en `npm run build`.
  assert.ok(!conf.bundle.createUpdaterArtifacts, 'createUpdaterArtifacts solo en tauri.release.conf.json');
  assert.strictEqual(JSON.parse(read('src-tauri/tauri.release.conf.json')).bundle.createUpdaterArtifacts, true);
});

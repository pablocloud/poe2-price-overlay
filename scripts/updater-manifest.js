#!/usr/bin/env node
'use strict';
// Escribe latest.json, el archivo que consulta el actualizador de la app (plugins.updater en tauri.conf.json).
// Uso: node scripts/updater-manifest.js <carpeta> <versión> <url base de las descargas> [archivo de notas]
// La carpeta tiene los instaladores con su nombre final y, al lado, sus firmas .sig (las crea
// `tauri build` con createUpdaterArtifacts y la clave TAURI_SIGNING_PRIVATE_KEY).
// Con PARTIAL=1 omite los sistemas que falten (solo para pruebas locales).

const fs = require('fs');
const path = require('path');

const [dir, version, baseUrl, notesFile] = process.argv.slice(2);
if (!dir || !version || !baseUrl) {
  console.error('uso: updater-manifest.js <carpeta> <versión> <url base> [notas]');
  process.exit(2);
}

// Archivo que instala cada plataforma. El plugin busca primero «sistema-arquitectura-instalador»
// (según cómo se instaló la app) y si no, «sistema-arquitectura».
const MAC = 'POE2-Price-Overlay-macOS.app.tar.gz'; // .dmg universal: el mismo .app para los dos
const FILES = {
  'darwin-aarch64': MAC,
  'darwin-x86_64': MAC,
  'windows-x86_64': 'POE2-Price-Overlay-Windows-Setup.exe',
  'windows-x86_64-nsis': 'POE2-Price-Overlay-Windows-Setup.exe',
  'windows-x86_64-msi': 'POE2-Price-Overlay-Windows.msi',
  'linux-x86_64': 'POE2-Price-Overlay-Linux.AppImage',
  'linux-x86_64-appimage': 'POE2-Price-Overlay-Linux.AppImage',
  'linux-x86_64-deb': 'POE2-Price-Overlay-Linux.deb',
  'linux-x86_64-rpm': 'POE2-Price-Overlay-Linux.rpm',
};

const platforms = {};
const missing = [];
for (const [platform, file] of Object.entries(FILES)) {
  const sig = path.join(dir, `${file}.sig`);
  if (!fs.existsSync(path.join(dir, file)) || !fs.existsSync(sig)) { missing.push(`${platform} (${file})`); continue; }
  platforms[platform] = { signature: fs.readFileSync(sig, 'utf8').trim(), url: `${baseUrl.replace(/\/$/, '')}/${file}` };
}
if (missing.length && process.env.PARTIAL !== '1') {
  console.error(`Faltan instaladores o firmas para: ${missing.join(', ')}`);
  process.exit(1);
}
if (!Object.keys(platforms).length) {
  console.error('No hay ningún instalador firmado');
  process.exit(1);
}

const manifest = {
  version,
  notes: notesFile ? fs.readFileSync(notesFile, 'utf8').trim() : '',
  pub_date: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  platforms,
};
fs.writeFileSync(path.join(dir, 'latest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`latest.json ${version}: ${Object.keys(platforms).join(', ')}`);

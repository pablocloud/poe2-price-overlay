#!/usr/bin/env node
'use strict';
// Apunta la app a tu repositorio de GitHub: de ahí salen las actualizaciones y el enlace de descarga.
// Uso: npm run set-repo -- dueño/repositorio   (o la URL https://github.com/dueño/repositorio)
// Cambia tauri.conf.json (actualizador), capabilities/default.json (enlace a Releases),
// src/renderer/backend.js y package.json. El workflow de Release falla si no coincide con el repositorio.

const fs = require('fs');
const path = require('path');

const input = (process.argv[2] || '').trim();
const m = input.match(/^(?:https?:\/\/github\.com\/|git@github\.com:)?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
if (!m) {
  console.error('uso: npm run set-repo -- dueño/repositorio');
  process.exit(2);
}
const repo = `${m[1]}/${m[2]}`;
const root = path.join(__dirname, '..');

function edit(rel, re, replacement) {
  const file = path.join(root, rel);
  const text = fs.readFileSync(file, 'utf8');
  if (!re.test(text)) {
    console.error(`No encuentro qué cambiar en ${rel}`);
    process.exit(1);
  }
  fs.writeFileSync(file, text.replace(re, replacement));
}

edit('src-tauri/tauri.conf.json', /https:\/\/github\.com\/[^/"]+\/[^/"]+\/releases\/latest\/download\/latest\.json/,
  `https://github.com/${repo}/releases/latest/download/latest.json`);
edit('src-tauri/capabilities/default.json', /https:\/\/github\.com\/[^/"]+\/[^/"]+\/releases\*/,
  `https://github.com/${repo}/releases*`);
edit('src/renderer/backend.js', /const REPO = '[^']*';/, `const REPO = '${repo}';`);

const pkgFile = path.join(root, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
const out = {};
for (const [k, v] of Object.entries(pkg)) {
  if (['repository', 'homepage', 'bugs'].includes(k)) continue;
  out[k] = v;
  if (k === 'license') {
    out.repository = { type: 'git', url: `git+https://github.com/${repo}.git` };
    out.homepage = `https://github.com/${repo}#readme`;
    out.bugs = { url: `https://github.com/${repo}/issues` };
  }
}
fs.writeFileSync(pkgFile, `${JSON.stringify(out, null, 2)}\n`);
console.log(`Repositorio: ${repo}`);

'use strict';
// La release de GitHub usa la versión de tauri.conf.json: todas deben coincidir.
// Si falla, sube la versión con `npm version patch` (o minor/major), que las sincroniza.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('la versión es la misma en package.json, tauri.conf.json, Cargo.toml y Cargo.lock', () => {
  const pkg = JSON.parse(read('package.json')).version;
  const lock = JSON.parse(read('package-lock.json'));
  const versions = {
    'package-lock.json': lock.version,
    'tauri.conf.json': JSON.parse(read('src-tauri/tauri.conf.json')).version,
    'Cargo.toml': (read('src-tauri/Cargo.toml').match(/\[package\][^[]*?\nversion\s*=\s*"([^"]+)"/) || [])[1],
    'Cargo.lock': (read('src-tauri/Cargo.lock').match(/\nname = "poe2-price-overlay"\nversion = "([^"]+)"/) || [])[1],
  };
  for (const [name, v] of Object.entries(versions)) assert.strictEqual(v, pkg, `${name} tiene ${v} y package.json ${pkg}`);
  assert.match(pkg, /^\d+\.\d+\.\d+$/, 'el .msi de Windows solo admite X.Y.Z');
});

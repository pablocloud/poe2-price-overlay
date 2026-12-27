'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('el enlace para donar es el mismo en la app, sus permisos y GitHub', () => {
  const [, url] = read('src/renderer/backend.js').match(/DONATE_URL = '([^']+)'/);
  const { permissions } = JSON.parse(read('src-tauri/capabilities/default.json'));
  const allowed = permissions.find((p) => p.identifier === 'opener:allow-open-url').allow.map((a) => a.url);
  assert.ok(allowed.includes(url), 'sin este permiso, el botón no abre nada');
  for (const file of ['README.md', 'README.es.md', '.github/FUNDING.yml']) assert.ok(read(file).includes(url), file);
});

test('el nombre de Discord es el mismo en la app y en GitHub', () => {
  const [, name] = read('src/renderer/app.js').match(/DISCORD = '([^']+)'/);
  const { t } = require('../src/i18n');
  for (const lang of ['en', 'es']) assert.ok(t(lang, 'support.discord').endsWith(name) && t(lang, 'support.bugTip').includes(name));
  for (const file of ['README.md', 'README.es.md']) assert.ok(read(file).includes(`**${name}**`), file);
});

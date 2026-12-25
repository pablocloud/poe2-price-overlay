'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { CHANGES, MAX_NEWS, compareVersions, newsFor, isPending } = require('../src/changelog');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('la versión de la app tiene sus novedades, en los dos idiomas y con un icono que existe', () => {
  const { version } = JSON.parse(read('package.json'));
  assert.ok(CHANGES.some((c) => c.version === version), `faltan las novedades de la ${version} en src/changelog.js`);
  const icons = read('src/renderer/icons.js');
  for (const c of CHANGES) {
    assert.match(c.version, /^\d+\.\d+\.\d+$/);
    assert.ok(c.news.length > 0 && c.news.length <= MAX_NEWS, `${c.version}: entre 1 y ${MAX_NEWS} novedades`);
    for (const n of c.news) {
      assert.match(icons, new RegExp(`^\\s+${n.icon}:`, 'm'), `icono ${n.icon}`);
      for (const lang of ['en', 'es']) assert.ok(n[lang].length === 2 && n[lang].every((s) => s.trim()), `${c.version} (${lang})`);
    }
  }
});

test('el resumen sale solo una vez, al estrenar versión', () => {
  const changes = [{ version: '1.5.0', news: ['b'] }, { version: '1.4.0', news: ['a'] }];
  assert.equal(isPending('1.4.0', null, changes), true); // viene de la 1.3.0 o anterior
  assert.equal(isPending('1.5.0', '1.4.0', changes), true);
  assert.equal(isPending('1.5.0', '1.5.0', changes), false); // ya leídas
  assert.equal(isPending('1.4.0', '1.5.0', changes), false); // se ha vuelto a una anterior
  assert.equal(isPending('1.5.1', '1.5.0', changes), false); // sin nada que contar
});

test('novedades según la versión de la que se viene', () => {
  const entry = (version, n = 1) => ({ version, news: Array.from({ length: n }, (_, i) => `${version}#${i}`) });
  const changes = [entry('1.10.0'), entry('1.9.0', 2), entry('1.4.0', 3)];
  assert.ok(compareVersions('1.10.0', '1.9.0') > 0);
  assert.deepEqual(newsFor('1.10.0', '1.9.0', changes), ['1.10.0#0']);
  assert.deepEqual(newsFor('1.10.0', '1.4.0', changes), ['1.10.0#0', '1.9.0#0', '1.9.0#1']); // se ha saltado una
  assert.deepEqual(newsFor('1.9.0', null, changes), ['1.9.0#0', '1.9.0#1']); // no se sabe de cuál viene
  assert.deepEqual(newsFor('1.10.0', '1.10.0', changes), ['1.10.0#0']); // se vuelven a leer desde Ajustes
  assert.deepEqual(newsFor('1.9.0', '1.10.0', changes), ['1.9.0#0', '1.9.0#1']); // versión anterior reinstalada
  assert.equal(newsFor('1.10.0', '1.0.0', [entry('1.10.0', 4), entry('1.9.0', 4)]).length, MAX_NEWS);
});

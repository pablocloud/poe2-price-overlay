'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { imageUrl, ImageBook, MAX_IMAGES } = require('../src/images');

const CDN = 'https://web.poecdn.com';
const RUBY = `${CDN}/gen/image/abc/RubyRing.png`;
const BOND = `${CDN}/gen/image/def/BlisteringBond.png`;

function memory(text = null) {
  const store = { text, writes: 0 };
  return { store, read: async () => store.text, write: async (t) => { store.text = t; store.writes++; } };
}

test('solo se aceptan imágenes de GGG', () => {
  assert.equal(imageUrl('/gen/image/abc/Alch.png'), `${CDN}/gen/image/abc/Alch.png`);
  assert.equal(imageUrl(RUBY), RUBY);
  for (const bad of [null, undefined, 3, '', 'https://example.com/a.png', `${CDN}.example.com/a.png`, '//example.com/a.png', 'javascript:alert(1)']) {
    assert.equal(imageUrl(bad), null, String(bad));
  }
});

test('un único no cambia la imagen de su base', async () => {
  const book = await new ImageBook(memory()).load();
  await book.learn('en', [
    { rarity: 'Unique', name: 'Blistering Bond', baseType: 'Ruby Ring', icon: BOND },
    { rarity: 'Unique', name: '', baseType: 'Ruby Ring', icon: BOND }, // sin identificar
  ]);
  const ring = { rarity: 'rare', name: 'Grim Loop', baseType: 'Ruby Ring' };
  assert.equal(book.get('en', ring), null);
  await book.learn('en', [{ rarity: 'Magic', name: '', baseType: 'Ruby Ring', icon: RUBY }]);
  assert.equal(book.get('en', ring), RUBY);
  assert.equal(book.get('en', { rarity: 'unique', name: 'Blistering Bond', baseType: 'Ruby Ring' }), BOND);
  assert.equal(book.get('es', ring), null); // los nombres dependen del idioma
  assert.equal(book.get('en', { rarity: 'rare', name: 'X', baseType: null }), null);
});

test('se guardan en disco solo cuando hay algo nuevo', async () => {
  const disk = memory();
  const book = await new ImageBook(disk).load();
  const listing = { rarity: 'Rare', name: 'Doom Loop', baseType: 'Ruby Ring', icon: RUBY };
  await book.learn('en', [listing]);
  await book.learn('en', [listing]);
  assert.equal(disk.store.writes, 1);
  assert.equal((await new ImageBook(disk).load()).get('en', listing), RUBY);
  const damaged = await new ImageBook(memory('{no es json')).load();
  assert.equal(damaged.images.size, 0);
  const foreign = await new ImageBook(memory('{"en|base|Ruby Ring":"https://example.com/a.png"}')).load();
  assert.equal(foreign.images.size, 0);
});

test('no crece sin límite', async () => {
  const book = await new ImageBook(memory()).load();
  await book.learn('en', Array.from({ length: MAX_IMAGES + 5 }, (_, i) => ({ rarity: 'Rare', baseType: `Base ${i}`, icon: RUBY })));
  assert.equal(book.images.size, MAX_IMAGES);
  assert.equal(book.get('en', { baseType: 'Base 0' }), null);
  assert.equal(book.get('en', { baseType: `Base ${MAX_IMAGES + 4}` }), RUBY);
});

test('la ventana y las páginas del servidor local permiten las imágenes de GGG, y nada más de fuera', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const csp = JSON.parse(read('src-tauri/tauri.conf.json')).app.security.csp;
  for (const text of [csp, read('src-tauri/src/remote.rs')]) {
    assert.ok(text.includes(`img-src 'self' data: ${CDN};`));
  }
});

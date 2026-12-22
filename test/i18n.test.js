'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { STRINGS, t, normalizeLang } = require('../src/i18n');
const { renderStat } = require('../src/stats');
const { parseItem } = require('../src/parser');
const { GROUP_TYPES } = require('../src/market');

test('inglés y español tienen las mismas claves', () => {
  assert.deepEqual(Object.keys(STRINGS.es).sort(), Object.keys(STRINGS.en).sort());
});

test('todas las claves usadas en la interfaz existen', () => {
  const dir = path.join(__dirname, '../src');
  const code = ['renderer/index.html', 'renderer/app.js', 'renderer/backend.js', 'renderer/phone.js', 'renderer/ui.js', 'market/index.html', 'market/app.js', 'market/link.js']
    .map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  const used = new Set([
    ...[...code.matchAll(/data-i18n(?:-title|-placeholder)?="([^"]+)"/g)].map((m) => m[1]),
    ...[...code.matchAll(/\btr?\((?:config\.lang|uiLang|lang)?,?\s*'([a-zA-Z.]+)'/g)].map((m) => m[1]),
  ]);
  for (const g of ['implicit', 'prefix', 'suffix', 'explicit', 'desecrated', 'fractured', 'crafted', 'enchant', 'rune', 'pseudo']) {
    used.add(`group.${g}`); used.add(`badge.${g}`);
  }
  // Claves que la web de mercado forma sobre la marcha.
  const market = fs.readFileSync(path.join(dir, 'market/app.js'), 'utf8');
  const list = (name) => market.match(new RegExp(`const ${name} = \\[([^\\]]+)\\]`))[1].match(/[\w:]+/g);
  for (const s of list('STATUSES')) used.add(`market.status.${s}`);
  for (const s of list('SORTS')) used.add(`market.sort.${s}`);
  for (const s of GROUP_TYPES) used.add(`market.type.${s}`);
  for (const s of ['mirrored', 'sanctified', 'fractured', 'desecrated']) used.add(`market.flag.${s}`);
  for (const s of ['online', 'afk', 'offlineSeller', 'want', 'have']) used.add(`market.${s}`);
  used.add('badge.sanctum').add('badge.skill');
  assert.ok(used.size > 40, `solo ${used.size} claves encontradas`);
  for (const key of used) assert.ok(key in STRINGS.en, `falta la clave ${key}`);
});

test('sustituye parámetros y cae en inglés', () => {
  assert.equal(t('es', 'time.h', { n: 3 }), 'hace 3 h');
  assert.equal(t('fr', 'time.h', { n: 3 }), '3 h ago');
  assert.equal(normalizeLang('es-ES'), 'es');
});

test('reescribe modificadores en otro idioma', () => {
  assert.equal(renderStat('# a la vida máxima', '+83 to maximum Life'), '+83 a la vida máxima');
  assert.equal(renderStat('#% a la resistencia al fuego', '+31% to Fire Resistance'), '+31% a la resistencia al fuego');
  assert.equal(renderStat('Velocidad de movimiento aumentada un #%', '25% increased Movement Speed'), 'Velocidad de movimiento aumentada un 25%');
  assert.equal(renderStat('Agrega de # a # de daño físico', 'Adds 5 to 10 Physical Damage'), 'Agrega de 5 a 10 de daño físico');
  assert.equal(renderStat('# a la armadura (Local)', '+40 to Armour'), '+40 a la armadura');
  assert.equal(renderStat('Velocidad de movimiento aumentada un #%', '10% reduced Movement Speed', true), 'Velocidad de movimiento aumentada un -10%');
  assert.equal(renderStat('+# to maximum Life', '+83 a la vida máxima'), '+83 to maximum Life');
  assert.equal(renderStat('Vida máxima total +#', '68'), 'Vida máxima total +68');
});

test('detecta el idioma del juego', () => {
  assert.equal(parseItem('Item Class: Rings\nRarity: Rare\nA\nRuby Ring\n').lang, 'en');
  assert.equal(parseItem('Clase de objeto: Anillos\nRareza: Raro\nA\nAnillo de rubí\n').lang, 'es');
});

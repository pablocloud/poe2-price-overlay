'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { assignTiers } = require('../src/tiers');
const { computePseudo } = require('../src/stats');

// Casos sacados de anuncios reales de la web de trade (que sí dice el tier de cada afijo).
const mod = (text, stat, extra = {}) => ({ text, type: 'explicit', stat: { id: `explicit.${stat}` }, negate: false, ...extra });
const LIFE = 'stat_3299347043';
const RARITY = 'stat_3917489142';
const EVASION = 'stat_53045048';      // local
const ENERGY_SHIELD = 'stat_4052037485'; // local

test('afijo de un solo stat: tier, prefijo, rango y suelo', () => {
  const [life] = assignTiers([mod('+63 to maximum Life', LIFE)], 'accessory.ring');
  assert.equal(life.tier, 4);
  assert.equal(life.affix, 'prefix');
  assert.equal(life.tierRange, '60–79');
  assert.equal(life.tierMin, 60);
  assert.equal(life.tierCalculated, true);
  assert.equal(life.tierAmbiguous, false);
  assert.ok(life.tierCount >= 8);
});

test('objetos de antes de un parche: también valen los rangos que tenían', () => {
  // 1.0.1 subió el daño de los anillos y el daño de hechizos de los amuletos.
  const FIRE = 'stat_3962278098';
  const SPELL = 'stat_2974417149';
  const ring = (n) => assignTiers([mod(`${n}% increased Fire Damage`, FIRE)], 'accessory.ring')[0];
  const amulet = (n) => assignTiers([mod(`${n}% increased Spell Damage`, SPELL)], 'accessory.amulet')[0];
  const options = (m) => m.tierOptions.map((o) => `T${o.tier} ${o.tierRange}${o.old ? ' antes' : ''}`);
  assert.deepEqual(options(ring(20)), ['T4 19–23']); // el mismo tier antes y ahora: sin dudas
  assert.equal(ring(20).tierAmbiguous, false);
  assert.deepEqual(options(ring(9)), ['T6 8–12 antes']); // ya no puede salir
  assert.deepEqual(options(amulet(27)), ['T4 24–28', 'T3 27–32 antes']);
  assert.equal(amulet(27).tierAmbiguous, true);
  assert.equal(amulet(27).affix, 'prefix');
  assert.deepEqual(options(amulet(47)), ['T1 42–48']);
});

test('mismo valor como prefijo o sufijo: se dan las dos lecturas y no se decide el tipo', () => {
  // Anillo real: "11% increased Rarity of Items found" era S2; también encaja en el P3.
  const [rarity] = assignTiers([mod('11% increased Rarity of Items found', RARITY)], 'accessory.ring');
  assert.equal(rarity.tierAmbiguous, true);
  assert.equal(rarity.affix, undefined);
  const labels = rarity.tierOptions.map((o) => `${o.affix[0].toUpperCase()}${o.tier}`);
  assert.ok(labels.includes('S2') && labels.includes('P3'), labels.join(','));
  assert.equal(rarity.tierMin, undefined);
});

test('híbrido evasión + escudo de energía: va primero la lectura de híbrido', () => {
  // Botas reales: "+73 to Evasion Rating" y "+25 to maximum Energy Shield" eran un único P1.
  const mods = assignTiers([
    mod('+73 to Evasion Rating', EVASION),
    mod('+25 to maximum Energy Shield', ENERGY_SHIELD),
    mod('+30 to maximum Life', LIFE),
  ], 'armour.boots');
  const [evasion, es, life] = mods;
  assert.equal(evasion.tier, 1);
  assert.equal(evasion.hybrid, true);
  assert.equal(evasion.tierAmbiguous, true); // también encaja como T4 de evasión suelta
  assert.ok(evasion.tierOptions.some((o) => !o.hybrid && o.tier === 4));
  assert.equal(es.tier, 1);
  assert.equal(es.hybrid, true);
  assert.equal(life.hybrid, false);
  // Con lecturas dudosas no se cuentan huecos libres.
  assert.equal(computePseudo(mods, 'rare').some((p) => /empty/.test(p.id)), false);
});

test('línea que suma parte de un híbrido y otro afijo', () => {
  const [es, evasion] = assignTiers([
    mod('+25 to maximum Energy Shield', ENERGY_SHIELD),
    mod('+180 to Evasion Rating', EVASION), // 65–78 del híbrido + una evasión suelta
  ], 'armour.boots');
  assert.equal(es.hybrid, true);
  assert.equal(evasion.tierMerged, true);
  assert.equal(evasion.tierAmbiguous, true);
  assert.equal(evasion.tierMin, undefined);
});

test('no toca los tiers que da el juego ni lo que no encaja', () => {
  const given = mod('+63 to maximum Life', LIFE, { tier: 5, affix: 'prefix', tierMin: 60 });
  const huge = mod('+999 to maximum Life', LIFE);
  assignTiers([given, huge], 'accessory.ring');
  assert.equal(given.tier, 5);
  assert.equal(given.tierCalculated, undefined);
  assert.equal(huge.tier, undefined);
  assert.equal(assignTiers([mod('+63 to maximum Life', LIFE)], 'categoria.inventada')[0].tier, undefined);
});

test('huecos libres con afijos calculados sin dudas', () => {
  const mods = assignTiers([
    mod('+63 to maximum Life', LIFE),
    mod('+32% to Fire Resistance', 'stat_3372524247'),
  ], 'accessory.ring');
  const pseudo = computePseudo(mods, 'rare');
  assert.deepEqual(pseudo.filter((p) => /empty/.test(p.id)).map((p) => [p.id, p.value]), [
    ['pseudo.pseudo_number_of_empty_prefix_mods', 2],
    ['pseudo.pseudo_number_of_empty_suffix_mods', 2],
  ]);
});

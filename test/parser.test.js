'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { parseItem, looksLikeItem } = require('../src/parser');
const { StatIndex, computePseudo } = require('../src/stats');
const { buildQuery, categoryFor, resolveBaseType, defaultMin } = require('../src/query');

const stats = new StatIndex(require(path.join(__dirname, 'fixtures/stats.json')).result);

const RARE_SIMPLE = `Item Class: Helmets
Rarity: Rare
Doom Visor
Hunter Hood
--------
Evasion Rating: 245 (augmented)
--------
Requires: Level 38, 30 Dex
--------
Item Level: 79
--------
+83 to maximum Life
7% increased Rarity of Items found
+20 to Intelligence
+32% to Fire Resistance
+18% to Cold Resistance
`;

const RARE_ADVANCED = `Item Class: Rings
Rarity: Rare
Grim Loop
Ruby Ring
--------
Requires: Level 40
--------
Item Level: 80
--------
{ Implicit Modifier — Elemental, Fire, Resistance }
+25(20-30)% to Fire Resistance (implicit)
--------
{ Prefix Modifier "Robust" (Tier: 5) — Life }
+83(80-99) to maximum Life
{ Suffix Modifier "of the Augur" (Tier: 6) — Attribute }
+20(17-20) to Intelligence
{ Suffix Modifier "of the Kiln" (Tier: 4) — Elemental, Fire, Resistance }
+31(26-30)% to Fire Resistance
{ Suffix Modifier "of Haast" (Tier: 6) — Elemental, Cold, Resistance }
+12(11-15)% to Cold Resistance
--------
Corrupted
`;

test('detecta texto de objeto', () => {
  assert.ok(looksLikeItem(RARE_SIMPLE));
  assert.ok(!looksLikeItem('hola mundo'));
});

test('parsea cabecera y modificadores (Ctrl+C)', () => {
  const item = parseItem(RARE_SIMPLE);
  assert.equal(item.rarity, 'rare');
  assert.equal(item.name, 'Doom Visor');
  assert.equal(item.baseType, 'Hunter Hood');
  assert.equal(item.itemLevel, 79);
  const mods = stats.matchItem(item, categoryFor(item.itemClass));
  assert.equal(mods.length, 5);
  assert.ok(mods.every((m) => m.stat), JSON.stringify(mods.filter((m) => !m.stat)));
  assert.equal(mods[0].stat.id, 'explicit.stat_3299347043');
  assert.equal(mods[0].value, 83);
  assert.equal(mods[3].value, 32);
});

test('Ctrl+Alt+C: prefijos, sufijos, rangos e implícitos', () => {
  const item = parseItem(RARE_ADVANCED);
  assert.ok(item.corrupted);
  const mods = stats.matchItem(item, categoryFor(item.itemClass));
  assert.deepEqual(mods.map((m) => [m.type, m.affix, m.value]), [
    ['implicit', null, 25], ['explicit', 'prefix', 83], ['explicit', 'suffix', 20],
    ['explicit', 'suffix', 31], ['explicit', 'suffix', 12],
  ]);
  assert.equal(mods[0].stat.id.split('.')[0], 'implicit');
  assert.equal(mods[1].tier, 5);
  assert.equal(mods[1].tierMin, 80);
  const pseudo = computePseudo(mods, item.rarity);
  assert.deepEqual(pseudo.map((p) => [p.id, p.value]), [
    ['pseudo.pseudo_total_elemental_resistance', 68],
    ['pseudo.pseudo_number_of_empty_prefix_mods', 2],
  ]);
});

test('elige stat local en armaduras y "reduced" se invierte', () => {
  const item = parseItem(`Item Class: Body Armours
Rarity: Magic
Hale Leather Vest of the Lynx
--------
Item Level: 20
--------
+40 to Armour
10% reduced Movement Speed
`);
  const mods = stats.matchItem(item, 'armour.chest');
  assert.match(mods[0].stat.text, /\(Local\)/);
  assert.equal(mods[1].value, -10);
  assert.equal(resolveBaseType(item, ['Vest', 'Leather Vest']), 'Leather Vest');
});

test('los afijos profanados y fabricados se buscan como normales; los fracturados, como tales', () => {
  const item = parseItem(`Item Class: Rings
Rarity: Rare
X
Ruby Ring
--------
Item Level: 80
--------
+100 to maximum Life (crafted)
16% increased Rarity of Items found (desecrated)
+40% to Fire Resistance (fractured)
+30% to Cold Resistance
`);
  const mods = stats.matchItem(item, 'accessory.ring');
  assert.deepEqual(mods.map((m) => [m.type, m.stat.id]), [
    ['crafted', 'explicit.stat_3299347043'], ['desecrated', 'explicit.stat_3917489142'],
    ['fractured', 'fractured.stat_3372524247'], ['explicit', 'explicit.stat_4220027924'],
  ]);
  // Si GGG añade alguno que solo exista como profanado, se busca así.
  const only = new StatIndex([{ entries: [{ id: 'desecrated.stat_1', type: 'desecrated', text: '#% to Abyss' }] }]);
  assert.equal(only.matchText('+5% to Abyss', 'desecrated').id, 'desecrated.stat_1');
});

test('construye la consulta de trade', () => {
  const body = buildQuery({
    item: { rarity: 'rare', baseType: 'Hunter Hood', category: 'armour.helmet' },
    useBase: false, ilvlMin: 75,
    stats: [{ id: 'explicit.stat_3299347043', min: '74', max: '' }],
  });
  assert.deepEqual(body.query.filters.type_filters.filters, {
    category: { option: 'armour.helmet' }, rarity: { option: 'nonunique' }, ilvl: { min: 75 },
  });
  assert.deepEqual(body.query.stats[0].filters, [{ id: 'explicit.stat_3299347043', disabled: false, value: { min: 74 } }]);
  assert.equal(body.query.type, undefined);
  const unique = buildQuery({ item: { rarity: 'unique', name: 'Goldrim', baseType: 'Felt Cap' }, stats: [] });
  assert.equal(unique.query.name, 'Goldrim');
  assert.equal(unique.query.type, 'Felt Cap');
});

test('totales de atributos y resistencia con caos', () => {
  const item = parseItem(`Item Class: Amulets
Rarity: Rare
X
Gold Amulet
--------
Item Level: 80
--------
+10 to Strength
+5 to all Attributes
+20% to Fire Resistance
+15% to Chaos Resistance
`);
  const pseudo = Object.fromEntries(computePseudo(stats.matchItem(item, 'accessory.amulet'), 'rare').map((p) => [p.id, p.value]));
  assert.equal(pseudo['pseudo.pseudo_total_strength'], 15);
  assert.equal(pseudo['pseudo.pseudo_total_resistance'], 35);
  assert.equal(pseudo['pseudo.pseudo_total_dexterity'], undefined);
});

test('lee calidad, engarces y tamaño de pila', () => {
  const item = parseItem('Item Class: Helmets\nRarity: Rare\nA\nB\n--------\nQuality: +12% (augmented)\n--------\nSockets: S S \n--------\nItem Level: 70\n');
  assert.equal(item.quality, 12);
  assert.equal(item.sockets, 2);
  const orb = parseItem('Item Class: Stackable Currency\nRarity: Currency\nExalted Orb\n--------\nStack Size: 1,234/5000\n');
  assert.equal(orb.typeLine, 'Exalted Orb');
  assert.equal(orb.stackSize, 1234);
});

test('filtros extra y modos de mínimo', () => {
  const body = buildQuery({
    item: { rarity: 'rare', category: 'armour.helmet' },
    qualityMin: 10, socketsMin: 2, corrupted: 'false', stats: [],
  });
  assert.deepEqual(body.query.filters.type_filters.filters.quality, { min: 10 });
  assert.deepEqual(body.query.filters.equipment_filters, { filters: { rune_sockets: { min: 2 } } });
  assert.deepEqual(body.query.filters.misc_filters, { filters: { corrupted: { option: 'false' } } });
  assert.equal(buildQuery({ item: { rarity: 'rare' }, corrupted: 'any', stats: [] }).query.filters.misc_filters, undefined);
  assert.equal(defaultMin(83), 74);
  assert.equal(defaultMin(83, 'tier', 80), 80);
  assert.equal(defaultMin(83, 'tier', null), 74);
  assert.equal(defaultMin(13, 'tier', 15), 13); // objeto de antes de un parche que subió el tier
  assert.equal(defaultMin(83, 'exact'), 83);
});

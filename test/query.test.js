'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildQuery, findSimilar, matchStats } = require('../src/query');
const { StatIndex, modValue } = require('../src/stats');

const item = { rarity: 'rare', name: 'X', baseType: 'Ruby Ring', category: 'accessory.ring' };
const stats = (n) => Array.from({ length: n }, (_, i) => ({ id: `explicit.stat_${i}`, min: 10 }));
const spec = (n) => ({ item, useBase: false, corrupted: 'false', stats: stats(n) });
const rateLimit = () => Object.assign(new Error('límite'), { code: 'error.rateLimit', params: { seconds: 30 } });

test('por defecto se exigen todos los afijos; con atLeast, solo N', () => {
  assert.equal(buildQuery(spec(3)).query.stats[0].type, 'and');
  const group = buildQuery({ ...spec(3), atLeast: 2 }).query.stats[0];
  assert.equal(group.type, 'count');
  assert.deepEqual(group.value, { min: 2 });
  assert.equal(group.filters.length, 3);
});

test('por defecto busca compra instantánea y trato en persona a la vez', () => {
  const status = (extra) => buildQuery({ ...spec(1), ...extra }).query.status.option;
  assert.equal(status(), 'available');
  assert.equal(status({ buyableOnly: true }), 'available');
  assert.equal(status({ buyableOnly: false }), 'any');
});

test('solo compra inmediata: sin trato en persona, tampoco al buscar parecidos', async () => {
  const option = (s) => buildQuery(s).query.status.option;
  assert.equal(option({ ...spec(1), tradeType: 'any', buyableOnly: true }), 'available');
  assert.equal(option({ ...spec(1), tradeType: 'instant', buyableOnly: true }), 'securable');
  assert.equal(option({ ...spec(1), tradeType: 'instant', buyableOnly: false }), 'securable');
  const asked = [];
  await findSimilar({ ...spec(4), tradeType: 'instant' }, async (s) => { asked.push(option(s)); return { total: 0 }; });
  assert.ok(asked.length > 1 && asked.every((o) => o === 'securable'), asked.join(' '));
});

test('encuentra el mayor número de afijos con anuncios en pocas peticiones', async () => {
  for (let n = 2; n <= 7; n++) {
    for (let max = 1; max < n; max++) {
      let calls = 0;
      const found = await findSimilar(spec(n), async (s) => { calls++; return { total: s.atLeast <= max ? 5 : 0 }; });
      assert.deepEqual([found.kind, found.need, found.of], ['partial', max, n]);
      assert.ok(calls <= 3, `${calls} peticiones con ${n} afijos`);
    }
  }
});

test('si no hay ninguno, quita mínimos y filtros', async () => {
  const found = await findSimilar({ ...spec(1), ilvlMin: 80 }, async (s) => ({ total: s.stats[0].min === undefined ? 3 : 0 }));
  assert.equal(found.kind, 'relaxed');
  assert.equal(await findSimilar(spec(4), async () => ({ total: 0 })), null);
});

test('no repite la misma búsqueda si no hay nada que quitar', async () => {
  let calls = 0;
  const found = await findSimilar({ item, corrupted: 'any', stats: [] }, async () => { calls++; return { total: 0 }; });
  assert.equal(found, null);
  assert.equal(calls, 0);
});

test('con el límite de GGG se queda con lo mejor encontrado, o avisa', async () => {
  let calls = 0;
  const found = await findSimilar(spec(6), async () => { if (calls++) throw rateLimit(); return { total: 9 }; });
  assert.equal(found.need, 3);
  await assert.rejects(findSimilar(spec(6), async () => { throw rateLimit(); }), { code: 'error.rateLimit' });
});

test('compara los afijos de un anuncio con los buscados', () => {
  const mods = [{ statId: 'explicit.a', value: 20 }, { statId: 'explicit.b', value: 5 }, { statId: 'explicit.c', value: 10 }];
  assert.deepEqual(matchStats(mods, [
    { id: 'explicit.a', min: 18, max: '' }, { id: 'explicit.b', min: 9 }, { id: 'explicit.d', min: 1 },
    { id: 'pseudo.x', min: 1 }, { id: 'explicit.c', min: -12 },
  ]), ['yes', 'low', 'no', null, 'yes']);
});

test('un afijo fracturado, profanado o fabricado cuenta como el normal que se busca', () => {
  const one = (statId, id) => matchStats([{ statId, value: 40 }], [{ id, min: 40 }])[0];
  for (const type of ['explicit', 'fractured', 'desecrated', 'crafted']) assert.equal(one(`${type}.a`, 'explicit.a'), 'yes', type);
  assert.equal(one('implicit.a', 'explicit.a'), 'no');
  assert.equal(one('rune.a', 'explicit.a'), 'no');
  assert.equal(one('explicit.a', 'fractured.a'), 'no'); // buscar fracturados solo encuentra fracturados
  assert.equal(one(null, 'explicit.a'), 'no');
});

test('anuncio real con dos líneas cruzadas por GGG: 5 de 6 afijos, cada uno con su tier', () => {
  const index = new StatIndex(require('./fixtures/stats.json').result);
  const line = (description, hash, tier) => ({ description, hash: `stat.${hash}`, mods: [{ tier }] });
  const raw = [
    line('+45% to [Resistances|Lightning Resistance]', 'fractured.stat_2039822488', 'P1'),
    line('+20% to Maximum [Quality]', 'fractured.stat_1671376347', 'S1'),
    line('+176 to maximum Life', 'explicit.stat_3299347043', 'P1'),
    line('+45% to [Resistances|Fire Resistance]', 'explicit.stat_3372524247', 'S1'),
    line('+40% to [Resistances|Cold Resistance]', 'explicit.stat_4220027924', 'S2'),
    line('16% increased [ItemRarity|Rarity of Items] found', 'desecrated.stat_3917489142', 'P1'),
  ];
  const fixed = index.uncross(raw);
  assert.deepEqual(fixed.slice(0, 2).map((m) => [m.description, m.hash, m.mods[0].tier]), [
    ['+45% to [Resistances|Lightning Resistance]', 'stat.fractured.stat_1671376347', 'S1'],
    ['+20% to Maximum [Quality]', 'stat.fractured.stat_2039822488', 'P1'],
  ]);
  assert.deepEqual(fixed.slice(2), raw.slice(2));
  const mods = fixed.map((m) => ({ statId: m.hash.replace(/^stat\./, ''), value: modValue(m.description) }));
  const wanted = [['3299347043', 107], ['3917489142', 16], ['3372524247', 40], ['4220027924', 40], ['1671376347', 40], ['3261801346', 29]]
    .map(([id, min]) => ({ id: `explicit.stat_${id}`, min }));
  assert.deepEqual(matchStats(mods, wanted), ['yes', 'yes', 'yes', 'yes', 'yes', 'no']);
});

test('si no se puede saber de quién es una línea, se deja como viene', () => {
  const index = new StatIndex(require('./fixtures/stats.json').result);
  const raw = [
    { description: 'Texto desconocido', hash: 'stat.explicit.stat_0', mods: [] }, 'línea sin datos',
    { description: '-10% to [Resistances|Fire Resistance]', hash: 'stat.explicit.stat_3372524247', mods: [] },
    { description: '10% reduced [ItemRarity|Rarity of Items] found', hash: 'stat.explicit.stat_3917489142', mods: [] },
  ];
  assert.deepEqual(index.uncross(raw), raw);
});

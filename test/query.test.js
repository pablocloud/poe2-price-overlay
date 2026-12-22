'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildQuery, findSimilar, matchStats } = require('../src/query');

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

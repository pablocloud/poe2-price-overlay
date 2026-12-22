'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/market');
const { buildQuery, findPartial } = require('../src/query');
const { answer, RemoteClient } = require('../src/remote');

const mod = (type, id, value, extra) => ({ key: id, type, statId: `${type}.${id}`, text: `+${value} ${id}`, value, mins: { pct: Math.floor(value * 0.9), tier: value - 5, exact: value }, ...extra });
const ring = (extra = {}) => ({
  id: 'x', lang: 'es', gameLang: 'en', minMode: 'pct',
  item: { rarity: 'rare', name: 'Grim Loop', baseType: 'Ruby Ring', category: 'accessory.ring', corrupted: false, ...extra },
  mods: [mod('implicit', 'fire', 25), mod('explicit', 'life', 112), mod('explicit', 'cold', 36), { key: 'z', type: 'explicit', statId: null, text: '?', mins: {} }],
  pseudo: [{ key: 'p', statId: 'pseudo.res', text: '+61% total', value: 61, mins: { pct: 54, tier: 54, exact: 61 } }],
});

test('un objeto copiado busca lo mismo que la ventana (y comparte caché)', () => {
  const data = ring();
  const overlay = buildQuery({
    item: data.item, useBase: false, corrupted: 'false', buyableOnly: true,
    stats: data.mods.filter((m) => m.type === 'explicit' && m.statId).map((m) => ({ id: m.statId, min: m.mins.pct, max: '' })),
  });
  assert.equal(M.canonical(M.toBody(M.fromItem(data))), M.canonical(overlay));
});

test('los únicos se buscan por nombre, sin afijos marcados', () => {
  const form = M.fromItem(ring({ rarity: 'unique', name: 'Umbilicus Immortalis', baseType: 'Linen Belt' }));
  const { query } = M.toBody(form);
  assert.equal(query.name, 'Umbilicus Immortalis');
  assert.equal(query.type, 'Linen Belt');
  assert.deepEqual(query.filters.type_filters.filters, { rarity: { option: 'unique' } });
  assert.deepEqual(query.stats, [{ type: 'and', filters: [] }]);
  // Con nombres hay que buscar en la web del idioma del juego, no en la del idioma de la app.
  assert.equal(M.siteLang(form, 'es'), 'en');
});

test('base exacta o cualquiera de su tipo', () => {
  const data = ring();
  const form = M.setExactBase(M.fromItem(data), data, true);
  assert.equal(M.toBody(form).query.type, 'Ruby Ring');
  assert.equal(M.toBody(form).query.filters.type_filters.filters.category, undefined);
  M.setExactBase(form, data, false);
  assert.equal(M.toBody(form).query.type, undefined);
  assert.equal(M.toBody(form).query.filters.type_filters.filters.category.option, 'accessory.ring');
});

test('formulario completo: grupos, filtros, orden y nombres de otra versión', () => {
  const form = M.emptyForm();
  form.status = 'securable';
  form.term = { type: 'Ruby Ring', disc: 'legacy', lang: 'en' };
  form.sort = 'stat.explicit.stat_1:desc';
  form.filters = { misc_filters: { corrupted: { option: '' }, gem_level: { min: '3', max: '' } }, trade_filters: { price: { option: 'divine', max: '5' }, account: { input: '  yo ' } }, req_filters: { lvl: { min: '', max: '' } } };
  const row = (id, extra) => ({ id, on: true, min: '', max: '', ...extra });
  form.groups = [
    { type: 'and', rows: [row('a', { min: '10' }), row('b', { on: false })] },
    { type: 'count', min: '1', max: '', rows: [row('c'), row('d', { min: '-5', max: '7.5' })] },
    { type: 'not', rows: [row('e')] },
    { type: 'and', rows: [] },
  ];
  const { query, sort } = M.toBody(form);
  assert.deepEqual(query.type, { option: 'Ruby Ring', discriminator: 'legacy' });
  assert.deepEqual(query.stats, [
    { type: 'and', filters: [{ id: 'a', disabled: false, value: { min: 10 } }] },
    { type: 'count', value: { min: 1 }, filters: [{ id: 'c', disabled: false }, { id: 'd', disabled: false, value: { min: -5, max: 7.5 } }] },
    { type: 'not', filters: [{ id: 'e', disabled: false }] },
  ]);
  assert.deepEqual(query.filters, {
    misc_filters: { filters: { gem_level: { min: 3 } } },
    trade_filters: { filters: { price: { option: 'divine', max: 5 }, account: { input: 'yo' } } },
  });
  assert.deepEqual(sort, { 'stat.explicit.stat_1': 'desc' });
  assert.equal(M.toBody({ ...form, term: { free: 'anillo', lang: 'es' } }).query.term, 'anillo');
});

test('un atributo con dos variantes (la del arma y la global) vale con cualquiera', () => {
  const [speed, life] = M.indexStats([{ id: 'explicit', label: 'E', entries: [['explicit.g', 'Velocidad de ataque aumentada un #%'], ['explicit.l', 'Velocidad de ataque aumentada un #% (Local)'], ['explicit.v', '# a la vida máxima']] }]);
  assert.deepEqual([speed.ids, speed.local, speed.text, life.ids.length], [['explicit.g', 'explicit.l'], 'explicit.l', 'Velocidad de ataque aumentada un #%', 1]);
  const form = M.emptyForm();
  form.groups[0].rows = [M.newRow(speed, 10), M.newRow(life, 50)];
  const filter = (id, min) => ({ id, disabled: false, value: { min } });
  assert.deepEqual(M.toBody(form).query.stats, [
    { type: 'and', filters: [filter('explicit.v', 50)] },
    { type: 'count', filters: [filter('explicit.g', 10), filter('explicit.l', 10)], value: { min: 1 } },
  ]);
  assert.equal(M.canRelax(form), false);
  form.groups[0].type = 'not';
  assert.deepEqual(M.toBody(form).query.stats, [{ type: 'not', filters: [filter('explicit.g', 10), filter('explicit.l', 10), filter('explicit.v', 50)] }]);
  form.groups[0].rows = [M.newRow(speed)];
  form.groups[0].type = 'and';
  assert.equal(M.toBody(form).query.stats.length, 1);
});

test('solo se buscan parecidos con un grupo «todos» de dos atributos o más', () => {
  const form = M.fromItem(ring());
  assert.equal(M.canRelax(form), true);
  form.groups.push({ type: 'not', rows: [{ id: 'z', on: true }] });
  assert.equal(M.canRelax(form), false);
  form.groups[1].rows[0].on = false;
  assert.equal(M.canRelax(form), true);
  form.groups[0].rows[1].on = false;
  assert.equal(M.canRelax(form), false);
});

test('findPartial encuentra el mayor número de atributos con anuncios', async () => {
  const asked = [];
  const found = await findPartial(6, async (need) => { asked.push(need); return { total: need <= 4 ? 7 : 0 }; });
  assert.deepEqual([found.need, found.of], [4, 6]);
  assert.ok(asked.length <= 3);
  assert.equal(await findPartial(3, async () => ({ total: 0 })), null);
});

test('los buscadores no miran tildes, mayúsculas ni el orden de las palabras', () => {
  const stats = M.indexStats([
    { id: 'pseudo', label: 'Pseudo', entries: [['pseudo.c', '+#% total a la Resistencia al Hielo']] },
    { id: 'explicit', label: 'Explícito', entries: [['explicit.a', '# a la vida máxima'], ['explicit.b', '#% a la resistencia al frío'], ['explicit.c', 'Vida máxima aumentada un #%']] },
  ]);
  const ids = (text, options) => M.find(stats, text, options).map((s) => s.id);
  assert.deepEqual(ids('FRIO resist'), ['explicit.b']);
  assert.deepEqual(ids('resistencia', { by: 'kind' }), ['pseudo.c', 'explicit.b']);
  assert.deepEqual(ids('vida maxima')[0], 'explicit.c');
  assert.deepEqual(ids('  '), []);
  const items = M.indexItems([{ id: 'armour', entries: [{ type: 'Torment Jacket' }, { type: 'Torment Jacket', name: 'Morior Invictus', text: 'Morior Invictus Torment Jacket' }] }]);
  assert.deepEqual(M.find(items, 'inv mor').map((i) => [i.name, i.unique]), [['Morior Invictus', true]]);
  assert.equal(M.find(items, 'torment jacket')[0].name, undefined);
});

test('la app rehace la consulta que llega de la web', () => {
  const clean = M.cleanBody({ query: { status: { option: 'any' }, stats: [], extra: 1 }, sort: { price: 'desc' }, other: 2 });
  assert.deepEqual(clean, { query: { status: { option: 'any' }, stats: [] }, sort: { price: 'desc' } });
  assert.deepEqual(M.cleanBody({ query: {}, sort: { 'a b/c': 'asc' } }).sort, { price: 'asc' });
  assert.deepEqual(M.cleanBody({ query: {}, sort: { price: 'raro' } }).sort, { price: 'asc' });
  for (const bad of [null, {}, { query: [] }, { query: { stats: {} } }, { query: { term: 'x'.repeat(40000) } }]) assert.throws(() => M.cleanBody(bad));
});

test('resumen: más barato y mediana de los 10 primeros', () => {
  const l = (amount, priceBase, currency = 'exalted') => ({ price: { amount, currency }, priceBase });
  assert.deepEqual(M.summarize([l(1, 1), { price: null }, l(1, 46, 'divine'), l(50, 50), ...Array(20).fill(l(99, 99))], 'exalted'),
    { cheapest: { value: 1, currency: 'exalted' }, median: { value: 99, currency: 'exalted' } });
  assert.deepEqual(M.summarize([l(3, null, 'mirror')], 'exalted').cheapest, { value: 3, currency: 'mirror' });
  assert.deepEqual(M.summarize([], 'exalted'), { cheapest: null, median: null });
});

test('la web pide sus datos por los mismos canales que el móvil', async () => {
  const pushed = [];
  const overlay = {
    marketData: async () => 'datos',
    marketSearch: async (request, onProgress) => { onProgress('similar'); return request; },
    marketListings: async (r) => r, marketExchange: async (r) => r,
  };
  const push = (kind, data) => pushed.push([kind, data]);
  assert.equal(await answer(overlay, 'marketData', [], push), 'datos');
  assert.deepEqual(await answer(overlay, 'marketSearch', [{ body: 1, call: 'abc' }], push), { body: 1 });
  assert.deepEqual(pushed, [['progress', { call: 'abc', phase: 'similar' }]]);
  const urls = [];
  const client = new RemoteClient({ base: 'http://x/', id: 'w', web: true, sleep: async () => {}, fetchImpl: async (url) => { urls.push(url); client.stop(); return { ok: true, status: 200, json: async () => ({ seq: 1, events: [] }) }; } });
  await client.start();
  assert.match(urls[0], /c=w&k=web$/);
});

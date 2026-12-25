'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { PriceBook, roundPrice, convertWith } = require('../src/prices');

const fake = (bodies) => async (url) => {
  const type = new URL(url).searchParams.get('type');
  const body = bodies[type];
  return { ok: Boolean(body), status: body ? 200 : 500, json: async () => body };
};

test('convierte entre divisas con los tipos de poe.ninja', async () => {
  const book = new PriceBook({
    userAgent: 'test',
    fetchImpl: fake({
      Currency: { core: { rates: { exalted: 200, chaos: 25 } }, lines: [{ id: 'alch', primaryValue: 0.005 }] },
      Runes: { lines: [{ id: 'lesser-desert-rune', primaryValue: 0.01 }] },
    }),
  });
  await book.ensure('L');
  assert.equal(book.convert('L', 1, 'divine', 'exalted'), 200);
  assert.equal(book.convert('L', 10, 'chaos', 'exalted'), 80);
  assert.equal(book.convert('L', 1, 'alch', 'exalted'), 1);
  assert.equal(book.convert('L', 1, 'raro', 'exalted'), null);
  assert.equal(book.divineValue('L', 'lesser-desert-rune'), null);
  await book.ensure('L', true); // las categorías que fallan no rompen nada
  assert.equal(book.divineValue('L', 'lesser-desert-rune'), 0.01);
});

test('una divisa a la que GGG cambió el ID se encuentra aunque poe.ninja use el de antes', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => ({ lines: [{ id: 'crimson-copper', primaryValue: 0.5 }, { id: 'crimson-silver', primaryValue: 0 }] }) });
  const book = new PriceBook({ userAgent: 'x', fetchImpl });
  await book.ensure('L');
  assert.equal(book.divineValue('L', 'sanguar-resin'), 0.5);
  assert.equal(book.divineValue('L', 'sanguar-oil'), null);
});

test('la interfaz convierte con los valores que acompañan a cada precio', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => ({ core: { rates: { exalted: 300, chaos: 25 } }, lines: [{ id: 'alch', primaryValue: 0.005 }] }) });
  const book = new PriceBook({ userAgent: 'x', fetchImpl });
  assert.deepEqual(book.rates('L', ['exalted', 'divine']), {}); // aún sin tipos de cambio
  await book.ensure('L');
  const rates = book.rates('L', ['exalted', 'divine', 'chaos', 'alch', 'raro']);
  assert.deepEqual(Object.keys(rates), ['exalted', 'divine', 'chaos', 'alch']);
  for (const [from, to] of [['exalted', 'divine'], ['chaos', 'exalted'], ['alch', 'chaos']]) {
    assert.ok(Math.abs(convertWith(rates, 7, from, to) - book.convert('L', 7, from, to)) < 1e-9);
  }
  // Un objeto a 1 exaltado con el divino de divisa principal: al volver, sigue siendo 1.
  assert.equal(roundPrice(convertWith(rates, convertWith(rates, 1, 'exalted', 'divine'), 'divine', 'exalted')), 1);
  assert.equal(convertWith(rates, 3, 'raro', 'exalted'), null);
  assert.equal(convertWith(rates, null, 'exalted', 'divine'), null);
  assert.equal(convertWith(undefined, 3, 'chaos', 'chaos'), 3);
  assert.equal(convertWith(undefined, 3, 'chaos', 'divine'), null);
});

test('redondeo legible', () => {
  assert.equal(roundPrice(1234.5), 1235);
  assert.equal(roundPrice(12.345), 12.3);
  assert.equal(roundPrice(1.2345), 1.23);
  assert.equal(roundPrice(0.012345), 0.012);
  assert.equal(roundPrice(null), null);
});

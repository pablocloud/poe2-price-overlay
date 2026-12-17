'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { PriceBook, roundPrice } = require('../src/prices');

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

test('redondeo legible', () => {
  assert.equal(roundPrice(1234.5), 1235);
  assert.equal(roundPrice(12.345), 12.3);
  assert.equal(roundPrice(1.2345), 1.23);
  assert.equal(roundPrice(0.012345), 0.012);
  assert.equal(roundPrice(null), null);
});

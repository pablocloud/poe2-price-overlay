'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { History, toCSV } = require('../src/history');

test('guarda, actualiza y recarga el historial', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hist-')), 'h.json');
  const h = new History(file);
  h.upsert('a', { name: 'Uno', median: 5 });
  h.upsert('b', { name: 'Dos' });
  h.upsert('a', { median: 7 });
  assert.deepEqual(h.list().map((e) => [e.id, e.name, e.median]), [['a', 'Uno', 7], ['b', 'Dos', undefined]]);
  assert.equal(new History(file).list().length, 2);
  h.clear();
  assert.equal(new History(file).list().length, 0);
});

test('CSV con comillas y BOM', () => {
  const csv = toCSV([{ name: 'Anillo, "raro"', n: 3 }], [{ key: 'name', label: 'Nombre' }, { key: 'n', label: 'N' }]);
  assert.equal(csv, '﻿Nombre,N\r\n"Anillo, ""raro""",3\r\n');
});

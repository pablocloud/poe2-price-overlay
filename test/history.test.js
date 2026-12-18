'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { History, toCSV } = require('../src/history');

function fileStorage(file) {
  return {
    read: async () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null),
    write: async (text) => fs.writeFileSync(file, text),
  };
}

test('guarda, actualiza y recarga el historial', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hist-')), 'h.json');
  const h = await new History(fileStorage(file)).load();
  await h.upsert('a', { name: 'Uno', median: 5 });
  await h.upsert('b', { name: 'Dos' });
  await h.upsert('a', { median: 7 });
  assert.deepEqual(h.list().map((e) => [e.id, e.name, e.median]), [['a', 'Uno', 7], ['b', 'Dos', undefined]]);
  assert.equal((await new History(fileStorage(file)).load()).list().length, 2);
  await h.clear();
  assert.equal((await new History(fileStorage(file)).load()).list().length, 0);
});

test('un historial dañado empieza vacío', async () => {
  const h = await new History({ read: async () => '{no es json', write: async () => {} }).load();
  assert.deepEqual(h.list(), []);
});

test('CSV con comillas y BOM', () => {
  const csv = toCSV([{ name: 'Anillo, "raro"', n: 3 }], [{ key: 'name', label: 'Nombre' }, { key: 'n', label: 'N' }]);
  assert.equal(csv, '﻿Nombre,N\r\n"Anillo, ""raro""",3\r\n');
});

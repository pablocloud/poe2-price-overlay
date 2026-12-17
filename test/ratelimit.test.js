'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { RateLimiter } = require('../src/trade');

test('espera cuando se acerca al límite anunciado', () => {
  const rl = new RateLimiter();
  rl.update('search', new Headers({ 'x-rate-limit-ip': '5:10:60', 'x-rate-limit-ip-state': '1:10:0' }), 0);
  for (let t = 0; t < 4; t++) rl.record('search', t * 100);
  assert.ok(rl.waitFor('search', 500) > 9000);
  assert.equal(rl.waitFor('search', 10_200), 0);
});

test('respeta la restricción que manda el servidor', () => {
  const rl = new RateLimiter();
  rl.update('fetch', new Headers({ 'x-rate-limit-ip-state': '13:4:30' }), 0);
  assert.equal(rl.waitFor('fetch', 0), 30_000);
});

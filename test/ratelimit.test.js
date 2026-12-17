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

test('se pone al día con el contador del servidor y calcula lo que queda', () => {
  const rl = new RateLimiter();
  rl.update('search', new Headers({ 'x-rate-limit-ip': '5:10:60,15:60:300', 'x-rate-limit-ip-state': '3:10:0,3:60:0' }), 1000);
  assert.equal(rl.budget('search', 1000), 1); // 4 permitidas (margen de 1) - 3 del servidor
  rl.record('search', 1100);
  assert.equal(rl.budget('search', 1200), 0);
  assert.ok(rl.waitFor('search', 1200) > 9000);
  assert.equal(new RateLimiter().budget('search'), null);
});

test('las peticiones antiguas del servidor no llenan las ventanas cortas', () => {
  const rl = new RateLimiter();
  const now = 1_000_000_000;
  rl.record('search', now);
  rl.update('search', new Headers({
    'x-rate-limit-ip': '5:10:60,15:60:300,30:300:1800,600:21600:3600',
    'x-rate-limit-ip-state': '1:10:0,2:60:0,2:300:0,14:21600:0',
  }), now);
  assert.equal(rl.budget('search', now), 3);
  assert.equal(rl.waitFor('search', now), 0);
});

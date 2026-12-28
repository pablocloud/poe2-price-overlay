'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { newCode, phoneUrl, publicConfig, answer, RemoteClient } = require('../src/remote');

test('el código es largo, distinto cada vez y vale para el servidor', () => {
  const codes = new Set(Array.from({ length: 200 }, () => newCode()));
  assert.equal(codes.size, 200);
  for (const c of codes) assert.match(c, /^[a-hjkmnp-z2-9]{16}$/); // remote.rs: valid_code
  assert.equal(phoneUrl('192.168.1.5', 41780, 'abc'), 'http://192.168.1.5:41780/abc/');
});

test('el móvil no recibe el contacto ni el código', () => {
  const cfg = publicConfig({ lang: 'es', league: 'L', baseCurrency: 'exalted', extraCurrencies: ['divine'], contact: 'yo@example.com', remoteCode: 'secreto', bounds: {} });
  assert.equal(cfg.lang, 'es');
  assert.deepEqual(cfg.extraCurrencies, ['divine']);
  assert.ok(!/example|secreto|bounds/.test(JSON.stringify(cfg)));
});

test('el móvil solo puede consultar', async () => {
  const done = [];
  const overlay = new Proxy({}, { get: (_, name) => async (arg) => { done.push([name, arg]); return { contact: 'yo' }; } });
  for (const method of ['quit', 'hide', 'clearHistory', 'exportHistory', 'installUpdate', 'newRemoteCode', 'remoteInfo', 'openUrl', '_handleItemText', 'constructor', '__proto__', undefined]) {
    await assert.rejects(answer(overlay, method, [{}], () => {}), /Unknown method/);
  }
  assert.deepEqual(done, []);

  assert.equal(await answer(overlay, 'setConfig', [{ minMode: 'tier', contact: 'otro', remote: false }], () => {}), null);
  assert.equal(await answer(overlay, 'setConfig', [{ league: 'Standard' }], () => {}), null);
  assert.equal(await answer(overlay, 'setConfig', null, () => {}), null);
  assert.equal(await answer(overlay, 'setConfig', [{ tradeType: 'instant', contact: 'otro' }], () => {}), null);
  await answer(overlay, 'setConfig', [{ tradeType: 'raro' }], () => {});
  assert.deepEqual(done, [['setConfig', { minMode: 'tier' }], ['setConfig', { tradeType: 'instant' }]]);
  assert.equal((await answer(overlay, 'getConfig', [], () => {})).contact, undefined);
});

// PC de mentira: contesta a cada `poll` con la siguiente respuesta de la lista y luego se queda callado.
function fakePc(polls, onCall) {
  const urls = [];
  const fetchImpl = async (url, options) => {
    if (url.endsWith('/api/call')) return onCall(JSON.parse(options.body));
    urls.push(url);
    const next = polls.shift();
    if (!next) return new Promise((_, reject) => { options.signal.addEventListener('abort', () => reject(new Error('aborted'))); });
    if (next instanceof Error) throw next;
    return typeof next === 'number' ? { ok: false, status: next } : { ok: true, status: 200, json: async () => next };
  };
  const client = new RemoteClient({ base: 'http://pc/codigo/', fetchImpl, sleep: async () => {}, id: 'm1' });
  const log = [];
  for (const kind of ['item', 'loading', 'error', 'state']) client.on(kind, (data) => log.push([kind, data]));
  return { client, log, urls };
}
const settle = () => new Promise((r) => { setTimeout(r, 20); });
const item = (id, extra = {}) => ({ kind: 'item', data: { id, lang: 'es', relocalize: false, ...extra } });

test('entrega los objetos en orden y pregunta por lo que falta', async () => {
  const { client, log, urls } = fakePc([
    { seq: 10, events: [] },
    { seq: 12, events: [{ kind: 'loading', data: { message: '…' } }, item('a')] },
  ]);
  client.start();
  await settle();
  client.stop();
  assert.deepEqual(log.map(([k]) => k), ['state', 'loading', 'item']);
  assert.deepEqual(urls, ['0', '10', '12'].map((n) => `http://pc/codigo/api/poll?since=${n}&c=m1`));
});

test('al reconectar no se repite el objeto que ya se ve', async () => {
  const { client, log } = fakePc([
    { seq: 1, events: [item('a')] },
    new TypeError('Load failed'),
    { seq: 2, events: [item('a')] },
    { seq: 3, events: [item('a', { lang: 'en' })] }, // cambio de idioma en el PC: mismo objeto
    { seq: 4, events: [item('b', { relocalize: true })] }, // el móvil se perdió «b» original
  ]);
  client.start();
  await settle();
  client.stop();
  assert.deepEqual(log.filter(([k]) => k === 'state').map(([, s]) => s), ['on', 'off', 'on']);
  assert.deepEqual(log.filter(([k]) => k === 'item').map(([, d]) => [d.id, d.lang, d.relocalize]), [
    ['a', 'es', false], ['a', 'en', true], ['b', 'es', false],
  ]);
});

test('si el código ha cambiado deja de preguntar', async () => {
  const { client, log, urls } = fakePc([404, { seq: 1, events: [item('a')] }]);
  await client.start();
  await client.start();
  assert.deepEqual(log, [['state', 'expired']]);
  assert.equal(urls.length, 1);
});

test('bloquear y desbloquear el móvil no deja dos bucles', async () => {
  const { client, urls } = fakePc([]);
  client.start();
  client.stop();
  client.start();
  client.start();
  await settle();
  client.stop();
  assert.equal(urls.length, 2);
});

test('la búsqueda va al PC, con su progreso y sus errores', async () => {
  const phases = [];
  const { client } = fakePc([], async ({ method, args }) => {
    assert.equal(method, 'search');
    client.deliver({ kind: 'progress', data: { call: 'otra', phase: 'exact' } });
    client.deliver({ kind: 'progress', data: { call: args[0].call, phase: 'similar' } });
    if (args[0].spec.falla) return { ok: true, status: 200, json: async () => ({ ok: false, data: 'Límite de peticiones' }) };
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { total: 3 } }) };
  });
  assert.deepEqual(await client.search({ stats: [] }, (p) => phases.push(p)), { total: 3 });
  assert.deepEqual(phases, ['similar']);
  await assert.rejects(client.search({ falla: 1 }), /Límite de peticiones/);
  assert.equal(client.calls.size, 0);
});

test('la página carga la lógica del PC y la del móvil, en ese orden', () => {
  const html = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
  const at = (file) => html.indexOf(`<script src="${file}"></script>`);
  assert.ok(at('../remote.js') > 0);
  assert.ok(at('../remote.js') < at('backend.js') && at('backend.js') < at('phone.js') && at('phone.js') < at('app.js'));
});

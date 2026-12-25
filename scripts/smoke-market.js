'use strict';
// npm run smoke:market: prueba de la web de mercado con la app real y la API real
// (gasta 3 o 4 búsquedas del límite de GGG). La app corre en modo prueba y este script hace de
// navegador, con la misma lógica que la página (src/market.js y src/remote.js).
//
// npm run smoke:market -- --manual: imprime la dirección y espera a que la abras en un navegador.
const { spawn, spawnSync } = require('node:child_process');
const path = require('node:path');
const { RemoteClient } = require('../src/remote');
const M = require('../src/market');

const manual = process.argv.includes('--manual');
const tauriDir = path.join(__dirname, '..', 'src-tauri');
const build = spawnSync('cargo', ['build'], { cwd: tauriDir, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status || 1);

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`[web] ${ok ? '✔' : '✖'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

const exe = path.join(tauriDir, 'target', 'debug', `poe2-price-overlay${process.platform === 'win32' ? '.exe' : ''}`);
const app = spawn(exe, [], { env: { ...process.env, POE2_OVERLAY_SMOKE: manual ? 'market-manual' : 'market' }, stdio: ['ignore', 'pipe', 'pipe'] });
const limit = manual ? null : setTimeout(() => { console.error('Tiempo agotado'); app.kill(); }, 150000);

let started = false;
const read = (stream) => {
  let rest = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    for (const line of lines) {
      console.log(line);
      const url = (line.match(/WEB (http:\/\/\S+)/) || [])[1];
      if (url && !started) {
        started = true;
        if (!manual) web(url).catch((err) => check('sin excepciones', false, err.stack));
      }
    }
  });
};
read(app.stdout);
read(app.stderr);
app.on('exit', (code) => {
  clearTimeout(limit);
  process.exit(code || failures ? 1 : 0);
});

async function web(address) {
  const page = await fetch(address);
  const html = await page.text();
  const files = [...html.matchAll(/<(?:script src|link rel="[^"]+" href|img src)="([^"]+)"/g)].map((m) => new URL(m[1], page.url).href);
  const bad = [];
  for (const f of files) { const r = await fetch(f); if (!r.ok) bad.push(`${r.status} ${f}`); await r.arrayBuffer(); }
  check(`la página y sus ${files.length} archivos se sirven`, page.ok && files.length > 8 && !bad.length, bad.join(', '));

  const client = new RemoteClient({ base: new URL('../', address).href, web: true });
  const items = [];
  const configs = [];
  client.on('item', (item) => items.push(item));
  client.on('config', (cfg) => configs.push(cfg));
  client.start();
  const until = async (fn, ms) => {
    const end = Date.now() + ms;
    while (Date.now() < end && !fn()) await new Promise((r) => { setTimeout(r, 50); });
    return Boolean(fn());
  };

  const data = await client.call('marketData');
  const [items_, stats] = [M.indexItems(data.items), M.indexStats(data.stats)];
  check('filtros, objetos, atributos y divisas de GGG', data.lang === 'es' && data.filters.length >= 6 && items_.length > 3000 && stats.length > 5000 && data.statics.length > 8,
    `${data.filters.length} grupos de filtros, ${items_.length} objetos, ${stats.length} atributos, ${JSON.stringify(data).length >> 10} KB`);

  check('llega el objeto copiado', await until(() => items.length === 1, 60000), items[0] && items[0].item.name);
  const form = M.fromItem(items[0]);
  const search = (f, extra = {}) => client.callWithProgress('marketSearch', { body: M.toBody(f), league: data.league, lang: M.siteLang(f, data.lang), ...extra });
  const [one, two] = await Promise.all([search(form, { similar: true, itemId: items[0].id }), search(form)]);
  const l = one.listings[0];
  check('valores para ver los precios en varias divisas', ['exalted', 'divine', 'chaos'].every((c) => one.rates[c] > 0), JSON.stringify(one.rates));
  check('busca el objeto copiado', one.total > 0 && one.listings.length > 0 && one.summary.median.value > 0,
    `${one.total} anuncios, desde ${one.summary.cheapest.value}, mediana ${one.summary.median.value} ${one.summary.median.currency}`);
  check('dos búsquedas iguales a la vez se envían una vez', one.queryId === two.queryId);
  check('cada anuncio trae objeto, precio y vendedor', Boolean(l && l.price && l.account && l.typeLine && l.mods.length && l.props && l.rarity),
    l && `${l.name} ${l.typeLine} · ${l.price.amount} ${l.price.currency} · ${l.instant ? `inmediata (${l.fee} de oro)` : `en persona (${l.online})`} · ${l.mods.map((m) => `${m.tier || ''} ${m.text}`.trim()).join(' / ')}`);
  const history = await client.call('getHistory');
  check('el precio queda en el historial', history[0] && history[0].median === one.summary.median.value, history[0] && String(history[0].median));

  // Una búsqueda a mano: lanzas raras con 300 de DPS o más y dos grupos de atributos, por DPS.
  const spear = M.emptyForm();
  spear.filters = { type_filters: { category: { option: 'weapon.spear' }, rarity: { option: 'rare' } }, equipment_filters: { dps: { min: '300' } } };
  const phys = M.find(stats, 'daño físico aumentado', { by: 'kind' }).find((s) => s.kind === 'explicit');
  const [speed, crit] = ['velocidad de ataque aumentada', 'probabilidad de impacto crítico'].map((t) => M.find(stats, t, { by: 'kind' }).find((s) => s.kind === 'explicit'));
  spear.groups = [{ type: 'and', rows: [M.newRow(phys, '50'), M.newRow(speed, '10')] }, { type: 'count', min: '1', max: '', rows: [M.newRow(crit), M.newRow(M.indexStats(data.stats).find((s) => s.ids.includes('explicit.stat_1940865751')))] }];
  spear.sort = 'dps:desc';
  const found = await search(spear);
  const dps = found.listings.map((x) => x.dps.total);
  check('búsqueda a mano por DPS', found.listings.length > 0 && dps.every((d, i) => d >= 300 && (!i || d <= dps[i - 1])), `${phys.text} + ${speed.text} · ${found.total} anuncios, DPS ${dps.join(', ')}`);
  check('sin ordenar por precio no se da una mediana', found.summary.median === null);
  const next = await client.call('marketListings', { queryId: found.queryId, hashes: found.hashes.slice(10, 20) });
  check('10 más', next.listings.length > 0 && next.listings[0].id === found.hashes[10], `${next.listings.length}`);

  // Un único por su nombre en español.
  const unique = M.emptyForm();
  const entry = items_.find((i) => i.name === 'Morior Invictus');
  unique.term = { name: entry.name, type: entry.type, lang: data.lang };
  const named = await search(unique);
  check('por nombre, en el idioma de la app', named.listings.length > 0 && named.listings.every((x) => x.name === 'Morior Invictus'), `${entry.name} ${entry.type}: ${named.total}`);

  const swap = await client.call('marketExchange', { want: ['divine'], have: ['exalted', 'no-existe'], minimum: 2, league: data.league });
  check('cambio de divisas', swap.offers.length > 0 && swap.offers.every((o) => o.get.id === 'divine' && o.pay.id === 'exalted' && o.stock >= 2) && swap.ninja[0].value > 0,
    swap.offers[0] && `${swap.offers[0].pay.amount} por ${swap.offers[0].get.amount}, en poe.ninja ${Math.round(swap.ninja[0].value)} · ${swap.offers[0].whisper}`);
  const refused = await client.call('marketExchange', { want: [], have: ['x'] }).then(() => false, (err) => err.message);
  check('un cambio vacío se explica', /^Elige lo que quieres/.test(refused), refused);

  // El idioma se cambia en la ventana (smoke.js) y la web se entera: traduce los filtros y el objeto.
  await client.call('setConfig', { minMode: 'exact' });
  check('se entera del cambio de idioma', await until(() => configs.length && items.some((i) => i.relocalize && i.lang === 'en'), 20000), configs.map((c) => c.lang).join(', '));
  const english = await client.call('marketData');
  check('los filtros llegan en el idioma nuevo', english.lang === 'en' && english.stats.some((g) => g.entries.some(([, text]) => text === '# to maximum Life')), english.filters.map((g) => g.title).join(', '));
  const translated = await client.call('marketListings', { queryId: one.queryId, hashes: one.hashes.slice(0, 3) });
  check('los anuncios también', translated.listings.length > 0 && translated.listings[0].mods.some((m) => /to maximum Life/.test(m.text)), translated.listings[0] && translated.listings[0].typeLine);

  client.stop();
  await fetch(`${new URL('../', address).href}api/bye?c=${client.id}`, { method: 'POST' });
}

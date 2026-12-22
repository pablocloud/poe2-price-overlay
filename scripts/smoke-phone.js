'use strict';
// npm run smoke:phone: prueba de la segunda pantalla con la app real y la API real
// (gasta 1 o 2 búsquedas del límite de GGG). La app corre en modo prueba con la ventana
// oculta y este script hace de móvil, con el mismo código que usa el navegador (src/remote.js).
//
// npm run smoke:phone -- --manual: imprime la dirección y espera a que la abras en un móvil.
const { spawn, spawnSync } = require('node:child_process');
const path = require('node:path');
const { RemoteClient } = require('../src/remote');

const manual = process.argv.includes('--manual');
const tauriDir = path.join(__dirname, '..', 'src-tauri');
const build = spawnSync('cargo', ['build'], { cwd: tauriDir, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status || 1);

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`[móvil] ${ok ? '✔' : '✖'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

const exe = path.join(tauriDir, 'target', 'debug', `poe2-price-overlay${process.platform === 'win32' ? '.exe' : ''}`);
const app = spawn(exe, [], { env: { ...process.env, POE2_OVERLAY_SMOKE: manual ? 'phone-manual' : 'phone' }, stdio: ['ignore', 'pipe', 'pipe'] });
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
      const url = (line.match(/MOVIL (http:\/\/\S+)/) || [])[1];
      if (url && !started) {
        started = true;
        if (!manual) phone(url).catch((err) => check('sin excepciones', false, err.stack));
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

async function phone(url) {
  const other = url.replace(/\/[a-z0-9]{16}\/$/, '/aaaaaaaaaaaaaaaa/');
  check('con otro código no se entra', (await fetch(other)).status === 404);
  const page = await fetch(url);
  const html = await page.text();
  check('la página se abre', page.ok && html.includes('phone.js') && page.url.endsWith('/renderer/index.html'));
  const files = [...html.matchAll(/<(?:script src|link rel="[^"]+" href|img src)="([^"]+)"/g)].map((m) => new URL(m[1], page.url).href);
  const bad = [];
  for (const f of files) { const r = await fetch(f); if (!r.ok) bad.push(`${r.status} ${f}`); await r.arrayBuffer(); }
  check(`sus ${files.length} archivos se sirven`, files.length > 10 && !bad.length, bad.join(', '));

  const client = new RemoteClient({ base: url });
  const items = [];
  client.on('item', (item) => items.push(item));
  client.start();
  const until = async (fn, ms) => {
    const end = Date.now() + ms;
    while (Date.now() < end && !fn()) await new Promise((r) => { setTimeout(r, 50); });
    return Boolean(fn());
  };

  const cfg = await client.call('getConfig');
  check('idioma, liga y divisa del PC', cfg.lang === 'es' && Boolean(cfg.league) && cfg.contact === undefined, `${cfg.lang}, ${cfg.league}`);

  check('llega el objeto copiado', await until(() => items.length === 1, 60000) && items[0].item.name === 'Grim Loop',
    items[0] && items[0].mods.map((m) => `${m.text} T${m.tier || '-'}`).join(' | '));
  // La misma búsqueda que hace la ventana del PC a la vez: se comparte, no se repite.
  const mods = items[0].mods.filter((m) => m.type === 'explicit');
  const spec = {
    useBase: false, ilvlMin: null, qualityMin: null, socketsMin: null, corrupted: 'false', buyableOnly: true,
    stats: mods.map((m) => ({ id: m.statId, min: m.mins.pct, max: '' })),
  };
  const start = Date.now();
  const first = await client.search(spec);
  check('busca con la ventana del PC oculta', first.total > 0 && first.listings.length > 0,
    `${first.total} anuncios, mediana ${first.summary.median && first.summary.median.value}, ${Date.now() - start} ms`);
  const again = await client.search(spec);
  check('repetirla no gasta otra petición', again.fromCache === true && again.budget === first.budget, `disponibles ${first.budget} → ${again.budget}`);

  await until(() => items.length === 2, 60000);
  check('llega el segundo objeto', items.length === 2 && items[1].kind === 'stack', items[1] && items[1].item.name);
  const history = await client.call('getHistory');
  check('historial', history.length === 2, history.map((h) => h.name).join(', '));
  await client.call('clearHistory').then(() => check('el móvil no puede borrar el historial', false), () => check('el móvil no puede borrar el historial', true));

  client.stop();
  await fetch(`${url}api/bye?c=${client.id}`, { method: 'POST' });
}

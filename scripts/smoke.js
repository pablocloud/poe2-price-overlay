'use strict';
// Prueba visual de extremo a extremo: `npm run smoke`.
// Arranca la app con una carpeta de datos temporal, procesa objetos de prueba
// sin tocar el portapapeles, comprueba la ventana y guarda capturas en
// smoke-output/. Necesita conexión (usa la API real de trade y poe.ninja:
// gasta 2-3 búsquedas del límite de GGG).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app } = require('electron');

process.env.POE2_OVERLAY_NO_CLIPBOARD = '1';
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'poe2-overlay-smoke-'));
const outDir = path.resolve(process.env.SMOKE_OUT || path.join(__dirname, '..', 'smoke-output'));
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ lang: 'es', autoSearch: true }));
app.setPath('userData', userData);

const main = require('../src/main');

const RING = `Item Class: Rings
Rarity: Rare
Grim Loop
Ruby Ring
--------
Requires: Level 40
--------
Item Level: 80
--------
{ Implicit Modifier — Elemental, Fire, Resistance }
+25(20-30)% to Fire Resistance (implicit)
--------
{ Prefix Modifier "Robust" (Tier: 5) — Life }
+63(60-69) to maximum Life
{ Suffix Modifier "of the Augur" (Tier: 6) — Attribute }
+20(17-20) to Intelligence
{ Suffix Modifier "of the Kiln" (Tier: 4) — Elemental, Fire, Resistance }
+31(26-30)% to Fire Resistance
{ Suffix Modifier "of Haast" (Tier: 6) — Elemental, Cold, Resistance }
+12(11-15)% to Cold Resistance
`;

const ALCHEMY = `Item Class: Stackable Currency
Rarity: Currency
Orb of Alchemy
--------
Stack Size: 15/20
--------
Upgrades a normal item to a rare item
`;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
function check(name, ok, detail = '') {
  console.log(`${ok ? '✔' : '✖'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(name);
}

async function run() {
  await app.whenReady();
  await wait(500);
  const win = main.getWindow();
  win.setSize(520, 900);
  const js = (code) => win.webContents.executeJavaScript(code);
  const until = async (code, ms = 30000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await js(code)) return true;
      await wait(250);
    }
    return false;
  };
  const shot = async (name, scroll = 0) => {
    await js(`document.querySelector('main').scrollTop = ${scroll}`);
    await wait(150);
    fs.writeFileSync(path.join(outDir, `${name}.png`), (await win.webContents.capturePage()).toPNG());
  };
  await until("document.readyState === 'complete'");

  // 1. Anillo raro copiado de un juego en inglés, interfaz en español.
  main.handleItemText(RING);
  const listed = await until("document.querySelectorAll('#results .listing').length > 0 || document.querySelector('#status.error')");
  const error = await js("document.querySelector('#status.error') ? document.getElementById('status').textContent : ''");
  check('la búsqueda devuelve anuncios', listed && !error, error);
  check('modificadores traducidos', await js("document.getElementById('mods').innerText.includes('a la vida máxima')"));
  check('prefijos y sufijos separados', await js("document.querySelectorAll('.badge.prefix').length === 1 && document.querySelectorAll('.badge.suffix').length === 3"));
  check('huecos libres de prefijo', await js("[...document.querySelectorAll('.mod .text')].some((n) => /prefij/i.test(n.textContent))"));
  check('fila de comparación', await js("document.querySelectorAll('#compare tbody tr').length === 1"));
  check('búsquedas disponibles visibles', await js("/\\d/.test(document.getElementById('budget').textContent)"));
  await shot('1-anillo-es');
  await shot('2-anillo-es-resultados', 560);

  // 2. Mínimo por suelo del tier.
  await js("document.getElementById('minMode').value = 'tier'; document.getElementById('minMode').dispatchEvent(new Event('change'))");
  check('mínimo = suelo del tier', await js("[...document.querySelectorAll('.mod')].some((r) => r.innerText.includes('vida') && r.querySelectorAll('input.num')[0].value === '60')"));

  // 3. Misma búsqueda otra vez: sale de la caché.
  await js("document.getElementById('minMode').value = 'pct'; document.getElementById('minMode').dispatchEvent(new Event('change')); document.getElementById('search').click()");
  await until("document.querySelectorAll('#compare tbody tr').length === 2");
  check('búsqueda repetida desde caché', await js("document.getElementById('status').textContent.includes('caché')"));

  // 4. Cambio de idioma con el objeto abierto.
  await js("const s = document.getElementById('lang'); s.value = 'en'; s.dispatchEvent(new Event('change'))");
  await until("document.getElementById('mods').innerText.includes('to maximum Life')", 15000);
  check('cambio a inglés en caliente', await js("document.getElementById('mods').innerText.includes('to maximum Life') && document.querySelectorAll('#compare tbody tr').length === 2"));
  await shot('3-anillo-en');

  // 5. Objeto apilable: precio de poe.ninja + mercado de cambio.
  main.handleItemText(ALCHEMY);
  await until("!document.getElementById('stackView').classList.contains('hidden')");
  const ninja = await js("document.getElementById('ninja').innerText");
  check('precio de poe.ninja', /\d/.test(ninja), ninja.replace(/\n/g, ' | '));
  await js("document.getElementById('exchangeBtn').click()");
  await until("document.querySelectorAll('#offers .listing').length > 0 || document.querySelector('#status.error')");
  check('ofertas del mercado de cambio', await js("document.querySelectorAll('#offers .listing').length > 0"),
    await js("document.getElementById('status').textContent"));
  await shot('4-apilable');

  // 6. Historial.
  await js("document.getElementById('tabHistory').click()");
  await until("document.querySelectorAll('#historyTable tbody tr').length >= 2", 5000);
  check('historial con los dos objetos', await js("document.querySelectorAll('#historyTable tbody tr').length === 2"));
  await shot('5-historial');
}

run()
  .catch((err) => { console.error(err); failures.push('excepción'); })
  .finally(() => {
    console.log(failures.length ? `\n${failures.length} comprobaciones fallidas` : '\nTodo correcto');
    console.log(`Capturas en ${outDir}`);
    fs.rmSync(userData, { recursive: true, force: true });
    app.exit(failures.length ? 1 : 0);
  });

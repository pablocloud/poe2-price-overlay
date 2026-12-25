#!/usr/bin/env node
'use strict';
// npm run tiers: genera src/tiers-data.js, la tabla de tiers de prefijos y sufijos
// por tipo de objeto. Así la app sabe el tier de cada afijo aunque el objeto se
// copie con Ctrl+C normal (que no lo indica).
//
// Fuentes:
//   - repoe-fork (datos de modificadores extraídos de los ficheros de PoE2): valores,
//     nivel y en qué bases puede salir cada modificador.
//   - /api/trade2/data/stats de GGG (en inglés): ID de stat de trade de cada línea, para
//     que la tabla funcione con el juego en cualquier idioma.
//
// El tier se cuenta como en el juego: T1 es el de más nivel entre los que pueden salir
// en ese tipo de objeto.
//
// Un parche puede cambiar los valores de un afijo, pero los objetos que ya existían conservan los
// suyos hasta que se les aplica un orbe divino. Por eso, al regenerar la tabla se guardan también
// los rangos de la anterior que ya no están (entradas con o: 1).

const fs = require('fs');
const path = require('path');
const { template } = require('../src/stats');
const { TradeClient } = require('../src/trade');

const REPOE = 'https://repoe-fork.github.io/poe2/';
const OUT = path.join(__dirname, '..', 'src', 'tiers-data.js');
const USER_AGENT = 'poe2-price-overlay-build (tier table generator)';

// Categoría de trade -> clases de objeto de repoe.
const CLASSES = {
  'accessory.ring': ['Ring'], 'accessory.amulet': ['Amulet'], 'accessory.belt': ['Belt'],
  'armour.helmet': ['Helmet'], 'armour.chest': ['Body Armour'], 'armour.gloves': ['Gloves'], 'armour.boots': ['Boots'],
  'armour.shield': ['Shield', 'TowerShield', 'Targe', 'CrestShield'], 'armour.buckler': ['Buckler'],
  'armour.focus': ['Focus'], 'armour.quiver': ['Quiver'],
  'weapon.bow': ['Bow'], 'weapon.crossbow': ['Crossbow'], 'weapon.claw': ['Claw'], 'weapon.dagger': ['Dagger'],
  'weapon.flail': ['Flail'], 'weapon.oneaxe': ['One Hand Axe'], 'weapon.onemace': ['One Hand Mace'],
  'weapon.onesword': ['One Hand Sword'], 'weapon.sceptre': ['Sceptre'], 'weapon.spear': ['Spear'],
  'weapon.staff': ['Staff'], 'weapon.talisman': ['Talisman'], 'weapon.trap': ['TrapTool'],
  'weapon.twoaxe': ['Two Hand Axe'], 'weapon.twomace': ['Two Hand Mace'], 'weapon.twosword': ['Two Hand Sword'],
  'weapon.wand': ['Wand'], 'weapon.warstaff': ['Warstaff'],
  'flask.life': ['LifeFlask'], 'flask.mana': ['ManaFlask'], 'flask.charm': ['UtilityFlask'],
  jewel: ['Jewel'],
};
const MOD_DOMAINS = new Set(['item', 'flask', 'misc']);
const AFFIX = { prefix: 'p', suffix: 's' };

const SWAPS = [[/ reduced /, ' increased '], [/ increased /, ' reduced '], [/ less /, ' more '], [/ more /, ' less ']];
const RANGE = /\(([+-]?\d+(?:\.\d+)?)-([+-]?\d+(?:\.\d+)?)\)/g;
const SLOT = /\(([+-]?\d+(?:\.\d+)?)-([+-]?\d+(?:\.\d+)?)\)|([+-]?\d+(?:\.\d+)?)/g;
const LOCAL_SUFFIX = /\s*\(Local\)$/i;

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, 'Accept-Encoding': 'gzip' } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

// "+(10-19) to [Life|maximum Life]" -> plantilla "# to maximum life" y rangos [[10, 19]]
function parseLine(line) {
  const key = template(line.replace(RANGE, '#'));
  const clean = line.replace(/\[([^\]|]+\|)?([^\]]+)\]/g, '$2');
  const ranges = [];
  for (const m of clean.matchAll(SLOT)) {
    const a = Number(m[1] ?? m[3]);
    const b = Number(m[2] ?? m[3]);
    ranges.push([Math.min(Math.abs(a), Math.abs(b)), Math.max(Math.abs(a), Math.abs(b))]);
  }
  return { key, ranges };
}

function weightFor(mod, tags) {
  for (const w of mod.spawn_weights || []) if (tags.has(w.tag)) return w.weight;
  return 0;
}

// Tabla que hay ahora en el repositorio, antes de sustituirla.
function currentTable() {
  try { return require(OUT); } catch { return null; }
}

// Añade a `cats` y `pool` las familias de `before` que han cambiado de rangos o ya no salen.
function keepOld(before, pool, cats) {
  const key = (f) => `${f.a}|${JSON.stringify(f.s)}`;
  const ranges = (f) => JSON.stringify(f.t.map(([, lines]) => lines));
  const places = new Map(); // familia antigua -> posición en pool
  let kept = 0;
  for (const [category, old] of Object.entries((before && before.cats) || {})) {
    const index = cats[category];
    if (!index) continue;
    const now = new Set(Object.values(index).flat().map((i) => `${key(pool[i])}|${ranges(pool[i])}`));
    for (const i of new Set(Object.values(old).flat())) {
      const family = { ...before.pool[i], o: 1 };
      const id = `${key(family)}|${ranges(family)}`;
      if (now.has(id)) continue;
      if (!places.has(id)) { places.set(id, pool.length); pool.push(family); }
      for (const hash of new Set(family.s.flat())) (index[hash] = index[hash] || []).push(places.get(id));
      kept++;
      console.log(`  rango anterior: ${category} ${family.s.flat().join('+')}`);
    }
  }
  return kept;
}

async function main() {
  console.log('Descargando datos de repoe-fork y de la API de trade…');
  const client = new TradeClient({ userAgent: USER_AGENT });
  const [mods, bases, stats] = await Promise.all([
    getJson(`${REPOE}mods.min.json`),
    getJson(`${REPOE}base_items.min.json`),
    client.stats('en'),
  ]);

  // Plantilla inglesa -> hashes de stat de trade ("stat_3299347043").
  const hashesByKey = new Map();
  for (const group of stats) {
    for (const e of group.entries) {
      if (!/^(explicit|fractured|desecrated|crafted)\./.test(e.id)) continue;
      const key = template(e.text.replace(LOCAL_SUFFIX, ''));
      const hash = e.id.split('.').pop();
      if (!hashesByKey.has(key)) hashesByKey.set(key, new Set());
      hashesByKey.get(key).add(hash);
    }
  }
  const hashesFor = (key) => {
    if (hashesByKey.has(key)) return [...hashesByKey.get(key)];
    for (const [from, to] of SWAPS) if (from.test(key) && hashesByKey.has(key.replace(from, to))) return [...hashesByKey.get(key.replace(from, to))];
    return null;
  };

  // Prefijos y sufijos que pueden salir en equipo.
  const candidates = [];
  const relevantTags = new Set(['default']);
  const unmapped = new Set();
  for (const [id, m] of Object.entries(mods)) {
    if (!MOD_DOMAINS.has(m.domain) || !AFFIX[m.generation_type] || !m.text) continue;
    if (!(m.spawn_weights || []).some((w) => w.weight > 0)) continue;
    const lines = m.text.split('\n').map(parseLine);
    const hashes = lines.map((l) => hashesFor(l.key));
    // Línea sin stat de trade: no se puede buscar ni emparejar.
    if (hashes.some((h) => !h)) { lines.forEach((l, i) => { if (!hashes[i]) unmapped.add(l.key); }); continue; }
    for (const w of m.spawn_weights) if (w.weight > 0) relevantTags.add(w.tag);
    candidates.push({
      id, mod: m, lines, hashes,
      family: `${m.type}|${m.generation_type}|${lines.map((l) => l.key).join('\n')}`,
    });
  }

  // Combinaciones de etiquetas que tienen las bases de cada categoría (solo las que influyen).
  const variantsFor = (category) => {
    const seen = new Map();
    for (const b of Object.values(bases)) {
      if (!CLASSES[category].includes(b.item_class) || b.release_state !== 'released') continue;
      const tags = [...new Set([...(b.tags || []), 'default'])].filter((t) => relevantTags.has(t)).sort();
      seen.set(tags.join(','), new Set(tags));
    }
    return [...seen.values()];
  };

  const pool = [];
  const poolIndex = new Map();
  const cats = {};
  let familyCount = 0;
  for (const category of Object.keys(CLASSES)) {
    const variants = variantsFor(category);
    if (!variants.length) { console.warn(`  ${category}: sin bases`); continue; }
    // familia -> variante con más tiers disponibles (p. ej. armadura de fuerza para "+# a la armadura")
    const families = new Map();
    for (const c of candidates) {
      if (!families.has(c.family)) families.set(c.family, []);
      families.get(c.family).push(c);
    }
    const index = {};
    for (const members of families.values()) {
      let best = [];
      for (const tags of variants) {
        const available = members.filter((c) => weightFor(c.mod, tags) > 0);
        if (available.length > best.length) best = available;
      }
      if (!best.length) continue;
      best.sort((x, y) => (y.mod.required_level - x.mod.required_level) || (y.lines[0].ranges[0]?.[1] ?? 0) - (x.lines[0].ranges[0]?.[1] ?? 0));
      const entry = {
        a: AFFIX[best[0].mod.generation_type],
        s: best[0].hashes,
        t: best.map((c) => [c.mod.required_level, c.lines.map((l) => l.ranges)]),
      };
      const json = JSON.stringify(entry);
      if (!poolIndex.has(json)) { poolIndex.set(json, pool.length); pool.push(entry); }
      const at = poolIndex.get(json);
      for (const hash of new Set(entry.s.flat())) (index[hash] = index[hash] || []).push(at);
      familyCount++;
    }
    cats[category] = index;
  }

  const kept = keepOld(currentTable(), pool, cats);
  const data = { source: 'repoe-fork.github.io/poe2', generated: new Date().toISOString().slice(0, 10), pool, cats };
  const body = `// Generado por scripts/build-tiers.js (npm run tiers). No editar a mano.\n`
    + `// Datos de modificadores: ${data.source} · ${data.generated}\n`
    + `(function (root) {\n  const data = ${JSON.stringify(data)};\n`
    + `  if (typeof module !== 'undefined' && module.exports) module.exports = data;\n`
    + `  else (root.POE = root.POE || {}).tiersData = data;\n`
    + `})(typeof window !== 'undefined' ? window : globalThis);\n`;
  fs.writeFileSync(OUT, body);
  if (unmapped.size) {
    console.log(`  ${unmapped.size} líneas sin stat de trade (se omiten), p. ej.:`);
    for (const k of [...unmapped].slice(0, Number(process.env.SHOW_UNMAPPED || 8))) console.log(`    ${k}`);
  }
  console.log(`Listo: ${Object.keys(cats).length} categorías, ${familyCount} familias (${pool.length} distintas, ${kept} con rangos anteriores), ${(body.length / 1024).toFixed(0)} KB -> ${path.relative(process.cwd(), OUT)}`);
}

main().catch((err) => { console.error(err); process.exit(1); });

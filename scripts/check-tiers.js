#!/usr/bin/env node
'use strict';
// npm run check-tiers: compara los tiers que calcula la app (src/tiers.js) con los que
// da la web de trade de GGG para anuncios reales. Hace pocas peticiones (1 búsqueda y
// 1 descarga de 10 anuncios por categoría) y espera si la API pide pausa.
//   CATEGORIES=accessory.ring,armour.chest PAGES=2 npm run check-tiers

const { TradeClient, RateLimitError } = require('../src/trade');
const { assignTiers } = require('../src/tiers');

const USER_AGENT = 'poe2-price-overlay-dev (tier check)';
const CATEGORIES = (process.env.CATEGORIES
  || 'accessory.ring,accessory.amulet,accessory.belt,armour.chest,armour.boots,armour.gloves,armour.helmet,weapon.bow,weapon.onemace,weapon.wand')
  .split(',').map((c) => c.trim()).filter(Boolean);
const PAGES = Number(process.env.PAGES || 1);
const VERBOSE = Boolean(process.env.VERBOSE);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function polite(fn) {
  for (;;) {
    try { return await fn(); } catch (err) {
      if (!(err instanceof RateLimitError)) throw err;
      const s = (err.retryAfter || 10) + 1;
      process.stdout.write(`  (límite de la API: espero ${s} s)\n`);
      await sleep(s * 1000);
    }
  }
}

const label = (o) => `${o.affix === 'prefix' ? 'P' : 'S'}${o.tier}${o.hybrid ? 'h' : ''}`;

async function main() {
  const client = new TradeClient({ userAgent: USER_AGENT });
  const leagues = await polite(() => client.leagues());
  const league = process.env.LEAGUE || (leagues.find((l) => !/hardcore|hc|ssf|standard/i.test(l.id)) || leagues[0]).id;
  console.log(`Liga: ${league}`);
  const n = { lines: 0, exact: 0, inOptions: 0, wrong: 0, none: 0, ambiguous: 0, merged: 0, mergedGuess: 0 };
  for (const category of CATEGORIES) {
    const search = await polite(() => client.search('en', league, {
      query: {
        status: { option: 'online' },
        filters: { type_filters: { filters: { category: { option: category }, rarity: { option: 'rare' } } } },
      },
      sort: { price: 'asc' },
    }));
    let seen = 0;
    for (let page = 0; page < PAGES; page++) {
      const ids = search.result.slice(page * 10, page * 10 + 10);
      if (!ids.length) break;
      const listings = await polite(() => client.fetchListings('en', ids, search.id));
      for (const { item } of listings) {
        seen++;
        // Cada línea trae su stat y los afijos que la forman, con su tier real ("P3", "S1").
        const mods = (item.explicitMods || []).map((line) => ({
          text: String(line.description || line).replace(/\[([^\]|]+\|)?([^\]]+)\]/g, '$2'),
          type: 'explicit',
          stat: line.hash ? { id: line.hash.replace(/^stat\./, '') } : null,
          negate: false,
          real: line.mods || [],
        }));
        assignTiers(mods, category);
        for (const m of mods) {
          if (!m.stat) continue;
          if (m.real.length > 1) { // dos afijos sumados en una línea
            n.merged++;
            if (m.tier) { n.mergedGuess++; if (VERBOSE) console.log(`  +  ${category}  ${m.text}  -> juego ${m.real.map((r) => r.tier).join('+')}, app ${label(m)}`); }
            continue;
          }
          const real = m.real[0] && m.real[0].tier;
          if (!real) continue;
          n.lines++;
          const opts = (m.tierOptions || []).map((o) => label(o).replace(/h$/, ''));
          if (m.tierAmbiguous) n.ambiguous++;
          if (!opts.length) { n.none++; console.log(`  ·  ${category}  ${m.text}  -> juego ${real}, app sin tier`); } else if (opts[0] === real) n.exact++;
          else if (opts.includes(real)) { n.inOptions++; if (VERBOSE) console.log(`  ~  ${category}  ${m.text}  -> juego ${real}, app ${opts.join(' o ')}`); } else { n.wrong++; console.log(`  ✘  ${category}  ${m.text}  -> juego ${real}, app ${opts.join(' o ')} (${m.tierRange})`); }
        }
      }
    }
    console.log(`${category}: ${seen} anuncios`);
  }
  console.log(`\nLíneas de un solo afijo: ${n.lines}`);
  console.log(`  primera opción correcta: ${n.exact} (${Math.round((n.exact / n.lines) * 100)} %)`);
  console.log(`  correcta entre varias:   ${n.inOptions}`);
  console.log(`  ambiguas (varias):       ${n.ambiguous}`);
  console.log(`  sin tier:                ${n.none}`);
  console.log(`  incorrectas:             ${n.wrong}`);
  console.log(`Líneas con dos afijos sumados: ${n.merged} (la app les puso tier a ${n.mergedGuess})`);
}

main().catch((err) => { console.error(err); process.exit(1); });

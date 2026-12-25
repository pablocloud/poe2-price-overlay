// Módulo compartido: se carga con require() en Node (pruebas) y con <script>
// en la ventana de Tauri (queda en window.POE.tiers).
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && Boolean(module.exports);
  // Calcula el tier de cada afijo a partir de su valor, con la tabla de
  // src/tiers-data.js (npm run tiers). Sirve cuando el objeto se copia con Ctrl+C
  // normal: el juego solo dice el tier, el prefijo/sufijo y el rango con Ctrl+Alt+C.
  //
  // Limitación: si dos afijos dan el mismo stat, el juego los suma en una línea y
  // el valor puede no caber en ningún tier. Entonces no se inventa nada.

  const DATA = isNode ? require('./tiers-data') : (root.POE && root.POE.tiersData);
  const NUMBER = /[+-]?\d+(?:\.\d+)?/g;
  const TYPES = new Set(['explicit', 'fractured', 'desecrated', 'crafted']);
  const EPS = 1e-6;

  const numbersOf = (text) => (String(text).match(NUMBER) || []).map((n) => Math.abs(Number(n)));
  const hashOf = (mod) => mod.stat.id.split('.').pop();

  function fits(values, ranges) {
    if (!ranges || values.length !== ranges.length) return false;
    return values.every((v, i) => v >= ranges[i][0] - EPS && v <= ranges[i][1] + EPS);
  }

  // Suelo del tier con el mismo criterio que la web de trade (dos números: media de los mínimos).
  function floorOf(ranges) {
    if (!ranges.length) return null;
    if (ranges.length === 2) return Math.round(((ranges[0][0] + ranges[1][0]) / 2) * 10) / 10;
    return ranges[0][0];
  }

  function info(family, tierIndex, line) {
    const [level, lines] = family.t[tierIndex];
    const ranges = lines[line];
    return {
      tier: tierIndex + 1,
      tierCount: family.t.length,
      affix: family.a === 'p' ? 'prefix' : 'suffix',
      modLevel: level,
      tierRange: ranges.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(' / '),
      tierMin: floorOf(ranges),
      hybrid: family.s.length > 1,
      old: Boolean(family.o), // rangos de antes de un parche: los objetos antiguos los conservan
    };
  }

  // Valor de la otra línea de un híbrido: puede encajar justo o ser mayor, porque el juego
  // suma en una línea los afijos que dan el mismo stat (híbrido + afijo suelto).
  const fitsOrMore = (values, ranges) => ranges && values.length === ranges.length
    && values.every((v, i) => v >= ranges[i][0] - EPS);

  // Todas las lecturas posibles de cada línea: como afijo de un solo stat y como parte de un
  // híbrido (dos stats en un afijo) cuyas otras líneas están en el objeto.
  function readingsFor(mods, index, data) {
    const eligible = mods.filter((m) => m.stat && TYPES.has(m.type) && m.tier == null);
    const byHash = new Map();
    for (const m of mods) if (m.stat && TYPES.has(m.type)) byHash.set(hashOf(m), m);
    const familiesOf = (m) => (index[hashOf(m)] || []).map((i) => data.pool[i]);
    const readings = new Map(eligible.map((m) => [m, []]));
    const merged = new Map(); // línea -> parte de híbrido sumada con otro afijo
    for (const m of eligible) {
      const values = numbersOf(m.text);
      for (const f of familiesOf(m)) {
        if (f.s.length === 1) {
          f.t.forEach((t, i) => { if (fits(values, t[1][0])) readings.get(m).push(info(f, i, 0)); });
          continue;
        }
        const lines = f.s.map((hashes) => hashes.map((h) => byHash.get(h)).find(Boolean));
        const self = lines.indexOf(m);
        if (self < 0 || lines.some((l) => !l || l.tier != null)) continue;
        const i = f.t.findIndex((t) => fits(values, t[1][self])
          && lines.every((l, j) => j === self || fitsOrMore(numbersOf(l.text), t[1][j])));
        if (i < 0) continue;
        const group = `hybrid:${f.s.flat().join('+')}`;
        readings.get(m).push({ ...info(f, i, self), group });
        lines.forEach((l, j) => {
          if (j !== self && !fits(numbersOf(l.text), f.t[i][1][j]) && readings.has(l)) merged.set(l, { ...info(f, i, j), group });
        });
      }
    }
    return { readings, merged };
  }

  const sameReading = (a, b) => a.tier === b.tier && a.affix === b.affix && a.hybrid === b.hybrid;
  const publicReading = ({ tier, tierCount, affix, hybrid, old, tierRange, modLevel, merged }) => ({ tier, tierCount, affix, hybrid, old, tierRange, modLevel, merged: Boolean(merged) });

  // Añade a cada modificador sin datos de Ctrl+Alt+C: tier, tierCount, tierRange, modLevel,
  // tierMin y affix. Si el valor admite varias lecturas (p. ej. "+73 a la evasión" puede ser
  // un T4 de evasión o el T1 de un híbrido evasión + vida), tierOptions las lista todas y
  // tierAmbiguous = true. Va primero la de híbrido: comparado con anuncios reales, cuando
  // encaja suele ser la buena. Una línea que suma parte de un híbrido y otro afijo queda con
  // tierMerged = true. Devuelve los mismos mods.
  function assignTiers(mods, category, data = DATA) {
    const index = data && data.cats && data.cats[category];
    if (!index) return mods;
    const { readings, merged } = readingsFor(mods, index, data);
    for (const [m, raw] of readings) {
      if (merged.has(m)) {
        const part = merged.get(m);
        Object.assign(m, {
          tier: part.tier, tierCount: part.tierCount, tierRange: part.tierRange, modLevel: part.modLevel,
          tierCalculated: true, hybrid: true, tierMerged: true, tierAmbiguous: true, tierGroup: null,
          tierOptions: [publicReading({ ...part, merged: true })],
        });
        if (!m.affix) m.affix = part.affix;
        continue;
      }
      const opts = raw.filter((o, i) => raw.findIndex((p) => sameReading(o, p)) === i)
        .sort((a, b) => (Number(b.hybrid) - Number(a.hybrid)) || (Number(a.old) - Number(b.old)) || (a.tier - b.tier));
      if (!opts.length) continue;
      const main = opts[0];
      const ambiguous = opts.length > 1;
      Object.assign(m, {
        tier: main.tier, tierCount: main.tierCount, tierRange: main.tierRange, modLevel: main.modLevel,
        tierCalculated: true, hybrid: main.hybrid, tierMerged: false, tierAmbiguous: ambiguous,
        tierGroup: ambiguous ? null : main.group || null,
        tierOptions: opts.map(publicReading),
      });
      if (!m.affix && opts.every((o) => o.affix === main.affix)) m.affix = main.affix;
      if (m.tierMin == null && !m.negate && !ambiguous) m.tierMin = main.tierMin;
    }
    return mods;
  }

  const api = { assignTiers, numbersOf, fits, generated: DATA ? DATA.generated : null };
  if (isNode) module.exports = api;
  else (root.POE = root.POE || {}).tiers = api;
})(typeof window !== 'undefined' ? window : globalThis);

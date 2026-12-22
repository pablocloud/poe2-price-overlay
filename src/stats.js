// Módulo compartido: se carga con require() en Node (pruebas) y con <script>
// en la ventana de Tauri (queda en window.POE.stats).
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && Boolean(module.exports);
  // Empareja las líneas de modificadores del objeto con los IDs de stat de la
  // API de trade (/api/trade2/data/stats). Funciona en cualquier idioma porque
  // compara plantillas: los números se sustituyen por "#".

  const { cleanMarkup } = isNode ? require('./parser') : root.POE.parser;

  const NUMBER = /[+-]?\d+(?:\.\d+)?/g;
  const LOCAL_SUFFIX = /\s*\(Local\)$/i;

  function template(text) {
    return cleanMarkup(text)
      .replace(NUMBER, '#')
      .replace(/\+#/g, '#')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function numbers(text) {
    return (text.match(NUMBER) || []).map(Number);
  }

  // Mismo criterio que la web de trade: con dos números ("Adds 5 to 10") se usa la media.
  function modValue(text) {
    const nums = numbers(text);
    if (nums.length === 0) return null;
    if (nums.length === 1) return nums[0];
    if (nums.length === 2) return Math.round(((nums[0] + nums[1]) / 2) * 10) / 10;
    return nums[0];
  }

  // Suelo del tier (Ctrl+Alt+C): con dos números ("Adds 4-6 to 9-12") la media de los mínimos.
  function tierMin(ranges, stat) {
    if (!ranges || (stat && stat.negate)) return null;
    const mins = ranges.filter(Boolean).map((r) => Math.min(r.min, r.max));
    if (mins.length !== ranges.length || mins.length === 0) return null;
    if (mins.length === 2) return Math.round(((mins[0] + mins[1]) / 2) * 10) / 10;
    return mins[0];
  }

  const SWAPS = [
    [/ reduced /, ' increased '], [/ increased /, ' reduced '],
    [/ less /, ' more '], [/ more /, ' less '],
    [/ reducido /, ' aumentado '], [/ aumentado /, ' reducido '],
  ];

  // Escribe una plantilla de stat ("# a la vida máxima") con los números de la
  // línea original ("+83 to maximum Life") -> "+83 a la vida máxima".
  function renderStat(statText, originalText, negate = false) {
    const nums = (cleanMarkup(originalText).match(NUMBER) || []).map((n) => {
      if (!negate) return n;
      return n.startsWith('-') ? n.slice(1) : `-${n.replace(/^\+/, '')}`;
    });
    let i = 0;
    return statText
      .replace(LOCAL_SUFFIX, '')
      .replace(/\+?#/g, (token) => {
        const n = nums[i++];
        if (n == null) return token;
        const plus = (token.startsWith('+') || n.startsWith('+')) && !n.startsWith('-');
        return (plus ? '+' : '') + n.replace(/^\+/, '');
      });
  }

  class StatIndex {
    constructor(statsResult) {
      this.byId = new Map();
      // byType: tipo ("explicit", "implicit"...) -> plantilla -> [{id, text, local}]
      this.byType = new Map();
      this.pseudo = [];
      for (const group of statsResult) {
        for (const entry of group.entries) {
          const type = entry.type;
          if (type === 'pseudo') this.pseudo.push(entry);
          if (!this.byId.has(entry.id)) this.byId.set(entry.id, entry.text);
          const local = LOCAL_SUFFIX.test(entry.text);
          const key = template(entry.text.replace(LOCAL_SUFFIX, ''));
          if (!this.byType.has(type)) this.byType.set(type, new Map());
          const map = this.byType.get(type);
          if (!map.has(key)) map.set(key, []);
          map.get(key).push({ id: entry.id, text: entry.text, local, hasOption: Boolean(entry.option) });
        }
      }
    }

    lookup(type, key) {
      const map = this.byType.get(type);
      return (map && map.get(key)) || null;
    }

    // Devuelve {id, text, negate} o null.
    matchText(text, type, preferLocal) {
      const types = [type];
      if (type !== 'explicit') types.push('explicit');
      const key = template(text);
      for (const t of types) {
        let found = this.lookup(t, key);
        let negate = false;
        if (!found) {
          for (const [from, to] of SWAPS) {
            if (from.test(key)) {
              found = this.lookup(t, key.replace(from, to));
              if (found) { negate = true; break; }
            }
          }
        }
        if (found) {
          const pick = found.find((e) => e.local === preferLocal) || found[0];
          return { id: this.searchId(pick.id), text: pick.text, negate };
        }
      }
      return null;
    }

    // Un afijo profanado o fabricado vale lo mismo que el normal. "explicit.X" los encuentra todos;
    // "desecrated.X", solo los profanados, y el precio saldría de una parte pequeña del mercado.
    // Los fracturados se buscan como tales: no se pueden cambiar, y eso puede dar valor al objeto.
    searchId(id) {
      const normal = id.replace(/^(desecrated|crafted)\./, 'explicit.');
      return this.byId.has(normal) ? normal : id;
    }

    // ¿Es `text` una línea del stat `id`?
    describes(text, id) {
      const own = this.byId.get(id);
      if (own == null) return false;
      const key = template(text);
      const wanted = template(own.replace(LOCAL_SUFFIX, ''));
      return key === wanted || SWAPS.some(([from, to]) => from.test(key) && key.replace(from, to) === wanted);
    }

    // Afijos de un anuncio tal como los manda la API. A veces dos líneas llegan cruzadas (cada texto
    // con el ID y el tier de la otra): se le devuelven a cada una los suyos.
    uncross(mods) {
      const from = mods.slice(); // from[i]: afijo del que la línea i toma el ID y el tier
      const fits = (i) => this.describes(mods[i].description || '', String(from[i].hash || '').replace(/^stat\./, ''));
      mods.forEach((mod, i) => {
        if (fits(i)) return;
        const j = from.findIndex((m, k) => !fits(k)
          && this.describes(mod.description || '', String(m.hash || '').replace(/^stat\./, '')));
        if (j >= 0) [from[i], from[j]] = [from[j], from[i]];
      });
      return mods.map((m, i) => (from[i] === m ? m : { ...m, hash: from[i].hash, mods: from[i].mods }));
    }

    // Añade a cada mod: stat {id,text}, value. Une líneas consecutivas cuando
    // un stat ocupa dos líneas. Marca secciones sin coincidencias como no-mods.
    matchItem(item, category) {
      const preferLocal = Boolean(category && /^(weapon|armour)\./.test(category));
      const mods = [];
      for (const section of item.modSections) {
        const matched = [];
        for (let i = 0; i < section.length; i++) {
          const mod = section[i];
          let stat = this.matchText(mod.text, mod.type, preferLocal);
          let text = mod.text;
          if (!stat && i + 1 < section.length) {
            const joined = `${mod.text}\n${section[i + 1].text}`;
            stat = this.matchText(joined, mod.type, preferLocal);
            if (stat) { text = joined; i++; }
          }
          let value = modValue(text);
          if (stat && stat.negate && value != null) value = -value;
          matched.push({ ...mod, text, value, tierMin: tierMin(mod.ranges, stat), stat, negate: Boolean(stat && stat.negate) });
        }
        if (matched.some((m) => m.stat) || matched.some((m) => m.advanced)) mods.push(...matched);
      }
      return mods;
    }
  }

  // Totales "pseudo" útiles para comparar. Se comparan por ID de stat (sin el
  // prefijo de tipo), así funcionan con el juego en cualquier idioma.
  const FIRE = 'stat_3372524247';
  const COLD = 'stat_4220027924';
  const LIGHTNING = 'stat_1671376347';
  const CHAOS = 'stat_2923486259';
  const ALL_ELE = 'stat_2901986750';
  const FIRE_COLD = 'stat_2915988346';
  const FIRE_LIGHT = 'stat_3441501978';
  const COLD_LIGHT = 'stat_4277795662';
  const FIRE_CHAOS = 'stat_378817135';
  const COLD_CHAOS = 'stat_3393628375';
  const LIGHT_CHAOS = 'stat_3465022881';
  const STR = 'stat_4080418644';
  const DEX = 'stat_3261801346';
  const INT = 'stat_328541901';
  const ALL_ATTR = ['stat_1379411836', 'stat_2897413282'];
  const STR_DEX = 'stat_538848803';
  const STR_INT = 'stat_1535626285';
  const DEX_INT = 'stat_2300185227';

  const attrParts = (own, hybrids) => Object.fromEntries([[own, 1], ...ALL_ATTR.map((a) => [a, 1]), ...hybrids.map((h) => [h, 1])]);

  const PSEUDO_RULES = [
    { id: 'pseudo.pseudo_total_life', parts: { stat_3299347043: 1 } },
    {
      id: 'pseudo.pseudo_total_elemental_resistance',
      parts: {
        [FIRE]: 1, [COLD]: 1, [LIGHTNING]: 1, [ALL_ELE]: 3, [FIRE_COLD]: 2, [FIRE_LIGHT]: 2, [COLD_LIGHT]: 2,
        [FIRE_CHAOS]: 1, [COLD_CHAOS]: 1, [LIGHT_CHAOS]: 1,
      },
    },
    {
      id: 'pseudo.pseudo_total_resistance',
      parts: {
        [FIRE]: 1, [COLD]: 1, [LIGHTNING]: 1, [CHAOS]: 1, [ALL_ELE]: 3, [FIRE_COLD]: 2, [FIRE_LIGHT]: 2,
        [COLD_LIGHT]: 2, [FIRE_CHAOS]: 2, [COLD_CHAOS]: 2, [LIGHT_CHAOS]: 2,
      },
    },
    { id: 'pseudo.pseudo_total_chaos_resistance', parts: { [CHAOS]: 1, [FIRE_CHAOS]: 1, [COLD_CHAOS]: 1, [LIGHT_CHAOS]: 1 } },
    { id: 'pseudo.pseudo_total_strength', parts: attrParts(STR, [STR_DEX, STR_INT]) },
    { id: 'pseudo.pseudo_total_dexterity', parts: attrParts(DEX, [STR_DEX, DEX_INT]) },
    { id: 'pseudo.pseudo_total_intelligence', parts: attrParts(INT, [STR_INT, DEX_INT]) },
  ];

  const MAX_AFFIXES = { rare: 3, magic: 1 };

  // Totales que suman dos o más líneas del objeto, y huecos libres de prefijo/sufijo
  // (solo si se copió con Ctrl+Alt+C, que es cuando se sabe qué es cada afijo).
  function computePseudo(mods, rarity) {
    const out = [];
    for (const rule of PSEUDO_RULES) {
      let total = 0;
      let hits = 0;
      for (const mod of mods) {
        if (!mod.stat || mod.value == null) continue;
        const factor = rule.parts[mod.stat.id.split('.').pop()];
        if (factor) { total += mod.value * factor; hits++; }
      }
      // La resistencia total solo aporta si hay caos (si no, es igual a la elemental).
      const dup = rule.id === 'pseudo.pseudo_total_resistance'
        && out.some((p) => p.id === 'pseudo.pseudo_total_elemental_resistance' && p.value === total);
      if (hits >= 2 && !dup) out.push({ id: rule.id, value: total });
    }
    const max = MAX_AFFIXES[rarity];
    // Huecos libres: con Ctrl+Alt+C, o si se ha calculado el tipo de todos los afijos explícitos
    // (si dos afijos se suman en una línea, esa línea no encaja y no se cuentan huecos).
    const explicit = mods.filter((m) => m.stat && m.type === 'explicit');
    const known = mods.some((m) => m.advanced)
      || (explicit.length > 0 && explicit.every((m) => m.affix && !m.tierAmbiguous));
    if (max && known) {
      const count = (affix) => new Set(mods.filter((m) => m.affix === affix).map((m) => m.modName || m.tierGroup || m.text)).size;
      const freePrefix = max - count('prefix');
      const freeSuffix = max - count('suffix');
      if (freePrefix > 0) out.push({ id: 'pseudo.pseudo_number_of_empty_prefix_mods', value: freePrefix, exact: true });
      if (freeSuffix > 0) out.push({ id: 'pseudo.pseudo_number_of_empty_suffix_mods', value: freeSuffix, exact: true });
    }
    return out;
  }


  const api = { StatIndex, template, modValue, computePseudo, renderStat };
  if (isNode) module.exports = api;
  else (root.POE = root.POE || {}).stats = api;
})(typeof window !== 'undefined' ? window : globalThis);

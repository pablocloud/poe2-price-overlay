'use strict';
// Empareja las líneas de modificadores del objeto con los IDs de stat de la
// API de trade (/api/trade2/data/stats). Funciona en cualquier idioma porque
// compara plantillas: los números se sustituyen por "#".

const { cleanMarkup } = require('./parser');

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
        return { id: pick.id, text: pick.text, negate };
      }
    }
    return null;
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
        matched.push({ ...mod, text, value, stat, negate: Boolean(stat && stat.negate) });
      }
      if (matched.some((m) => m.stat) || matched.some((m) => m.advanced)) mods.push(...matched);
    }
    return mods;
  }
}

// Totales "pseudo" útiles para comparar. Se comparan por ID de stat (sin el
// prefijo de tipo), así funcionan con el juego en cualquier idioma.
const PSEUDO_RULES = [
  { id: 'pseudo.pseudo_total_life', parts: { stat_3299347043: 1 } },
  {
    id: 'pseudo.pseudo_total_elemental_resistance',
    parts: {
      stat_3372524247: 1, stat_4220027924: 1, stat_1671376347: 1, stat_2901986750: 3,
      stat_2915988346: 2, stat_3441501978: 2, stat_4277795662: 2,
    },
  },
  { id: 'pseudo.pseudo_total_chaos_resistance', parts: { stat_2923486259: 1 } },
];

// Solo se ofrece un total cuando suma dos o más líneas del objeto.
function computePseudo(mods) {
  const out = [];
  for (const rule of PSEUDO_RULES) {
    let total = 0;
    let hits = 0;
    for (const mod of mods) {
      if (!mod.stat || mod.value == null) continue;
      const factor = rule.parts[mod.stat.id.split('.').pop()];
      if (factor) { total += mod.value * factor; hits++; }
    }
    if (hits >= 2) out.push({ id: rule.id, value: total });
  }
  return out;
}

module.exports = { StatIndex, template, modValue, computePseudo, renderStat };

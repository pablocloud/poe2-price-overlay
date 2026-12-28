// Módulo compartido: se carga con require() en Node (pruebas) y con <script>
// en la ventana de Tauri (queda en window.POE.query).
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && Boolean(module.exports);
  // Construye el cuerpo de búsqueda para POST /api/trade2/search/poe2/{liga}.

  const CATEGORY_BY_CLASS = {
    helmets: 'armour.helmet', 'body armours': 'armour.chest', gloves: 'armour.gloves', boots: 'armour.boots',
    shields: 'armour.shield', foci: 'armour.focus', bucklers: 'armour.buckler', quivers: 'armour.quiver',
    amulets: 'accessory.amulet', rings: 'accessory.ring', belts: 'accessory.belt',
    jewels: 'jewel', 'life flasks': 'flask.life', 'mana flasks': 'flask.mana', charms: 'flask.charm',
    waystones: 'map.waystone', tablet: 'map.tablet', 'precursor tablets': 'map.tablet', relics: 'sanctum.relic',
    claws: 'weapon.claw', daggers: 'weapon.dagger', 'one hand swords': 'weapon.onesword',
    'one hand axes': 'weapon.oneaxe', 'one hand maces': 'weapon.onemace', spears: 'weapon.spear',
    flails: 'weapon.flail', 'two hand swords': 'weapon.twosword', 'two hand axes': 'weapon.twoaxe',
    'two hand maces': 'weapon.twomace', quarterstaves: 'weapon.warstaff', talismans: 'weapon.talisman',
    bows: 'weapon.bow', crossbows: 'weapon.crossbow', wands: 'weapon.wand', sceptres: 'weapon.sceptre',
    staves: 'weapon.staff', traps: 'weapon.trap',
    // Cliente en español (nombres de clase más habituales)
    cascos: 'armour.helmet', 'armaduras corporales': 'armour.chest', guantes: 'armour.gloves', botas: 'armour.boots',
    escudos: 'armour.shield', amuletos: 'accessory.amulet', anillos: 'accessory.ring', cinturones: 'accessory.belt',
    joyas: 'jewel', arcos: 'weapon.bow', ballestas: 'weapon.crossbow', varitas: 'weapon.wand', cetros: 'weapon.sceptre',
  };

  function categoryFor(itemClass) {
    if (!itemClass) return null;
    return CATEGORY_BY_CLASS[itemClass.trim().toLowerCase()] || null;
  }

  // En los mágicos el typeLine lleva prefijo/sufijo: busca la base más larga contenida.
  function resolveBaseType(item, baseTypes) {
    if (item.baseType) return item.baseType;
    if (!item.typeLine || !baseTypes) return null;
    let best = null;
    for (const base of baseTypes) {
      if (item.typeLine.includes(base) && (!best || base.length > best.length)) best = base;
    }
    return best;
  }

  function cleanNumber(v) {
    if (v === '' || v === null || v === undefined) return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  }

  /**
   * spec = {
   *   item: {rarity, name, baseType, category, itemLevel, corrupted},
   *   useBase: bool, ilvlMin: number|null,
   *   tradeType: 'any' | 'instant', // instant: solo compra inmediata, sin trato en persona
   *   buyableOnly: bool,        // por defecto, solo lo que se puede comprar ahora
   *   stats: [{id, min, max}],   // solo los activados
   *   atLeast: number|undefined, // basta con que coincidan N de esos stats (por defecto, todos)
   * }
   */
  function buildQuery(spec) {
    const { item } = spec;
    const query = {
      // 'available': compra instantánea (aunque el vendedor no esté) y trato en persona con el
      // vendedor conectado. 'online' sería solo lo segundo; 'any' añade vendedores desconectados.
      // 'securable': solo compra instantánea (siempre se puede comprar ya).
      status: { option: spec.tradeType === 'instant' ? 'securable' : spec.buyableOnly === false ? 'any' : 'available' },
      stats: [{ type: 'and', filters: [] }],
      filters: {},
    };
    const typeFilters = {};

    if (item.rarity === 'unique' && item.name) {
      query.name = item.name;
      if (item.baseType) query.type = item.baseType;
      typeFilters.rarity = { option: 'unique' };
    } else {
      if (spec.useBase && item.baseType) query.type = item.baseType;
      else if (item.category) typeFilters.category = { option: item.category };
      else if (item.baseType) query.type = item.baseType;
      if (['normal', 'magic', 'rare'].includes(item.rarity)) typeFilters.rarity = { option: 'nonunique' };
    }

    const ilvl = cleanNumber(spec.ilvlMin);
    if (ilvl !== undefined) typeFilters.ilvl = { min: ilvl };
    const quality = cleanNumber(spec.qualityMin);
    if (quality !== undefined) typeFilters.quality = { min: quality };
    if (Object.keys(typeFilters).length) query.filters.type_filters = { filters: typeFilters };

    const sockets = cleanNumber(spec.socketsMin);
    if (sockets !== undefined) query.filters.equipment_filters = { filters: { rune_sockets: { min: sockets } } };
    if (spec.corrupted === 'true' || spec.corrupted === 'false') {
      query.filters.misc_filters = { filters: { corrupted: { option: spec.corrupted } } };
    }

    for (const s of spec.stats || []) {
      const value = {};
      const min = cleanNumber(s.min);
      const max = cleanNumber(s.max);
      if (min !== undefined) value.min = min;
      if (max !== undefined) value.max = max;
      const filter = { id: s.id, disabled: false };
      if (Object.keys(value).length) filter.value = value;
      query.stats[0].filters.push(filter);
    }

    if (spec.atLeast && spec.atLeast < query.stats[0].filters.length) {
      query.stats[0].type = 'count';
      query.stats[0].value = { min: spec.atLeast };
    }

    return { query, sort: { price: 'asc' } };
  }

  // Paso 1 de findSimilar. run(need) busca los que tienen al menos `need` de los `of` afijos.
  async function findPartial(of, run) {
    let best = null;
    let lo = 1;
    let hi = of - 1;
    while (lo <= hi) {
      const need = Math.ceil((lo + hi) / 2);
      let res;
      try {
        res = await run(need);
      } catch (err) {
        if (best && err.code === 'error.rateLimit') return best; // mejor eso que nada
        throw err;
      }
      if (res.total) { best = { kind: 'partial', need, of, res }; lo = need + 1; } else hi = need - 1;
    }
    return best;
  }

  // Nadie vende uno con todos los afijos: busca lo más parecido.
  //  1. El mayor número de afijos con el que sí hay anuncios. Con más afijos nunca hay más
  //     anuncios, así que se busca por bisección (3 peticiones como mucho con 7 afijos).
  //  2. Si no, un objeto del mismo tipo con la mitad de los afijos, sin mínimos ni otros filtros.
  // run(spec) hace la búsqueda y devuelve {total, ...}. Resultado: {kind, need, of, res} o null.
  async function findSimilar(spec, run) {
    const of = (spec.stats || []).length;
    const best = await findPartial(of, (need) => run({ ...spec, atLeast: need }));
    if (best) return best;

    const need = Math.ceil(of / 2);
    const relaxed = {
      ...spec, useBase: false, ilvlMin: null, qualityMin: null, socketsMin: null, corrupted: 'any',
      stats: (spec.stats || []).map((s) => ({ id: s.id })), atLeast: need,
    };
    if (JSON.stringify(buildQuery(relaxed)) === JSON.stringify(buildQuery(spec))) return null;
    const res = await run(relaxed);
    return res.total ? { kind: 'relaxed', need, of, res } : null;
  }

  // ¿Cuenta el afijo `modId` de un anuncio como el stat buscado? Igual que la web de trade: buscar
  // "explicit.X" también encuentra los que llevan X fracturado, profanado o fabricado.
  function sameStat(modId, statId) {
    if (modId === statId) return true;
    return Boolean(modId) && modId.replace(/^(fractured|desecrated|crafted)\./, 'explicit.') === statId;
  }

  // Compara los afijos de un anuncio con los buscados. Para cada uno: 'yes', 'low' (lo tiene,
  // pero fuera de los límites pedidos), 'no', o null si no se puede saber (totales).
  function matchStats(mods, stats) {
    return stats.map((s) => {
      if (s.id.startsWith('pseudo.')) return null;
      const mod = mods.find((m) => sameStat(m.statId, s.id));
      if (!mod) return 'no';
      const min = cleanNumber(s.min);
      const max = cleanNumber(s.max);
      // Con valores negativos ("reduced") el signo del texto no es fiable: basta con que esté.
      if (mod.value == null || (min ?? 0) < 0 || (max ?? 0) < 0) return 'yes';
      return (min !== undefined && mod.value < min) || (max !== undefined && mod.value > max) ? 'low' : 'yes';
    });
  }

  // Mínimo por defecto según el modo elegido:
  //  pct   -> un 10 % por debajo del valor del objeto
  //  tier  -> suelo del tier, si se sabe; si no, como pct. Nunca más de lo que tiene el objeto: tras
  //           un parche, un objeto antiguo puede quedar por debajo del suelo nuevo de su tier
  //  exact -> el valor del objeto
  function defaultMin(value, mode = 'pct', tierMin = null) {
    if (value == null || value <= 0) return null;
    if (mode === 'exact') return value;
    if (mode === 'tier' && tierMin != null) return Math.min(tierMin, value);
    if (value < 10) return Math.floor(value);
    return Math.floor(value * 0.9);
  }

  // Mercado de cambio a granel: ofertas que venden `want` a cambio de `have`.
  function buildExchangeQuery(want, have, { minimum } = {}) {
    return {
      query: { status: { option: 'online' }, have: [].concat(have), want: [].concat(want), ...(minimum ? { minimum } : {}) },
      sort: { have: 'asc' },
      engine: 'new',
    };
  }


  const api = { buildQuery, findSimilar, findPartial, matchStats, buildExchangeQuery, categoryFor, resolveBaseType, defaultMin, CATEGORY_BY_CLASS };
  if (isNode) module.exports = api;
  else (root.POE = root.POE || {}).query = api;
})(typeof window !== 'undefined' ? window : globalThis);

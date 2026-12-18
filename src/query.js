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
   *   useBase: bool, ilvlMin: number|null, onlineOnly: bool,
   *   stats: [{id, min, max}],   // solo los activados
   * }
   */
  function buildQuery(spec) {
    const { item } = spec;
    const query = {
      status: { option: spec.onlineOnly === false ? 'any' : 'online' },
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

    return { query, sort: { price: 'asc' } };
  }

  // Mínimo por defecto según el modo elegido:
  //  pct   -> un 10 % por debajo del valor del objeto
  //  tier  -> suelo del tier (si se copió con Ctrl+Alt+C), si no como pct
  //  exact -> el valor del objeto
  function defaultMin(value, mode = 'pct', tierMin = null) {
    if (value == null || value <= 0) return null;
    if (mode === 'exact') return value;
    if (mode === 'tier' && tierMin != null) return tierMin;
    if (value < 10) return Math.floor(value);
    return Math.floor(value * 0.9);
  }

  // Mercado de cambio a granel: ofertas que venden `want` a cambio de `have`.
  function buildExchangeQuery(want, have) {
    return {
      query: { status: { option: 'online' }, have: [].concat(have), want: [].concat(want) },
      sort: { have: 'asc' },
      engine: 'new',
    };
  }


  const api = { buildQuery, buildExchangeQuery, categoryFor, resolveBaseType, defaultMin, CATEGORY_BY_CLASS };
  if (isNode) module.exports = api;
  else (root.POE = root.POE || {}).query = api;
})(typeof window !== 'undefined' ? window : globalThis);

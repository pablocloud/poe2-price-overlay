// Módulo compartido: se carga con require() en Node (pruebas) y con <script>
// en la ventana de Tauri y en la web de mercado (queda en window.POE.market).
// Web de mercado: el formulario de búsqueda y su conversión a la consulta de la API de trade.
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && Boolean(module.exports);

  // GGG también tiene sumas ponderadas ('weight'), pero las rechaza si no has iniciado sesión.
  const GROUP_TYPES = ['and', 'not', 'if', 'count'];
  const EXPLICIT = ['explicit', 'desecrated', 'fractured', 'crafted'];
  const MAX_BODY = 30000;

  function num(v) {
    if (v === '' || v === null || v === undefined) return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  }
  function range(v) {
    const out = {};
    const min = num(v.min);
    const max = num(v.max);
    if (min !== undefined) out.min = min;
    if (max !== undefined) out.max = max;
    return out;
  }

  // ---------- Formulario ----------
  // form = {
  //   status: 'available' | 'securable' | 'onlineleague' | 'online' | 'any',
  //   term: null | {name, type, disc, lang} | {free, lang},   // objeto elegido, en el idioma `lang`
  //   filters: {grupo: {filtro: {option, min, max, input}}},   // los de /api/trade2/data/filters
  //   groups: [{type, min, max, rows: [{id, ids?, text, kind, on, min, max, ...}]}],
  //   sort: 'price:asc',
  // }
  const emptyGroup = (type = 'and') => ({ type, min: type === 'count' ? 1 : '', max: '', rows: [] });
  const emptyForm = () => ({ status: 'available', term: null, filters: {}, groups: [emptyGroup()], sort: 'price:asc' });

  function cleanFilter(v) {
    const out = range(v || {});
    if (v && v.option) out.option = v.option;
    if (v && v.input && String(v.input).trim()) out.input = String(v.input).trim();
    return Object.keys(out).length ? out : null;
  }

  const activeRows = (group) => group.rows.filter((r) => r.on && r.id);

  // Fila nueva a partir de una entrada de indexStats. ids: variantes con el mismo texto (GGG separa,
  // por ejemplo, la velocidad de ataque del arma de la global, y solo vale la que tenga el objeto).
  const newRow = ({ id, ids, text, kind }, min = '') => ({ id, ...(ids && ids.length > 1 ? { ids } : {}), text, kind, on: true, min, max: '' });
  const rowIds = (row) => row.ids || [row.id];

  // Cuerpo para POST /api/trade2/search. Con la misma selección, es la misma consulta que hace la
  // ventana (buildQuery de query.js), así que comparten caché.
  function toBody(form) {
    const query = { status: { option: form.status || 'available' }, stats: [], filters: {} };
    const { term } = form;
    if (term && term.free) query.term = term.free;
    else if (term) {
      const value = (v) => (term.disc ? { option: v, discriminator: term.disc } : v);
      if (term.name) query.name = value(term.name);
      if (term.type) query.type = value(term.type);
    }
    for (const group of form.groups) {
      const type = GROUP_TYPES.includes(group.type) ? group.type : 'and';
      const filters = [];
      const either = [];
      for (const r of activeRows(group)) {
        const value = range(r);
        const all = rowIds(r).map((id) => ({ id, disabled: false, ...(Object.keys(value).length ? { value } : {}) }));
        // «Todos estos» con un atributo de varias variantes: basta con que tenga una.
        if (type === 'and' && all.length > 1) either.push({ type: 'count', filters: all, value: { min: 1 } });
        else filters.push(...all);
      }
      if (filters.length) query.stats.push({ type, filters, ...(type === 'count' ? { value: range(group) } : {}) });
      query.stats.push(...either);
    }
    if (!query.stats.length) query.stats.push({ type: 'and', filters: [] });
    for (const [id, values] of Object.entries(form.filters)) {
      const filters = {};
      for (const [key, v] of Object.entries(values)) {
        const clean = cleanFilter(v);
        if (clean) filters[key] = clean;
      }
      if (Object.keys(filters).length) query.filters[id] = { filters };
    }
    const at = String(form.sort || '').lastIndexOf(':');
    const sort = at > 0 ? { [form.sort.slice(0, at)]: form.sort.slice(at + 1) } : { price: 'asc' };
    return { query, sort };
  }

  // Los nombres de objeto van en el idioma en que se eligieron: se busca en esa web de trade.
  const siteLang = (form, uiLang) => (form.term && form.term.lang) || uiLang;

  // ---------- Objeto copiado con Ctrl+C ----------
  // data: lo que envía backend.js en 'item' (kind 'item'). Mismos valores por defecto que la ventana.
  function fromItem(data) {
    const { item } = data;
    const form = emptyForm();
    const unique = item.rarity === 'unique';
    const type = {};
    if (unique && item.name) {
      form.term = { name: item.name, type: item.baseType || undefined, lang: data.gameLang };
      type.rarity = { option: 'unique' };
    } else {
      if (item.category) type.category = { option: item.category };
      else if (item.baseType) form.term = { type: item.baseType, lang: data.gameLang };
      if (['normal', 'magic', 'rare'].includes(item.rarity)) type.rarity = { option: 'nonunique' };
    }
    if (Object.keys(type).length) form.filters.type_filters = type;
    form.filters.misc_filters = { corrupted: { option: item.corrupted ? 'true' : 'false' } };

    const row = (m, kind, on) => ({
      id: m.statId, text: m.text, kind, on, min: m.mins[data.minMode] ?? '', max: '', mins: m.mins,
      affix: m.affix || null, tier: m.tier || null, tierRange: m.tierRange || null,
      tierAmbiguous: Boolean(m.tierAmbiguous), tierMerged: Boolean(m.tierMerged),
    });
    form.groups[0].rows = [
      ...data.mods.filter((m) => m.statId).map((m) => row(m, m.type, !unique && EXPLICIT.includes(m.type))),
      ...data.pseudo.map((p) => row(p, 'pseudo', false)),
    ];
    return form;
  }

  // Cambia entre buscar la base exacta del objeto y cualquiera de su tipo.
  function setExactBase(form, data, on) {
    const type = { ...form.filters.type_filters };
    if (on) {
      form.term = { type: data.item.baseType, lang: data.gameLang };
      delete type.category;
    } else {
      form.term = null;
      if (data.item.category) type.category = { option: data.item.category };
    }
    form.filters.type_filters = type;
    return form;
  }

  // Los mismos afijos, pero basta con que coincidan `need`.
  function relax(form, need) {
    const copy = JSON.parse(JSON.stringify(form));
    copy.groups[0] = { ...copy.groups[0], type: 'count', min: need, max: '' };
    return copy;
  }
  // ¿Se pueden buscar parecidos? Un solo grupo «Y» con dos o más atributos.
  function canRelax(form) {
    const used = form.groups.filter((g) => activeRows(g).length);
    return used.length === 1 && used[0] === form.groups[0] && used[0].type === 'and' && activeRows(used[0]).length > 1
      && !activeRows(used[0]).some((r) => r.ids);
  }

  // ---------- Buscadores del formulario ----------
  // Sin tildes ni mayúsculas: «resistencia frio» encuentra «Resistencia al Frío».
  const normalize = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

  // items: /api/trade2/data/items. Cada entrada: {name, type, disc, unique, group, text, key}.
  function indexItems(items) {
    return items.flatMap((g) => g.entries.map((e) => {
      const text = e.name ? `${e.name} ${e.type}` : e.text || e.type;
      return { name: e.name, type: e.type, disc: e.disc, unique: Boolean(e.name), group: g.id, text, key: normalize(text) };
    }));
  }
  // stats: [{id, label, entries: [[id, texto], ...]}]
  // Los que tienen el mismo texto salen una sola vez, con todos sus IDs. local: el ID del que solo
  // cuenta en el propio objeto (armas y armaduras), cuando GGG lo indica.
  const LOCAL = /\s*\(Local\)$/i;
  function indexStats(stats) {
    return stats.flatMap((g) => {
      const byText = new Map();
      for (const [id, raw] of g.entries) {
        const text = raw.replace(LOCAL, '');
        const entry = byText.get(text) || { id, ids: [], local: null, text, kind: g.id, label: g.label, key: normalize(text.replace(/[#+%]/g, ' ')) };
        entry.ids.push(id);
        if (LOCAL.test(raw)) entry.local = id;
        byText.set(text, entry);
      }
      return [...byText.values()];
    });
  }

  // Entradas que contienen todas las palabras; primero las que empiezan igual y las más cortas.
  // Con `by`, los resultados salen agrupados por ese campo, en el orden de la lista original.
  function find(index, text, { limit = 60, by = null } = {}) {
    const wanted = normalize(text.replace(/[#+%]/g, ' '));
    if (!wanted) return [];
    const words = wanted.split(' ');
    const found = [];
    for (const e of index) {
      if (!words.every((w) => e.key.includes(w))) continue;
      const score = (e.key === wanted ? 0 : e.key.startsWith(wanted) ? 1000 : e.key.includes(wanted) ? 2000 : 3000) + e.key.length;
      found.push({ e, score });
    }
    found.sort((a, b) => a.score - b.score);
    if (!by) return found.slice(0, limit).map((f) => f.e);
    const order = [...new Set(index.map((e) => e[by]))];
    const best = new Map();
    for (const f of found) {
      const list = best.get(f.e[by]) || [];
      if (list.length < 12) list.push(f.e);
      best.set(f.e[by], list);
    }
    return order.flatMap((k) => best.get(k) || []).slice(0, limit);
  }

  // ---------- Lado del PC ----------
  // Lo que llega de la web se rehace con los campos conocidos antes de enviarlo a GGG.
  function cleanBody(body) {
    const q = body && body.query;
    if (!q || typeof q !== 'object' || Array.isArray(q)) throw new Error('Invalid search');
    const query = {};
    for (const key of ['status', 'name', 'type', 'term', 'stats', 'filters']) if (q[key] !== undefined) query[key] = q[key];
    if (query.stats !== undefined && !Array.isArray(query.stats)) throw new Error('Invalid search');
    const [key, dir] = Object.entries(body.sort || {})[0] || [];
    const sort = key && /^[\w.|]{1,80}$/.test(key) && ['asc', 'desc'].includes(dir) ? { [key]: dir } : { price: 'asc' };
    const out = { query, sort };
    if (JSON.stringify(out).length > MAX_BODY) throw new Error('Invalid search');
    return out;
  }

  // Más barato y mediana de los 10 primeros anuncios, en la divisa base si se puede.
  // La API ordena por precio ya normalizado, así que la mediana es el anuncio del medio.
  function summarize(listings, baseCurrency) {
    const priced = listings.slice(0, 10).filter((l) => l.price);
    if (!priced.length) return { cheapest: null, median: null };
    const pick = (l) => (l.priceBase != null
      ? { value: l.priceBase, currency: baseCurrency }
      : { value: l.price.amount, currency: l.price.currency });
    return { cheapest: pick(priced[0]), median: pick(priced[Math.floor((priced.length - 1) / 2)]) };
  }

  // Texto igual para dos consultas iguales, aunque los campos vengan en otro orden.
  function canonical(v) {
    if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
    if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
    return JSON.stringify(v) ?? 'null';
  }

  const api = {
    GROUP_TYPES, emptyForm, emptyGroup, toBody, siteLang, newRow, rowIds, fromItem, setExactBase, relax, canRelax, activeRows, cleanFilter,
    normalize, indexItems, indexStats, find, cleanBody, canonical, summarize,
  };
  if (isNode) module.exports = api;
  else (root.POE = root.POE || {}).market = api;
})(typeof window !== 'undefined' ? window : globalThis);

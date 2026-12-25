// Módulo compartido: se carga con require() en Node (pruebas) y con <script>
// en la ventana de Tauri (queda en window.POE.prices).
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && Boolean(module.exports);
  // Tipos de cambio de poe.ninja (POE2). Sirve para convertir los precios de los
  // anuncios a una sola divisa y para valorar objetos apilables (divisas, runas,
  // esencias...). Los IDs coinciden con los de la API de trade.

  const NINJA = 'https://poe.ninja/poe2/api/economy/exchange/current/overview';
  const TTL_MS = 30 * 60 * 1000;

  // "Currency" basta para convertir precios; el resto se carga al valorar apilables.
  const CATEGORIES = [
    'Currency', 'Fragments', 'Runes', 'Essences', 'SoulCores', 'Idols', 'UncutGems',
    'Expedition', 'Ritual', 'Delirium', 'Breach', 'Abyss', 'Forgemarks', 'Verisium',
  ];

  // GGG les cambió el ID en la 1.0.1 y poe.ninja puede seguir usando el de antes.
  const RENAMED = { 'crimson-copper': 'sanguar-resin', 'crimson-leather': 'sanguar-thread', 'crimson-silver': 'sanguar-oil' };

  class PriceBook {
    constructor({ userAgent, fetchImpl }) {
      this.userAgent = userAgent;
      this.fetch = fetchImpl || ((...args) => fetch(...args));
      this.leagues = new Map(); // liga -> {time, values: Map(id -> divinos), rates, categories:Set}
      this.pending = new Map();
    }

    async loadCategory(league, category) {
      const key = `${league}|${category}`;
      if (this.pending.has(key)) return this.pending.get(key);
      const promise = (async () => {
        const url = `${NINJA}?league=${encodeURIComponent(league)}&type=${encodeURIComponent(category)}`;
        const res = await this.fetch(url, { headers: { 'User-Agent': this.userAgent, Accept: 'application/json' } });
        if (!res.ok) throw new Error(`poe.ninja HTTP ${res.status}`);
        const body = await res.json();
        let entry = this.leagues.get(league);
        if (!entry || Date.now() - entry.time > TTL_MS) {
          entry = { time: Date.now(), values: new Map([['divine', 1]]), rates: { divine: 1 }, categories: new Set() };
          this.leagues.set(league, entry);
        }
        // core.primary es la divisa de referencia (divine); core.rates: cuántas de cada una vale 1 divine.
        if (body.core && body.core.rates) {
          for (const [id, rate] of Object.entries(body.core.rates)) {
            entry.rates[id] = rate;
            if (rate > 0) entry.values.set(id, 1 / rate);
          }
        }
        for (const line of body.lines || []) {
          if (!(line.primaryValue > 0)) continue;
          entry.values.set(line.id, line.primaryValue);
          const renamed = RENAMED[line.id];
          if (renamed && !entry.values.has(renamed)) entry.values.set(renamed, line.primaryValue);
        }
        entry.categories.add(category);
        return entry;
      })().finally(() => this.pending.delete(key));
      this.pending.set(key, promise);
      return promise;
    }

    async ensure(league, all = false) {
      const entry = this.leagues.get(league);
      const fresh = entry && Date.now() - entry.time < TTL_MS;
      const wanted = all ? CATEGORIES : ['Currency'];
      const missing = wanted.filter((c) => !fresh || !entry.categories.has(c));
      // Una categoría que falle no impide usar las demás.
      await Promise.allSettled(missing.map((c) => this.loadCategory(league, c)));
      if (!this.leagues.has(league)) throw new Error('poe.ninja no disponible');
      return this.leagues.get(league);
    }

    // Valor en divinos de 1 unidad de `id` (null si poe.ninja no lo tiene).
    divineValue(league, id) {
      const entry = this.leagues.get(league);
      return entry && entry.values.has(id) ? entry.values.get(id) : null;
    }

    // Valor en divinos de cada divisa de `ids`: con esto la interfaz convierte sin volver a preguntar.
    rates(league, ids) {
      return Object.fromEntries(ids.map((id) => [id, this.divineValue(league, id)]).filter(([, value]) => value > 0));
    }

    // Convierte `amount` de `from` a `to` (null si falta algún tipo de cambio).
    convert(league, amount, from, to) {
      if (from === to) return amount;
      const a = this.divineValue(league, from);
      const b = this.divineValue(league, to);
      if (a == null || b == null || b === 0) return null;
      return (amount * a) / b;
    }
  }

  // Como PriceBook.convert, pero con los valores que da PriceBook.rates.
  function convertWith(rates, value, from, to) {
    if (value == null) return null;
    if (from === to) return value;
    if (!rates || !(rates[from] > 0) || !(rates[to] > 0)) return null;
    return (value * rates[from]) / rates[to];
  }

  // Redondeo legible: 0.0123 -> 0.012, 12.345 -> 12.3, 1234.5 -> 1235
  function roundPrice(n) {
    if (n == null || !Number.isFinite(n)) return null;
    const abs = Math.abs(n);
    if (abs >= 100) return Math.round(n);
    if (abs >= 10) return Math.round(n * 10) / 10;
    if (abs >= 1) return Math.round(n * 100) / 100;
    return Number(n.toPrecision(2));
  }

  const api = { PriceBook, roundPrice, convertWith, CATEGORIES };
  if (isNode) module.exports = api;
  else (root.POE = root.POE || {}).prices = api;
})(typeof window !== 'undefined' ? window : globalThis);

'use strict';
/* global POE, I18N */
// Lógica de la app (antes en el proceso principal de Electron). Se ejecuta en la
// propia ventana y habla con la parte nativa en Rust (src-tauri) para lo que el
// navegador no puede hacer: portapapeles, atajo global, bandeja y posición.
// Expone window.overlay, la interfaz que usa app.js.

(function () {
  const T = window.__TAURI__;
  if (!T) return; // en el móvil (segunda pantalla) manda phone.js
  const { invoke } = T.core;
  const { listen } = T.event;
  const fsApi = T.fs;
  const AppData = fsApi.BaseDirectory.AppData;

  const { parseItem, cleanMarkup } = POE.parser;
  const { StatIndex, computePseudo, renderStat, modValue } = POE.stats;
  const { buildQuery, buildExchangeQuery, findSimilar, findPartial, categoryFor, resolveBaseType, defaultMin } = POE.query;
  const { TradeClient } = POE.trade;
  const { PriceBook, roundPrice } = POE.prices;
  const { compareVersions, isPending } = POE.changelog;
  const { History, toCSV } = POE.history;
  const { ImageBook, imageUrl } = POE.images;
  const { assignTiers } = POE.tiers;
  const { t, normalizeLang, LANGS } = I18N;

  const { cleanBody, canonical, summarize } = POE.market;

  const TOGGLE_HOTKEY = 'Alt+Shift+P';
  const MARKET_HOTKEY = 'Alt+Shift+Y';
  const DATA_TTL_MS = 6 * 60 * 60 * 1000; // objetos, atributos y filtros: cambian con los parches
  const SEARCH_CACHE_MS = 3 * 60 * 1000;
  const SIMILAR_MAX_WAIT = 11 * 1000; // al buscar parecidos se espera a que pase la ventana corta de GGG (10 s)
  const BASE_CURRENCIES = ['exalted', 'divine', 'chaos'];

  let info = { os: '', version: '0', smoke: false, smokeScript: false };
  let root = ''; // subcarpeta de datos ('smoke/' en la prueba de extremo a extremo)
  let client = null;
  let prices = null;
  let history = null;
  let images = null;
  let leagues = null;
  let currentItem = null;
  let lastItemText = null;
  let pinned = false;
  let dialogOpen = false;
  const handlers = { item: [], loading: [], error: [], image: [], update: [] };

  // ---------- Archivos (carpeta de datos de la app) ----------
  async function readFile(name) {
    try { return await fsApi.readTextFile(root + name, { baseDir: AppData }); } catch { return null; }
  }
  async function writeFile(name, text) {
    const dir = root.replace(/\/$/, '');
    await fsApi.mkdir(dir || '.', { baseDir: AppData, recursive: true }).catch(() => {});
    await fsApi.writeTextFile(root + name, text, { baseDir: AppData });
  }
  async function fileAge(name) {
    try {
      const s = await fsApi.stat(root + name, { baseDir: AppData });
      return s.mtime ? Date.now() - new Date(s.mtime).getTime() : Infinity;
    } catch { return Infinity; }
  }

  // ---------- Configuración ----------
  const DEFAULTS = {
    league: null,
    lang: 'en',
    contact: '',
    autoSearch: true,         // buscar nada más copiar el objeto
    focusOnShow: false,       // false: la ventana aparece sin quitar el foco al juego
    restoreClipboard: true,   // devolver al portapapeles lo que había antes del objeto
    position: 'cursor',       // 'cursor' | 'fixed' (última posición donde la dejaste)
    bounds: null,
    minMode: 'pct',           // 'pct' | 'tier' | 'exact'
    tradeType: 'any',         // 'any' | 'instant' (solo compra inmediata)
    baseCurrency: 'exalted',  // divisa principal de los precios
    extraCurrencies: [],      // otras divisas en las que se ven también
    autoUpdate: true,         // buscar versiones nuevas al abrir la app y cada 6 horas
    skipVersion: null,        // versión que pediste omitir en el aviso
    seenVersion: null,        // última versión de la que ya has visto las novedades
    remote: false,            // segunda pantalla: ver los objetos en el móvil por la red local
    remoteCode: null,         // código secreto de la dirección que abre el móvil
    remotePort: POE.remote.DEFAULT_PORT,
    marketOnly: true,         // con la web de mercado abierta, tampoco (el objeto se busca allí)
    phoneOnly: false,         // con un móvil conectado, no abrir la ventana del PC al copiar
    market: false,            // la web de mercado se ha abierto alguna vez: el servidor local arranca con la app
  };
  let config = { ...DEFAULTS };

  async function loadConfig() {
    config.lang = normalizeLang(navigator.language); // por defecto, el idioma del sistema
    const saved = await readFile('config.json');
    if (saved === null) config.seenVersion = info.version; // recién instalada: no hay novedades que contar
    try { config = { ...config, ...JSON.parse(saved || '{}') }; } catch { /* dañada: se empieza de cero */ }
    config.lang = normalizeLang(config.lang);
    checkCurrencies();
  }
  function checkCurrencies() {
    if (!BASE_CURRENCIES.includes(config.baseCurrency)) config.baseCurrency = DEFAULTS.baseCurrency;
    const extra = Array.isArray(config.extraCurrencies) ? config.extraCurrencies : [];
    config.extraCurrencies = BASE_CURRENCIES.filter((c) => c !== config.baseCurrency && extra.includes(c));
  }
  function saveConfig() {
    return writeFile('config.json', JSON.stringify(config, null, 2));
  }

  // Lo que necesita saber la parte nativa (ventana y portapapeles).
  function syncNative() {
    return invoke('set_prefs', {
      prefs: {
        focusOnShow: config.focusOnShow,
        positionFixed: config.position === 'fixed',
        bounds: config.bounds,
        restoreClipboard: config.restoreClipboard,
        hideOnBlur: !pinned && !dialogOpen,
        phoneOnly: Boolean(config.remote && config.phoneOnly),
        marketOnly: config.marketOnly !== false,
      },
    });
  }
  function syncTray() {
    return invoke('set_tray_labels', {
      show: t(config.lang, 'tray.show', { hotkey: TOGGLE_HOTKEY }),
      market: t(config.lang, 'tray.market', { hotkey: MARKET_HOTKEY }),
      quit: t(config.lang, 'tray.quit'),
      tooltip: t(config.lang, 'appTitle'),
    });
  }

  function userAgent() {
    const contact = config.contact ? ` (contact: ${config.contact})` : '';
    return `poe2-price-overlay/${info.version} ${info.os}${contact}`;
  }
  function makeClients() {
    // El fetch del plugin http de Tauri: sin CORS y con User-Agent propio.
    client = new TradeClient({ userAgent: userAgent(), fetchImpl: T.http.fetch });
    prices = new PriceBook({ userAgent: userAgent(), fetchImpl: T.http.fetch });
  }

  // Convierte errores de la API en mensajes en el idioma de la interfaz.
  function localizedError(err) {
    if (err && err.code) return new Error(t(config.lang, err.code, err.params));
    return new Error(t(config.lang, 'error.api', { message: err && err.message ? err.message : String(err) }));
  }

  function emit(kind, payload) {
    if (kind !== 'update') pushToPhones(kind, payload);
    for (const cb of handlers[kind]) cb(payload);
  }

  // ---------- Segunda pantalla y web de mercado ----------
  // El servidor está en Rust (src-tauri/src/remote.rs); aquí se decide qué se envía al móvil o a la
  // web y se atiende lo que piden (POE.remote.answer). Las búsquedas las hace siempre la app.
  const serving = () => config.remote || config.market;
  let remoteError = null;
  let pushing = Promise.resolve(); // de una en una, para que lleguen en orden
  function pushToPhones(kind, data) {
    if (serving()) pushing = pushing.then(() => invoke('remote_push', { kind, data })).catch(() => {});
  }

  async function syncRemote() {
    remoteError = null;
    if (!serving()) { await invoke('remote_stop'); return; }
    try {
      if (!config.remoteCode) config.remoteCode = POE.remote.newCode();
      const { port } = await invoke('remote_start', { code: config.remoteCode, port: config.remotePort, lan: config.remote });
      config.remotePort = port; // si el de siempre estaba ocupado, se queda con el nuevo
      await saveConfig();
      if (currentItem) pushToPhones('item', currentItem);
    } catch (err) {
      remoteError = String((err && err.message) || err);
    }
  }

  async function answerPhone({ id, method, args }) {
    let ok = true;
    let data;
    try { data = await POE.remote.answer(window.overlay, method, args, pushToPhones); } catch (err) {
      ok = false;
      data = err.message;
    }
    await invoke('remote_reply', { id, ok, data: data ?? null });
  }

  // Web de mercado: se abre en el navegador, servida solo en este equipo (o también en la red
  // local si la segunda pantalla está encendida).
  async function openMarket() {
    config.market = true;
    await syncRemote();
    if (remoteError) throw new Error(t(config.lang, 'market.openFailed', { error: remoteError }));
    return invoke('market_open');
  }
  // ¿Hay alguna pestaña abierta? Entonces lo que se copia se busca allí y no en la ventana.
  async function marketOpen() {
    if (!serving()) return false;
    try { return (await invoke('remote_info')).webs > 0; } catch { return false; }
  }

  const qrs = new Map(); // dirección -> código QR
  async function qrFor(url) {
    if (!qrs.has(url)) qrs.set(url, await invoke('remote_qr', { text: url }));
    return qrs.get(url);
  }

  // Estado para Ajustes: direcciones del PC en la red (la más probable, primero) y móviles conectados.
  async function remoteInfo() {
    if (!config.remote) return { on: false };
    if (remoteError) return { on: true, error: remoteError, phones: 0, links: [] };
    const { port, addresses, phones } = await invoke('remote_info');
    const links = [];
    for (const address of port ? addresses : []) {
      const url = POE.remote.phoneUrl(address, port, config.remoteCode);
      links.push({ address, url, qr: await qrFor(url) });
    }
    return { on: true, phones, links };
  }

  // Código nuevo: los móviles que tenían el anterior se quedan fuera.
  async function newRemoteCode() {
    config.remoteCode = POE.remote.newCode();
    qrs.clear();
    await syncRemote();
  }

  // ---------- Datos de la API por idioma (con caché en disco) ----------
  async function cached(lang, name, loader) {
    const file = `cache-${lang}-${name}.json`;
    if ((await fileAge(file)) < DATA_TTL_MS) {
      try { return JSON.parse(await readFile(file)); } catch { /* caché dañada: se descarga */ }
    }
    const result = await loader();
    await writeFile(file, JSON.stringify(result)).catch(() => {});
    return result;
  }

  async function loadData(lang) {
    const [stats, items, statics, filters] = await Promise.all([
      cached(lang, 'stats', () => client.stats(lang)),
      cached(lang, 'items', () => client.items(lang)),
      cached(lang, 'static', () => client.static(lang)),
      cached(lang, 'filters', () => client.filters(lang)),
    ]);
    const staticNames = {};          // id -> nombre (divisas, runas, esencias...)
    const staticImages = {};         // id -> imagen
    const staticByName = new Map();  // nombre en minúsculas -> id
    for (const group of statics) {
      for (const e of group.entries) {
        if (!e.id || !e.text) continue;
        staticNames[e.id] = e.text;
        staticImages[e.id] = imageUrl(e.image);
        staticByName.set(e.text.toLowerCase(), e.id);
      }
    }
    const categoryNames = {};
    for (const group of filters) {
      for (const f of group.filters || []) {
        if (f.id === 'category') for (const o of f.option.options) if (o.id) categoryNames[o.id] = o.text;
      }
    }
    return {
      raw: { stats, items, statics, filters }, // para la web de mercado
      statIndex: new StatIndex(stats),
      baseTypes: [...new Set(items.flatMap((g) => g.entries.map((e) => e.type)))],
      staticNames,
      staticImages,
      staticByName,
      categoryNames,
    };
  }

  // Si la app sigue abierta cuando caducan, se usan los que hay mientras se descargan los nuevos.
  const langData = new Map(); // idioma -> {time, promise}
  function dataFor(lang) {
    const kept = langData.get(lang);
    if (kept && Date.now() - kept.time < DATA_TTL_MS) return kept.promise;
    const entry = { time: Date.now(), promise: loadData(lang) };
    if (!kept) {
      langData.set(lang, entry);
      entry.promise.catch(() => langData.delete(lang)); // reintentar la próxima vez
      return entry.promise;
    }
    kept.time = entry.time; // que no se pidan dos veces
    entry.promise.then(() => langData.set(lang, entry), () => { kept.time = 0; });
    return kept.promise;
  }

  async function ensureLeagues() {
    if (leagues) return leagues;
    const all = await client.leagues();
    leagues = all.filter((l) => !l.realm || l.realm === 'poe2').map((l) => l.id);
    if (!config.league || !leagues.includes(config.league)) {
      config.league = leagues[0] || 'Standard';
      await saveConfig();
    }
    return leagues;
  }

  // Precios de poe.ninja: si fallan, la app sigue funcionando sin conversión.
  async function ensurePrices(all = false, league = config.league) {
    try { await prices.ensure(league, all); return true; } catch { return false; }
  }

  // Sin redondear: la interfaz redondea al mostrarlo, y así se puede volver a convertir a otra divisa.
  function toBase(amount, currency, league = config.league) {
    return prices.convert(league, amount, currency, config.baseCurrency);
  }

  // Valores para que la interfaz pase los precios a las divisas elegidas. also: otras divisas que
  // salen en los anuncios u ofertas que se envían.
  const ratesFor = (league = config.league, also = []) => prices.rates(league, [...new Set([...BASE_CURRENCIES, ...also])]);
  const priceCurrencies = (listings) => listings.filter((l) => l.price).map((l) => l.price.currency);

  // ---------- Objeto copiado ----------
  let itemCounter = 0;

  // relocalize: mismo objeto, solo cambia el idioma, la divisa o la liga.
  async function handleItemText(text, { relocalize = false } = {}) {
    const parsed = parseItem(text);
    if (!parsed) return;
    lastItemText = text;
    const uiLang = config.lang;
    if (!relocalize) emit('loading', { message: t(uiLang, 'status.reading') });
    try {
      const [gd, ud] = await Promise.all([dataFor(parsed.lang), dataFor(uiLang), ensureLeagues()]);
      const id = relocalize && currentItem ? currentItem.id : `${Date.now().toString(36)}-${itemCounter++}`;

      // Objetos apilables (divisas, runas, esencias...): mercado de cambio + poe.ninja.
      const staticId = gd.staticByName.get(String(parsed.typeLine || '').toLowerCase());
      if (staticId && (parsed.rarity === 'currency' || !parsed.name)) {
        await handleStackable(id, parsed, staticId, ud, relocalize);
        return;
      }

      const category = categoryFor(parsed.itemClass);
      const baseType = resolveBaseType(parsed, gd.baseTypes);
      // Tiers calculados por el valor (Ctrl+C normal no los trae). Los únicos no tienen tiers.
      const matched = gd.statIndex.matchItem(parsed, category);
      const mods = parsed.rarity === 'unique' ? matched : assignTiers(matched, category);

      // Texto en el idioma de la interfaz: si coincide con el del juego, la línea tal cual.
      const display = (m) => {
        if (!m.stat || uiLang === parsed.lang) return m.text;
        const tpl = ud.statIndex.byId.get(m.stat.id);
        return tpl ? renderStat(tpl, m.text, m.negate) : m.text;
      };

      currentItem = {
        kind: 'item',
        id,
        relocalize,
        lang: uiLang,
        gameLang: parsed.lang,
        currencyNames: ud.staticNames,
        baseCurrency: config.baseCurrency,
        extraCurrencies: config.extraCurrencies,
        minMode: config.minMode,
        tradeType: config.tradeType,
        autoSearch: config.autoSearch,
        time: Date.now(),
        marketOpen: config.marketOnly && await marketOpen(),
        item: {
          itemClass: parsed.itemClass,
          categoryLabel: (category && ud.categoryNames[category]) || parsed.itemClass,
          rarity: parsed.rarity,
          name: parsed.name,
          typeLine: parsed.typeLine,
          baseType,
          category,
          itemLevel: parsed.itemLevel,
          quality: parsed.quality,
          sockets: parsed.sockets,
          corrupted: parsed.corrupted,
          unidentified: parsed.unidentified,
          image: images.get(parsed.lang, { ...parsed, baseType }),
        },
        mods: mods.map((m, i) => ({
          key: `m${i}`,
          text: display(m),
          type: m.type,
          affix: m.affix || null,
          tier: m.tier || null,
          tierCount: m.tierCount || null,
          tierRange: m.tierRange || null,
          tierCalculated: Boolean(m.tierCalculated),
          tierAmbiguous: Boolean(m.tierAmbiguous),
          tierMerged: Boolean(m.tierMerged),
          tierOptions: m.tierOptions || null,
          modLevel: m.modLevel || null,
          hybrid: Boolean(m.hybrid),
          modName: m.modName || null,
          value: m.value,
          tierMin: m.tierMin ?? null,
          statId: m.stat ? m.stat.id : null,
          mins: {
            pct: defaultMin(m.value, 'pct'),
            tier: defaultMin(m.value, 'tier', m.tierMin),
            exact: defaultMin(m.value, 'exact'),
          },
        })),
        pseudo: computePseudo(mods, parsed.rarity).map((p, i) => ({
          key: `p${i}`,
          statId: p.id,
          text: renderStat(ud.statIndex.byId.get(p.id) || `${p.id} #`, String(p.value)),
          value: p.value,
          mins: p.exact
            ? { pct: p.value, tier: p.value, exact: p.value }
            : { pct: defaultMin(p.value, 'pct'), tier: defaultMin(p.value, 'pct'), exact: p.value },
        })),
      };
      if (!relocalize) {
        await history.upsert(id, {
          time: new Date().toISOString(),
          league: config.league,
          name: parsed.name || parsed.typeLine,
          base: baseType || '',
          category: currentItem.item.categoryLabel,
          rarity: parsed.rarity,
          cat: category,
          ilvl: parsed.itemLevel,
          image: currentItem.item.image,
        });
      }
      emit('item', currentItem);
    } catch (err) {
      emit('error', { message: t(uiLang, 'error.data', { message: localizedError(err).message }) });
    }
  }

  async function handleStackable(id, parsed, staticId, ud, relocalize) {
    const hasPrices = await ensurePrices(true);
    const divine = hasPrices ? prices.divineValue(config.league, staticId) : null;
    const unit = {};
    if (divine != null) for (const c of BASE_CURRENCIES) unit[c] = roundPrice(prices.convert(config.league, 1, staticId, c));
    const stack = parsed.stackSize || 1;
    const total = divine != null ? toBase(stack, staticId) : null;
    currentItem = {
      kind: 'stack',
      id,
      relocalize,
      lang: config.lang,
      gameLang: parsed.lang,
      currencyNames: ud.staticNames,
      baseCurrency: config.baseCurrency,
      extraCurrencies: config.extraCurrencies,
      autoSearch: config.autoSearch,
      time: Date.now(),
      item: {
        staticId,
        name: ud.staticNames[staticId] || parsed.typeLine,
        categoryLabel: parsed.itemClass,
        stackSize: parsed.stackSize,
        image: ud.staticImages[staticId],
      },
      ninja: divine != null ? { unit, total, rates: ratesFor() } : null,
    };
    if (!relocalize) {
      await history.upsert(id, {
        time: new Date().toISOString(),
        league: config.league,
        name: currentItem.item.name,
        base: '',
        category: parsed.itemClass,
        rarity: 'currency',
        cat: 'currency',
        image: currentItem.item.image,
        quantity: stack,
        listings: null,
        cheapest: unit[config.baseCurrency] ?? null,
        median: unit[config.baseCurrency] ?? null,
        currency: config.baseCurrency,
        rates: ratesFor(),
        source: 'poe.ninja',
      });
    }
    emit('item', currentItem);
  }

  // ---------- Búsqueda ----------
  // Línea de un anuncio, con su ID de stat ("stat.explicit.stat_123" -> "explicit.stat_123") y valor.
  function listingMod(type, m) {
    const text = cleanMarkup(m.description || m);
    return { type, text, statId: m.hash ? m.hash.replace(/^stat\./, '') : null, value: modValue(text) };
  }

  function simplifyListing(entry, statIndex, { full, league }) {
    const { listing, item } = entry;
    const price = listing.price || null;
    return {
      id: entry.id,
      price: price && { amount: price.amount, currency: price.currency },
      priceBase: price ? toBase(price.amount, price.currency, league) : null,
      indexed: listing.indexed,
      account: listing.account && listing.account.name,
      name: item.name,
      typeLine: item.typeLine,
      ilvl: item.ilvl,
      image: imageUrl(item.icon),
      corrupted: Boolean(item.corrupted),
      mods: [
        ...(item.enchantMods || []).map((m) => listingMod('enchant', m)),
        ...(item.implicitMods || []).map((m) => listingMod('implicit', m)),
        ...(item.runeMods || []).map((m) => listingMod('rune', m)),
        ...statIndex.uncross(item.explicitMods || []).map((m) => ({
          ...listingMod(full && m.domain ? m.domain : 'explicit', m),
          // Tier de cada afijo de la línea ("P2", o "P7+S2" si el juego suma dos afijos en ella).
          tier: m.mods && m.mods.length ? m.mods.map((x) => x.tier).filter(Boolean).join('+') || null : null,
        })),
        ...(item.desecratedMods || []).map((m) => listingMod('desecrated', m)),
        ...(item.fracturedMods || []).map((m) => listingMod('fractured', m)),
        ...(item.craftedMods || []).map((m) => listingMod('crafted', m)),
      ],
      ...(full ? listingDetails(entry) : {}),
    };
  }

  // Lo que añade la web de mercado: propiedades, requisitos y datos del vendedor.
  function listingDetails({ listing, item }) {
    const line = (p) => ({ name: cleanMarkup(p.name || ''), values: (p.values || []).map((v) => cleanMarkup(String(v[0]))), mode: p.displayMode || 0 });
    const account = listing.account || {};
    const extended = item.extended || {};
    const stat = (n) => (Number.isFinite(n) && n > 0 ? Math.round(n * 10) / 10 : null);
    return {
      rarity: String(item.rarity || 'Normal').toLowerCase(),
      baseType: item.baseType,
      quantity: item.stackSize || null,
      props: (item.properties || []).map(line),
      requirements: (item.requirements || []).map(line),
      skills: (item.grantedSkills || []).map(line),
      sockets: (item.sockets || []).length,
      unidentified: item.identified === false,
      flags: ['mirrored', 'sanctified', 'fractured', 'desecrated'].filter((f) => item[f]),
      dps: { total: stat(extended.dps), physical: stat(extended.pdps), elemental: stat(extended.edps) },
      instant: listing.fee != null, // con tarifa en oro: compra inmediata; sin ella, en persona
      fee: listing.fee ?? null,
      online: account.online ? account.online.status || 'online' : null,
      character: account.lastCharacterName || null,
      whisper: listing.fee == null ? listing.whisper || null : null,
    };
  }

  // Caché de anuncios (por idioma) y de búsquedas idénticas: no gasta peticiones.
  const listingCache = new Map();
  const searchCache = new Map();

  // full: con los datos que añade la web de mercado. league: la de los tipos de cambio.
  async function fetchAll(hashes, queryId, { full = false, league = config.league } = {}) {
    const missing = hashes.filter((h) => !listingCache.has(`${config.lang}:${h}`));
    for (let i = 0; i < missing.length; i += 10) {
      const got = await client.fetchListings(config.lang, missing.slice(i, i + 10), queryId);
      for (const entry of got) listingCache.set(`${config.lang}:${entry.id}`, entry);
      learnImages(config.lang, got);
    }
    if (listingCache.size > 2000) listingCache.clear();
    const { statIndex } = await dataFor(config.lang);
    return hashes.map((h) => listingCache.get(`${config.lang}:${h}`)).filter(Boolean).map((e) => simplifyListing(e, statIndex, { full, league }));
  }

  const budget = () => client.limiter.budget('search');

  // ---------- Imagen del objeto copiado ----------
  const learnImages = (lang, entries) => images.learn(lang, entries.map((e) => e.item)).catch(() => {});

  // Al buscar por categoría puede no salir ningún anuncio de la misma base. Entonces se pide uno:
  // una sola vez por base (queda guardada) y solo si sobran búsquedas para el usuario.
  const IMAGE_MIN_BUDGET = 3;
  const imageAsked = new Set();
  async function findImage(target) {
    const { item, gameLang } = target;
    if (item.image) return;
    let image = images.get(gameLang, item);
    if (!image && item.baseType && budget() >= IMAGE_MIN_BUDGET) {
      const body = buildQuery({ item, useBase: true, buyableOnly: false, stats: [] });
      const key = `${gameLang}|${canonical(body)}`;
      if (imageAsked.has(key)) return;
      imageAsked.add(key);
      const res = await client.search(gameLang, config.league, body, { maxWait: 0 });
      if (!res.result.length) return;
      await learnImages(gameLang, await client.fetchListings(gameLang, res.result.slice(0, 1), res.id));
      image = images.get(gameLang, item);
    }
    if (!image) return;
    item.image = image;
    const entry = history.list().find((e) => e.id === target.id);
    if (entry) { entry.image = image; await history.save(); } // sin cambiar el orden
    // Al cambiar de idioma o divisa el objeto se rehace con el mismo id.
    if (!currentItem || currentItem.id !== target.id) return;
    currentItem.item.image = image;
    emit('image', { id: target.id, image });
  }
  // Es un adorno: si falla (límite, red), se queda la silueta.
  const showImage = (target) => { findImage(target).catch(() => {}); };

  // Búsqueda en GGG con caché de 3 minutos. Las idénticas que coinciden en el tiempo (ventana, móvil
  // y web) se envían una sola vez. Devuelve {res, cached}.
  const sending = new Map();
  let sentSearches = 0; // peticiones de búsqueda enviadas a GGG (para las pruebas)
  async function cachedSearch(lang, league, body, options) {
    const { name, type, term } = body.query;
    // Sin nombres de objeto da igual en qué web se busque.
    const key = `${league}|${name || type || term ? lang : ''}|${canonical(body)}`;
    const hit = searchCache.get(key);
    if (hit && Date.now() - hit.time < SEARCH_CACHE_MS) return { res: hit.res, cached: true };
    if (!sending.has(key)) {
      sentSearches++;
      sending.set(key, client.search(lang, league, body, options)
        .then((res) => { searchCache.set(key, { time: Date.now(), res }); return res; })
        .finally(() => sending.delete(key)));
    }
    return { res: await sending.get(key), cached: false };
  }

  // Anota el precio encontrado en la entrada del historial del objeto.
  function recordSearch(id, { league, total, summary, modsUsed, similar }) {
    return history.upsert(id, {
      time: new Date().toISOString(),
      league,
      listings: total,
      cheapest: summary.cheapest && summary.cheapest.value,
      median: summary.median && summary.median.value,
      currency: summary.median && summary.median.currency,
      rates: ratesFor(league),
      modsUsed,
      similar,
      source: 'trade',
    });
  }

  // El PC y el móvil buscan a la vez al copiar un objeto: la misma búsqueda se hace una sola vez.
  const searches = new Map();
  function search(spec, onProgress = () => {}) {
    // Se compara la consulta final: lo que llega del móvil trae los campos en otro orden.
    const body = currentItem && currentItem.kind === 'item' ? buildQuery({ ...spec, item: currentItem.item }) : null;
    const key = JSON.stringify([currentItem && currentItem.id, config.lang, config.league, config.baseCurrency, body]);
    let running = searches.get(key);
    if (running) {
      running.listeners.push(onProgress);
      if (running.phase) onProgress(running.phase);
      return running.promise;
    }
    running = { listeners: [onProgress], phase: null };
    running.promise = runSearch(spec, (phase) => {
      running.phase = phase;
      for (const cb of running.listeners) cb(phase);
    }).finally(() => searches.delete(key));
    searches.set(key, running);
    return running.promise;
  }

  // onProgress('similar') avisa de que no hay anuncios y se están buscando parecidos.
  async function runSearch(spec, onProgress) {
    const target = currentItem;
    if (!target || target.kind !== 'item') throw new Error(t(config.lang, 'error.noItem'));
    const { league } = config;
    let fromCache = true; // solo si ninguna de las peticiones ha gastado una búsqueda
    const run = async (partial, options) => {
      // Se ha copiado otro objeto entretanto: no se gastan más peticiones en este.
      if (!currentItem || currentItem.id !== target.id) throw new Error('cancelled');
      const { res, cached } = await cachedSearch(target.gameLang, league, buildQuery({ ...partial, item: target.item }), options);
      if (!cached) fromCache = false;
      return res;
    };
    try {
      let res = await run(spec);
      let similar = null;
      if (!res.total) {
        onProgress('similar');
        try {
          const found = await findSimilar({ ...spec, item: target.item }, (s) => run(s, { maxWait: SIMILAR_MAX_WAIT }));
          if (found) {
            res = found.res;
            similar = { kind: found.kind, need: found.need, of: found.of };
          }
        } catch (err) {
          if (err.code !== 'error.rateLimit') throw err;
          similar = { kind: 'limited', seconds: err.params.seconds };
        }
      }
      await ensurePrices(false, league);
      const listings = res.result.length ? await fetchAll(res.result.slice(0, 10), res.id, { league }) : [];
      const summary = summarize(listings, config.baseCurrency);
      const approximate = Boolean(similar && similar.kind !== 'limited');
      await recordSearch(target.id, { league, total: res.total, summary, modsUsed: approximate ? similar.need : spec.stats.length, similar: approximate });
      showImage(target);
      return {
        queryId: res.id,
        total: res.total,
        hashes: res.result,
        listings,
        summary,
        rates: ratesFor(league, priceCurrencies(listings)),
        similar,
        fromCache,
        budget: budget(),
        url: client.webUrl(config.lang, league, res.id),
      };
    } catch (err) {
      throw localizedError(err);
    }
  }

  // Anuncios ya encontrados, en el idioma actual (para "ver más" y al cambiar de idioma).
  async function listings({ queryId, hashes }) {
    try {
      await ensurePrices();
      const found = await fetchAll(hashes, queryId);
      return { listings: found, rates: ratesFor(config.league, priceCurrencies(found)), url: client.webUrl(config.lang, config.league, queryId) };
    } catch (err) {
      throw localizedError(err);
    }
  }

  // ---------- Web de mercado ----------
  // Lo que necesita el formulario: filtros, objetos, atributos y divisas de GGG, en el idioma de la app.
  async function marketData() {
    try {
      const [{ raw }] = await Promise.all([dataFor(config.lang), ensureLeagues()]);
      return {
        lang: config.lang,
        league: config.league,
        leagues,
        baseCurrency: config.baseCurrency,
        extraCurrencies: config.extraCurrencies,
        currencies: BASE_CURRENCIES,
        filters: raw.filters,
        items: raw.items,
        stats: raw.stats.map((g) => ({ id: g.id, label: g.label, entries: g.entries.map((e) => [e.id, e.text]) })),
        statics: raw.statics.map((g) => ({ id: g.id, label: g.label, entries: g.entries.filter((e) => e.id && e.text).map((e) => [e.id, e.text, imageUrl(e.image)]) }))
          .filter((g) => g.label && g.entries.length),
        budget: budget(),
      };
    } catch (err) {
      throw new Error(t(config.lang, 'error.data', { message: localizedError(err).message }));
    }
  }

  const marketLeague = (league) => (leagues && leagues.includes(league) ? league : config.league);
  const marketLang = (lang) => (lang in LANGS ? lang : config.lang);

  // body: consulta de la API de trade (src/market.js). similar: si no hay ninguno con todos los
  // atributos, buscar los que tienen casi todos. itemId: objeto copiado, para el historial.
  async function marketSearch({ body, league: wanted, lang, similar: wantSimilar, itemId }, onProgress = () => {}) {
    try {
      const clean = cleanBody(body);
      await ensureLeagues();
      const league = marketLeague(wanted);
      let fromCache = true;
      const run = async (b, options) => {
        const { res, cached } = await cachedSearch(marketLang(lang), league, b, options);
        if (!cached) fromCache = false;
        return res;
      };
      let res = await run(clean);
      let similar = null;
      const [group, ...others] = clean.query.stats || [];
      const of = group && group.type === 'and' && !others.length ? (group.filters || []).length : 0;
      if (!res.total && wantSimilar && of > 1) {
        onProgress('similar');
        const atLeast = (need) => ({ ...clean, query: { ...clean.query, stats: [{ ...group, type: 'count', value: { min: need } }] } });
        try {
          const found = await findPartial(of, (need) => run(atLeast(need), { maxWait: SIMILAR_MAX_WAIT }));
          if (found) {
            res = found.res;
            similar = { kind: 'partial', need: found.need, of };
          }
        } catch (err) {
          if (err.code !== 'error.rateLimit') throw err;
          similar = { kind: 'limited', seconds: err.params.seconds };
        }
      }
      await ensurePrices(false, league);
      const found = res.result.length ? await fetchAll(res.result.slice(0, 10), res.id, { full: true, league }) : [];
      // Solo ordenando por precio los primeros anuncios son los más baratos.
      const summary = clean.sort.price === 'asc' ? summarize(found, config.baseCurrency) : { cheapest: null, median: null };
      if (summary.median && currentItem && currentItem.kind === 'item' && currentItem.id === itemId) {
        const approximate = Boolean(similar && similar.kind === 'partial');
        await recordSearch(itemId, { league, total: res.total, summary, modsUsed: approximate ? similar.need : of, similar: approximate });
      }
      if (currentItem && currentItem.kind === 'item' && currentItem.id === itemId) showImage(currentItem);
      return {
        queryId: res.id, league, total: res.total, hashes: res.result, listings: found, summary, rates: ratesFor(league, priceCurrencies(found)), similar, fromCache,
        budget: budget(), url: client.webUrl(config.lang, league, res.id),
      };
    } catch (err) {
      throw localizedError(err);
    }
  }

  async function marketListings({ queryId, hashes, league: wanted }) {
    try {
      const league = marketLeague(wanted);
      const ids = (Array.isArray(hashes) ? hashes : []).filter((h) => /^[0-9a-f]{64}$/.test(h)).slice(0, 10);
      await ensurePrices(false, league);
      const found = ids.length ? await fetchAll(ids, String(queryId), { full: true, league }) : [];
      return { listings: found, rates: ratesFor(league, priceCurrencies(found)) };
    } catch (err) {
      throw localizedError(err);
    }
  }

  // Cambio a granel entre dos listas de divisas u objetos apilables.
  async function marketExchange({ want, have, minimum, league: wanted }) {
    try {
      const { staticNames } = await dataFor(config.lang);
      await ensureLeagues();
      const league = marketLeague(wanted);
      const known = (list) => (Array.isArray(list) ? list : []).filter((id) => Object.hasOwn(staticNames, id)).slice(0, 20);
      const [wants, haves] = [known(want), known(have)];
      if (!wants.length || !haves.length) throw Object.assign(new Error('nothing to exchange'), { code: 'market.exchangeEmpty' });
      await ensurePrices(true, league);
      const res = await client.exchange(config.lang, league, buildExchangeQuery(wants, haves, { minimum: Math.max(0, Math.floor(Number(minimum))) || undefined }));
      return {
        total: res.total,
        offers: exchangeOffers(res, league).slice(0, 50),
        // Lo que vale en poe.ninja una unidad de cada cosa que quieres, en la divisa base.
        ninja: wants.map((id) => ({ id, value: toBase(1, id, league), currency: config.baseCurrency })).filter((n) => n.value != null),
        rates: ratesFor(league, haves),
        url: exchangeUrl(league, res.id),
      };
    } catch (err) {
      throw localizedError(err);
    }
  }

  const exchangeUrl = (league, id) => `${client.site(config.lang)}/trade2/exchange/poe2/${encodeURIComponent(league)}/${id}`;

  // Ofertas de la respuesta de GGG, de la más barata a la más cara.
  function exchangeOffers(res, league) {
    const offers = [];
    for (const { listing } of Object.values(res.result || {})) {
      if (!listing) continue;
      const account = listing.account || {};
      for (const o of listing.offers || []) {
        const per = o.exchange.amount / o.item.amount;
        // Mensaje para el vendedor, ya con las cantidades: «… {0} … {1} …»
        const part = (side) => String(side.whisper || '').replace('{0}', side.amount);
        offers.push({
          per,
          currency: o.exchange.currency,
          perBase: toBase(per, o.exchange.currency, league),
          stock: o.item.stock,
          account: account.name,
          indexed: listing.indexed,
          get: { id: o.item.currency, amount: o.item.amount },
          pay: { id: o.exchange.currency, amount: o.exchange.amount },
          online: account.online ? account.online.status || 'online' : null,
          whisper: listing.whisper ? listing.whisper.replace('{0}', part(o.item)).replace('{1}', part(o.exchange)) : null,
        });
      }
    }
    return offers.sort((a, b) => (a.perBase ?? Infinity) - (b.perBase ?? Infinity));
  }

  // Ofertas del mercado de cambio para el objeto apilable actual.
  async function exchange() {
    if (!currentItem || currentItem.kind !== 'stack') throw new Error(t(config.lang, 'error.noItem'));
    try {
      const want = currentItem.item.staticId;
      const have = BASE_CURRENCIES.filter((c) => c !== want);
      const res = await client.exchange(config.lang, config.league, buildExchangeQuery(want, have));
      await ensurePrices();
      return { total: res.total, offers: exchangeOffers(res, config.league).slice(0, 20), rates: ratesFor(), url: exchangeUrl(config.league, res.id) };
    } catch (err) {
      throw localizedError(err);
    }
  }

  // ---------- Historial ----------
  function historyColumns() {
    const L = (k) => t(config.lang, k);
    return [
      { key: 'time', label: L('history.date') },
      { key: 'name', label: L('history.item') },
      { key: 'base', label: L('history.base') },
      { key: 'category', label: L('history.category') },
      { key: 'league', label: L('settings.league') },
      { key: 'listings', label: L('compare.listings') },
      { key: 'cheapest', label: L('compare.cheapest') },
      { key: 'median', label: L('history.median') },
      { key: 'currency', label: L('history.currency') },
      { key: 'modsUsed', label: L('history.modsUsed') },
      { key: 'similar', label: L('history.similar') },
      { key: 'source', label: L('history.source') },
    ];
  }

  async function exportHistory() {
    dialogOpen = true; // el diálogo quita el foco: que no se oculte la ventana
    await syncNative();
    try {
      const docs = await T.path.documentDir().catch(() => null);
      const name = `poe2-${t(config.lang, 'history.file')}.csv`;
      const filePath = await T.dialog.save({
        defaultPath: docs ? await T.path.join(docs, name) : name,
        filters: [{ name: 'CSV', extensions: ['csv'] }],
      });
      if (!filePath) return null;
      const rows = history.list().map((e) => ({ ...e, cheapest: roundPrice(e.cheapest), median: roundPrice(e.median) }));
      await fsApi.writeTextFile(filePath, toCSV(rows, historyColumns()));
      return filePath;
    } finally {
      dialogOpen = false;
      await syncNative();
    }
  }

  // ---------- Ajustes ----------
  async function getConfig() {
    try { await ensureLeagues(); } catch { /* se muestra sin ligas */ }
    let names = {};
    try { names = (await dataFor(config.lang)).staticNames; } catch { /* sin nombres */ }
    return {
      ...config,
      leagues: leagues || [],
      hotkey: TOGGLE_HOTKEY,
      marketHotkey: MARKET_HOTKEY,
      version: info.version,
      langs: Object.entries(LANGS).map(([id, l]) => ({ id, label: l.label })),
      currencies: BASE_CURRENCIES.map((id) => ({ id, label: names[id] || id })),
      budget: budget(),
    };
  }

  async function setConfig(patch) {
    const allowed = Object.fromEntries(Object.entries(patch || {}).filter(([k]) => k in DEFAULTS && k !== 'bounds'));
    const before = { ...config };
    config = { ...config, ...allowed, lang: normalizeLang(allowed.lang || config.lang) };
    // Si la nueva divisa principal ya se veía como adicional, se cambian el sitio.
    if (allowed.baseCurrency && !allowed.extraCurrencies && before.extraCurrencies.includes(allowed.baseCurrency)) {
      config.extraCurrencies = [...before.extraCurrencies, before.baseCurrency];
    }
    checkCurrencies();
    await saveConfig();
    if (allowed.contact !== undefined && allowed.contact !== before.contact) makeClients();
    if (config.lang !== before.lang) syncTray();
    await syncNative();
    if (config.remote !== before.remote) await syncRemote();
    // Cambios que alteran lo que se muestra: se rehace el objeto actual sin buscar de nuevo.
    const relocalize = config.lang !== before.lang || config.baseCurrency !== before.baseCurrency
      || String(config.extraCurrencies) !== String(before.extraCurrencies) || config.league !== before.league;
    if (relocalize) {
      const { lang, league, baseCurrency, extraCurrencies } = config;
      pushToPhones('config', { lang, league, baseCurrency, extraCurrencies });
    }
    if (relocalize && lastItemText) handleItemText(lastItemText, { relocalize: true });
    return config;
  }

  // ---------- Actualizaciones ----------
  // El plugin de Tauri lee latest.json de la última release de GitHub (plugins.updater en
  // tauri.conf.json), comprueba la firma del instalador con la clave pública, lo instala y la
  // app se reinicia. Los ajustes y el historial no se tocan.
  const REPO = 'pablocloud/poe2-price-overlay'; // npm run set-repo -- dueño/repositorio
  const RELEASES_URL = `https://github.com/${REPO}/releases/latest`;
  const DONATE_URL = 'https://www.paypal.com/paypalme/PabloVerdugo168'; // también en capabilities/default.json
  const UPDATE_FIRST_CHECK = 10 * 1000;     // poco después de abrir la app
  const UPDATE_EVERY = 6 * 60 * 60 * 1000;  // y cada 6 horas
  let pendingUpdate = null;

  async function checkUpdate() {
    const update = await T.updater.check({ timeout: 20000 });
    pendingUpdate = update || null;
    if (!update) return null;
    return { version: update.version, current: update.currentVersion, notes: (update.body || '').trim() };
  }

  async function autoCheckUpdate() {
    if (!config.autoUpdate || info.smokeScript) return;
    try {
      const update = await checkUpdate();
      if (update && update.version !== config.skipVersion) emit('update', update);
    } catch { /* sin red o sin release publicada: se vuelve a intentar en la próxima */ }
  }

  // onProgress(fracción 0–1, o null si no se sabe el tamaño; 'installing' al terminar la descarga).
  async function installUpdate(onProgress = () => {}) {
    if (!pendingUpdate) throw new Error('No update to install');
    let total = 0;
    let done = 0;
    await pendingUpdate.downloadAndInstall((ev) => {
      if (ev.event === 'Started') total = ev.data.contentLength || 0;
      else if (ev.event === 'Progress') {
        done += ev.data.chunkLength;
        onProgress(total ? Math.min(1, done / total) : null);
      } else if (ev.event === 'Finished') onProgress('installing');
    });
    // En Windows el instalador ya ha cerrado la app y la abre al acabar; en macOS y Linux se reinicia aquí.
    await T.process.relaunch();
  }

  // Novedades de esta versión. pending: es la primera vez que se abre después de actualizarse.
  const whatsNew = () => ({ version: info.version, from: config.seenVersion, pending: isPending(info.version, config.seenVersion) });

  // ---------- Arranque ----------
  let saveBoundsTimer = null;
  async function start() {
    info = await invoke('app_info');
    if (info.smoke) root = 'smoke/'; // modo prueba: carpeta de datos propia
    if (info.smokeScript) {
      // Prueba de extremo a extremo: carpeta limpia e interfaz en español. Si acaba de actualizarse
      // (scripts/test-update.sh) se conserva, para que salgan las novedades.
      let seen = null;
      try { seen = JSON.parse(await readFile('config.json')).seenVersion; } catch { /* sin carpeta */ }
      if (info.smokeMode !== 'update' || !seen || compareVersions(seen, info.version) >= 0) {
        await fsApi.remove('smoke', { baseDir: AppData, recursive: true }).catch(() => {});
        await writeFile('config.json', JSON.stringify({ lang: 'es', autoSearch: true, seenVersion: info.version }));
      }
    }
    await loadConfig();
    makeClients();
    history = await new History({ read: () => readFile('history.json'), write: (text) => writeFile('history.json', text) }).load();
    images = await new ImageBook({ read: () => readFile('images.json'), write: (text) => writeFile('images.json', text) }).load();
    await syncNative();
    await syncTray();

    // Rust avisa cuando se copia un objeto (ya ha mostrado la ventana) y cuando
    // la mueves o la cambias de tamaño (se guarda medio segundo después).
    await listen('item-copied', (e) => handleItemText(e.payload));
    await listen('remote-call', (e) => answerPhone(e.payload));
    // Alt+Shift+Y o la bandeja
    await listen('open-market', () => openMarket().catch((err) => emit('error', { message: err.message })));
    await syncRemote();
    await listen('bounds-changed', (e) => {
      config.bounds = e.payload;
      clearTimeout(saveBoundsTimer);
      saveBoundsTimer = setTimeout(saveConfig, 500);
    });

    // Precarga: ligas, datos del idioma de la interfaz y precios.
    ensureLeagues().then(() => ensurePrices()).catch(() => {});
    dataFor(config.lang).catch(() => {});

    setTimeout(autoCheckUpdate, UPDATE_FIRST_CHECK);
    setInterval(autoCheckUpdate, UPDATE_EVERY);
  }
  const ready = start();

  window.overlay = {
    ready,
    onItem: (cb) => handlers.item.push(cb),
    onLoading: (cb) => handlers.loading.push(cb),
    onError: (cb) => handlers.error.push(cb),
    onImage: (cb) => handlers.image.push(cb),
    onUpdate: (cb) => handlers.update.push(cb),
    checkUpdate: async () => { await ready; return checkUpdate(); },
    whatsNew: async () => { await ready; return whatsNew(); },
    show: () => invoke('open_overlay'),
    installUpdate: async (onProgress) => { await ready; return installUpdate(onProgress); },
    openReleases: () => T.opener.openUrl(RELEASES_URL),
    openDonate: () => T.opener.openUrl(DONATE_URL),
    copyText: (text) => invoke('copy_text', { text }),
    search: async (spec, onProgress) => { await ready; return search(spec, onProgress); },
    listings: async (args) => { await ready; return listings(args); },
    exchange: async () => { await ready; return exchange(); },
    getHistory: async () => { await ready; return history.list(); },
    clearHistory: async () => { await ready; await history.clear(); return []; },
    exportHistory: async () => { await ready; return exportHistory(); },
    getConfig: async () => { await ready; return getConfig(); },
    setConfig: async (patch) => { await ready; return setConfig(patch); },
    remoteInfo: async () => { await ready; return remoteInfo(); },
    newRemoteCode: async () => { await ready; return newRemoteCode(); },
    openMarket: async () => { await ready; return openMarket(); },
    marketData: async () => { await ready; return marketData(); },
    marketSearch: async (request, onProgress) => { await ready; return marketSearch(request, onProgress); },
    marketListings: async (request) => { await ready; return marketListings(request); },
    marketExchange: async (request) => { await ready; return marketExchange(request); },
    hide: () => invoke('hide_overlay'),
    pin: (value) => { pinned = Boolean(value); syncNative(); },
    quit: () => invoke('quit_app'),
    openUrl: (url) => {
      if (typeof url === 'string' && /^https:\/\/(www|es)\.pathofexile\.com\/trade2\//.test(url)) T.opener.openUrl(url);
    },
    // Para la prueba de extremo a extremo (smoke.js).
    _handleItemText: async (text) => { await ready; return handleItemText(text); },
    _info: () => info,
    _sentSearches: () => sentSearches,
    _dataRoot: () => root,
  };
}());

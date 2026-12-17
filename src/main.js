'use strict';
const path = require('node:path');
const fs = require('node:fs');
const {
  app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, screen, shell, Tray, Menu, nativeImage,
} = require('electron');

const { parseItem, looksLikeItem, cleanMarkup } = require('./parser');
const { StatIndex, computePseudo, renderStat } = require('./stats');
const { buildQuery, buildExchangeQuery, categoryFor, resolveBaseType, defaultMin } = require('./query');
const { TradeClient } = require('./trade');
const { PriceBook, roundPrice } = require('./prices');
const { History, toCSV } = require('./history');
const { pngIcon } = require('./icon');
const { t, normalizeLang, LANGS } = require('./i18n');

const VERSION = require('../package.json').version;
const TOGGLE_HOTKEY = 'Alt+Shift+P';
const CLIPBOARD_POLL_MS = 250;
const DATA_TTL_MS = 24 * 60 * 60 * 1000;
const SEARCH_CACHE_MS = 3 * 60 * 1000;
const BASE_CURRENCIES = ['exalted', 'divine', 'chaos'];

let win = null;
let tray = null;
let pinned = false;
let hadFocus = false;      // la ventana se ocultará al perder el foco solo si llegó a tenerlo
let suppressBlur = false;  // p. ej. mientras está abierto el diálogo de guardar
let client = null;
let prices = null;
let history = null;
let leagues = null;
let currentItem = null;
let lastItemText = null;

// ---------- Configuración ----------
const configPath = () => path.join(app.getPath('userData'), 'config.json');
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
  baseCurrency: 'exalted',
};
let config = { ...DEFAULTS };

function loadConfig() {
  config.lang = normalizeLang(app.getLocale()); // por defecto, el idioma del sistema
  try { config = { ...config, ...JSON.parse(fs.readFileSync(configPath(), 'utf8')) }; } catch { /* primera vez */ }
  config.lang = normalizeLang(config.lang);
  if (!BASE_CURRENCIES.includes(config.baseCurrency)) config.baseCurrency = DEFAULTS.baseCurrency;
}
function saveConfig() {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2));
}

function userAgent() {
  const contact = config.contact ? ` (contact: ${config.contact})` : '';
  return `poe2-price-overlay/${VERSION} ${process.platform}${contact}`;
}
function makeClients() {
  client = new TradeClient({ userAgent: userAgent() });
  prices = new PriceBook({ userAgent: userAgent() });
}

// Convierte errores de la API en mensajes en el idioma de la interfaz.
function localizedError(err) {
  if (err && err.code) return new Error(t(config.lang, err.code, err.params));
  return new Error(t(config.lang, 'error.api', { message: err && err.message ? err.message : String(err) }));
}

// ---------- Datos de la API por idioma (con caché en disco de 24 h) ----------
async function cached(lang, name, loader) {
  const file = path.join(app.getPath('userData'), `cache-${lang}-${name}.json`);
  try {
    const stat = fs.statSync(file);
    if (Date.now() - stat.mtimeMs < DATA_TTL_MS) return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch { /* sin caché */ }
  const result = await loader();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(result));
  return result;
}

const langData = new Map(); // idioma -> Promise<datos>
function dataFor(lang) {
  if (!langData.has(lang)) {
    const promise = (async () => {
      const [stats, items, statics, filters] = await Promise.all([
        cached(lang, 'stats', () => client.stats(lang)),
        cached(lang, 'items', () => client.items(lang)),
        cached(lang, 'static', () => client.static(lang)),
        cached(lang, 'filters', () => client.filters(lang)),
      ]);
      const staticNames = {};      // id -> nombre (divisas, runas, esencias...)
      const staticByName = new Map(); // nombre en minúsculas -> id
      for (const group of statics) {
        for (const e of group.entries) {
          if (!e.id || !e.text) continue;
          staticNames[e.id] = e.text;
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
        statIndex: new StatIndex(stats),
        baseTypes: [...new Set(items.flatMap((g) => g.entries.map((e) => e.type)))],
        staticNames,
        staticByName,
        categoryNames,
      };
    })();
    promise.catch(() => langData.delete(lang)); // reintentar la próxima vez
    langData.set(lang, promise);
  }
  return langData.get(lang);
}

async function ensureLeagues() {
  if (leagues) return leagues;
  const all = await client.leagues();
  leagues = all.filter((l) => !l.realm || l.realm === 'poe2').map((l) => l.id);
  if (!config.league || !leagues.includes(config.league)) {
    config.league = leagues[0] || 'Standard';
    saveConfig();
  }
  return leagues;
}

// Precios de poe.ninja: si fallan, la app sigue funcionando sin conversión.
async function ensurePrices(all = false) {
  try { await prices.ensure(config.league, all); return true; } catch { return false; }
}

function toBase(amount, currency) {
  return roundPrice(prices.convert(config.league, amount, currency, config.baseCurrency));
}

// ---------- Objeto copiado ----------
let itemCounter = 0;

// relocalize: mismo objeto, solo cambia el idioma de la interfaz.
async function handleItemText(text, { relocalize = false } = {}) {
  const parsed = parseItem(text);
  if (!parsed) return;
  lastItemText = text;
  const uiLang = config.lang;
  if (!relocalize) {
    showWindow();
    send('loading', { message: t(uiLang, 'status.reading') });
  }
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
    const mods = gd.statIndex.matchItem(parsed, category);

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
      minMode: config.minMode,
      autoSearch: config.autoSearch,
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
      },
      mods: mods.map((m, i) => ({
        key: `m${i}`,
        text: display(m),
        type: m.type,
        affix: m.affix || null,
        tier: m.tier || null,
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
      history.upsert(id, {
        time: new Date().toISOString(),
        league: config.league,
        name: parsed.name || parsed.typeLine,
        base: baseType || '',
        category: currentItem.item.categoryLabel,
        ilvl: parsed.itemLevel,
      });
    }
    send('item', currentItem);
  } catch (err) {
    send('error', { message: t(uiLang, 'error.data', { message: localizedError(err).message }) });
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
    item: {
      staticId,
      name: ud.staticNames[staticId] || parsed.typeLine,
      categoryLabel: parsed.itemClass,
      stackSize: parsed.stackSize,
    },
    ninja: divine != null ? { unit, total } : null,
  };
  if (!relocalize) {
    history.upsert(id, {
      time: new Date().toISOString(),
      league: config.league,
      name: currentItem.item.name,
      base: '',
      category: parsed.itemClass,
      quantity: stack,
      listings: null,
      cheapest: unit[config.baseCurrency] ?? null,
      median: unit[config.baseCurrency] ?? null,
      currency: config.baseCurrency,
      source: 'poe.ninja',
    });
  }
  send('item', currentItem);
}

// Devuelve al portapapeles lo que había antes del objeto. Además, así volver a
// copiar el mismo objeto vuelve a cambiar el portapapeles y se detecta.
let lastClipboard = '';
let lastPlainText = '';
function startClipboardWatcher() {
  lastClipboard = clipboard.readText();
  if (!looksLikeItem(lastClipboard)) lastPlainText = lastClipboard;
  setInterval(() => {
    let text;
    try { text = clipboard.readText(); } catch { return; }
    if (text === lastClipboard) return;
    if (!looksLikeItem(text)) {
      lastClipboard = text;
      lastPlainText = text;
      return;
    }
    if (config.restoreClipboard) {
      if (lastPlainText) clipboard.writeText(lastPlainText);
      else clipboard.clear();
      lastClipboard = clipboard.readText();
    } else {
      lastClipboard = text;
    }
    handleItemText(text);
  }, CLIPBOARD_POLL_MS);
}

// ---------- Búsqueda ----------
function simplifyListing(entry) {
  const { listing, item } = entry;
  const price = listing.price || null;
  return {
    id: entry.id,
    price: price && { amount: price.amount, currency: price.currency },
    priceBase: price ? toBase(price.amount, price.currency) : null,
    indexed: listing.indexed,
    account: listing.account && listing.account.name,
    name: item.name,
    typeLine: item.typeLine,
    ilvl: item.ilvl,
    corrupted: Boolean(item.corrupted),
    mods: [
      ...(item.implicitMods || []).map((m) => ({ type: 'implicit', text: cleanMarkup(m.description || m) })),
      ...(item.runeMods || []).map((m) => ({ type: 'rune', text: cleanMarkup(m.description || m) })),
      ...(item.explicitMods || []).map((m) => ({
        type: 'explicit',
        text: cleanMarkup(m.description || m),
        tier: m.mods && m.mods[0] ? m.mods[0].tier : null,
      })),
      ...(item.desecratedMods || []).map((m) => ({ type: 'desecrated', text: cleanMarkup(m.description || m) })),
    ],
  };
}

// Caché de anuncios (por idioma) y de búsquedas idénticas: no gasta peticiones.
const listingCache = new Map();
const searchCache = new Map();

async function fetchAll(hashes, queryId) {
  const missing = hashes.filter((h) => !listingCache.has(`${config.lang}:${h}`));
  for (let i = 0; i < missing.length; i += 10) {
    const got = await client.fetchListings(config.lang, missing.slice(i, i + 10), queryId);
    for (const entry of got) listingCache.set(`${config.lang}:${entry.id}`, entry);
  }
  if (listingCache.size > 2000) listingCache.clear();
  return hashes.map((h) => listingCache.get(`${config.lang}:${h}`)).filter(Boolean).map(simplifyListing);
}

// Más barato y mediana de los anuncios mostrados, en la divisa base si se puede.
// La API ordena por precio ya normalizado, así que la mediana es el anuncio del medio.
function summarize(listings) {
  const priced = listings.filter((l) => l.price);
  if (!priced.length) return { cheapest: null, median: null };
  const pick = (l) => (l.priceBase != null
    ? { value: l.priceBase, currency: config.baseCurrency }
    : { value: l.price.amount, currency: l.price.currency });
  return { cheapest: pick(priced[0]), median: pick(priced[Math.floor((priced.length - 1) / 2)]) };
}

function budget() {
  return client.limiter.budget('search');
}

ipcMain.handle('search', async (_e, spec) => {
  if (!currentItem || currentItem.kind !== 'item') throw new Error(t(config.lang, 'error.noItem'));
  try {
    const body = buildQuery({ ...spec, item: currentItem.item });
    const key = `${config.league}|${currentItem.gameLang}|${JSON.stringify(body)}`;
    const hit = searchCache.get(key);
    let res;
    let fromCache = false;
    if (hit && Date.now() - hit.time < SEARCH_CACHE_MS) {
      res = hit.res;
      fromCache = true;
    } else {
      res = await client.search(currentItem.gameLang, config.league, body);
      searchCache.set(key, { time: Date.now(), res });
    }
    await ensurePrices();
    const listings = res.result.length ? await fetchAll(res.result.slice(0, 10), res.id) : [];
    const summary = summarize(listings);
    history.upsert(currentItem.id, {
      time: new Date().toISOString(),
      league: config.league,
      listings: res.total,
      cheapest: summary.cheapest && summary.cheapest.value,
      median: summary.median && summary.median.value,
      currency: summary.median && summary.median.currency,
      modsUsed: spec.stats.length,
      source: 'trade',
    });
    return {
      queryId: res.id,
      total: res.total,
      hashes: res.result,
      listings,
      summary,
      fromCache,
      budget: budget(),
      url: client.webUrl(config.lang, config.league, res.id),
    };
  } catch (err) {
    throw localizedError(err);
  }
});

// Anuncios ya encontrados, en el idioma actual (para "ver más" y al cambiar de idioma).
ipcMain.handle('listings', async (_e, { queryId, hashes }) => {
  try {
    await ensurePrices();
    return { listings: await fetchAll(hashes, queryId), url: client.webUrl(config.lang, config.league, queryId) };
  } catch (err) {
    throw localizedError(err);
  }
});

// Ofertas del mercado de cambio para el objeto apilable actual.
ipcMain.handle('exchange', async () => {
  if (!currentItem || currentItem.kind !== 'stack') throw new Error(t(config.lang, 'error.noItem'));
  try {
    const want = currentItem.item.staticId;
    const have = BASE_CURRENCIES.filter((c) => c !== want);
    const res = await client.exchange(config.lang, config.league, buildExchangeQuery(want, have));
    await ensurePrices();
    const offers = [];
    for (const r of Object.values(res.result || {})) {
      for (const o of (r.listing && r.listing.offers) || []) {
        const per = o.exchange.amount / o.item.amount;
        offers.push({
          per: roundPrice(per),
          currency: o.exchange.currency,
          perBase: toBase(per, o.exchange.currency),
          stock: o.item.stock,
          account: r.listing.account && r.listing.account.name,
          indexed: r.listing.indexed,
        });
      }
    }
    offers.sort((a, b) => (a.perBase ?? Infinity) - (b.perBase ?? Infinity));
    return {
      total: res.total,
      offers: offers.slice(0, 20),
      url: `${client.site(config.lang)}/trade2/exchange/poe2/${encodeURIComponent(config.league)}/${res.id}`,
    };
  } catch (err) {
    throw localizedError(err);
  }
});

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
    { key: 'source', label: L('history.source') },
  ];
}

ipcMain.handle('history:get', () => history.list());
ipcMain.handle('history:clear', () => { history.clear(); return []; });
ipcMain.handle('history:export', async () => {
  suppressBlur = true;
  try {
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      defaultPath: path.join(app.getPath('documents'), `poe2-${t(config.lang, 'history.file')}.csv`),
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    });
    if (canceled || !filePath) return null;
    fs.writeFileSync(filePath, toCSV(history.list(), historyColumns()));
    return filePath;
  } finally {
    suppressBlur = false;
    if (win && win.isVisible()) win.focus();
  }
});

// ---------- Ajustes ----------
ipcMain.handle('config:get', async () => {
  try { await ensureLeagues(); } catch { /* se muestra sin ligas */ }
  let names = {};
  try { names = (await dataFor(config.lang)).staticNames; } catch { /* sin nombres */ }
  return {
    ...config,
    leagues: leagues || [],
    hotkey: TOGGLE_HOTKEY,
    langs: Object.entries(LANGS).map(([id, l]) => ({ id, label: l.label })),
    currencies: BASE_CURRENCIES.map((id) => ({ id, label: names[id] || id })),
    budget: budget(),
  };
});

ipcMain.handle('config:set', async (_e, patch) => {
  const allowed = Object.fromEntries(Object.entries(patch || {}).filter(([k]) => k in DEFAULTS && k !== 'bounds'));
  const before = { ...config };
  config = { ...config, ...allowed, lang: normalizeLang(allowed.lang || config.lang) };
  if (!BASE_CURRENCIES.includes(config.baseCurrency)) config.baseCurrency = DEFAULTS.baseCurrency;
  saveConfig();
  if (allowed.contact !== undefined && allowed.contact !== before.contact) makeClients();
  if (config.lang !== before.lang) buildTrayMenu();
  // Cambios que alteran lo que se muestra: se rehace el objeto actual sin buscar de nuevo.
  const relocalize = config.lang !== before.lang || config.baseCurrency !== before.baseCurrency
    || config.league !== before.league;
  if (relocalize && lastItemText) handleItemText(lastItemText, { relocalize: true });
  return config;
});

ipcMain.on('window:hide', () => hideWindow());
ipcMain.on('window:pin', (_e, value) => { pinned = Boolean(value); });
ipcMain.on('app:quit', () => app.quit());
ipcMain.on('open-url', (_e, url) => {
  if (typeof url === 'string' && /^https:\/\/(www|es)\.pathofexile\.com\/trade2\//.test(url)) shell.openExternal(url);
});

// ---------- Ventana superpuesta ----------
function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  const size = config.bounds || { width: 500, height: 720 };
  win = new BrowserWindow({
    width: size.width,
    height: size.height,
    minWidth: 380,
    minHeight: 360,
    show: false,
    frame: false,
    resizable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    fullscreenable: false,
    maximizable: false,
    backgroundColor: '#15120e',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  // Por encima de juegos en "pantalla completa en ventana" (también en macOS).
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('focus', () => { hadFocus = true; });
  win.on('blur', () => { if (!pinned && hadFocus && !suppressBlur) hideWindow(); });

  // Recordar tamaño y posición (se guarda medio segundo después del último cambio).
  let saveTimer = null;
  const rememberBounds = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (win.isDestroyed() || !win.isVisible()) return;
      config.bounds = win.getBounds();
      saveConfig();
    }, 500);
  };
  win.on('resized', rememberBounds);
  win.on('moved', rememberBounds);

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

function boundsVisible(b) {
  return screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width - 50 && b.x + b.width > a.x + 50
    && b.y < a.y + a.height - 50 && b.y + b.height > a.y + 50);
}

function showWindow({ focus = config.focusOnShow } = {}) {
  if (!win) return;
  if (!win.isVisible()) {
    const [w, h] = win.getSize();
    if (config.position === 'fixed' && config.bounds && boundsVisible(config.bounds)) {
      win.setBounds(config.bounds);
    } else {
      const cursor = screen.getCursorScreenPoint();
      const { workArea } = screen.getDisplayNearestPoint(cursor);
      // A la derecha del cursor si cabe; si no, a la izquierda.
      let x = cursor.x + 24;
      if (x + w > workArea.x + workArea.width) x = cursor.x - w - 24;
      x = Math.max(workArea.x, Math.min(x, workArea.x + workArea.width - w));
      const y = Math.max(workArea.y, Math.min(cursor.y - 80, workArea.y + workArea.height - h));
      win.setPosition(Math.round(x), Math.round(y));
    }
  }
  if (focus) {
    win.show();
    win.focus();
  } else if (!win.isVisible()) {
    win.showInactive(); // el juego conserva el foco hasta que hagas clic en la ventana
  }
}

function hideWindow() {
  hadFocus = false;
  if (win && win.isVisible()) win.hide();
}

// ---------- Bandeja ----------
function buildTrayMenu() {
  if (!tray) return;
  tray.setToolTip(t(config.lang, 'appTitle'));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: t(config.lang, 'tray.show', { hotkey: TOGGLE_HOTKEY }), click: () => showWindow({ focus: true }) },
    { type: 'separator' },
    { label: t(config.lang, 'tray.quit'), click: () => app.quit() },
  ]));
}

function createTray() {
  tray = new Tray(nativeImage.createFromBuffer(pngIcon(32), { scaleFactor: 2 }));
  buildTrayMenu();
}

// Actualizaciones automáticas: solo en la app empaquetada y si package.json
// tiene configurado dónde se publican (build.publish). Si no, no hace nada.
function checkForUpdates() {
  if (!app.isPackaged) return;
  // electron-builder solo genera app-update.yml cuando hay build.publish configurado.
  if (!fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'))) return;
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.checkForUpdatesAndNotify().catch(() => {});
  } catch { /* sin electron-updater */ }
}

// ---------- Arranque ----------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.whenReady().then(() => {
    if (process.platform === 'darwin' && app.dock) app.dock.hide();
    loadConfig();
    makeClients();
    history = new History(path.join(app.getPath('userData'), 'history.json'));
    createWindow();
    createTray();
    globalShortcut.register(TOGGLE_HOTKEY, () => (win.isVisible() ? hideWindow() : showWindow({ focus: true })));
    if (process.env.POE2_OVERLAY_NO_CLIPBOARD !== '1') startClipboardWatcher();
    // Precarga: ligas, datos del idioma de la interfaz y precios (se reintenta al copiar un objeto).
    ensureLeagues().then(() => ensurePrices()).catch(() => {});
    dataFor(config.lang).catch(() => {});
    checkForUpdates();
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', (e) => e.preventDefault());
}

// Para la prueba visual (scripts/smoke.js): procesar un objeto sin tocar el portapapeles.
module.exports = { handleItemText, getWindow: () => win };

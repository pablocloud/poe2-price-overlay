'use strict';
const path = require('node:path');
const fs = require('node:fs');
const zlib = require('node:zlib');
const {
  app, BrowserWindow, clipboard, globalShortcut, ipcMain, screen, shell, Tray, Menu, nativeImage,
} = require('electron');

const { parseItem, looksLikeItem, cleanMarkup } = require('./parser');
const { StatIndex, computePseudo, renderStat } = require('./stats');
const { buildQuery, categoryFor, resolveBaseType, defaultMin } = require('./query');
const { TradeClient } = require('./trade');
const { t, normalizeLang, LANGS } = require('./i18n');

const VERSION = require('../package.json').version;
const TOGGLE_HOTKEY = 'Alt+Shift+P';
const CLIPBOARD_POLL_MS = 250;
const DATA_TTL_MS = 24 * 60 * 60 * 1000;

let win = null;
let tray = null;
let pinned = false;
let client = null;
let leagues = null;
let currentItem = null;
let lastItemText = null;

// ---------- Configuración ----------
const configPath = () => path.join(app.getPath('userData'), 'config.json');
let config = { league: null, lang: 'en', contact: '' };

function loadConfig() {
  config.lang = normalizeLang(app.getLocale()); // por defecto, el idioma del sistema
  try { config = { ...config, ...JSON.parse(fs.readFileSync(configPath(), 'utf8')) }; } catch { /* primera vez */ }
  config.lang = normalizeLang(config.lang);
}
function saveConfig() {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2));
}

function makeClient() {
  const contact = config.contact ? ` (contact: ${config.contact})` : '';
  client = new TradeClient({ userAgent: `poe2-price-overlay/${VERSION} ${process.platform}${contact}` });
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

const langData = new Map(); // idioma -> Promise<{statIndex, baseTypes, currencyNames, categoryNames}>
function dataFor(lang) {
  if (!langData.has(lang)) {
    const promise = (async () => {
      const [stats, items, statics, filters] = await Promise.all([
        cached(lang, 'stats', () => client.stats(lang)),
        cached(lang, 'items', () => client.items(lang)),
        cached(lang, 'static', () => client.static(lang)),
        cached(lang, 'filters', () => client.filters(lang)),
      ]);
      const currencyNames = {};
      for (const group of statics) for (const e of group.entries) if (e.id) currencyNames[e.id] = e.text;
      const categoryNames = {};
      for (const group of filters) {
        for (const f of group.filters || []) {
          if (f.id === 'category') for (const o of f.option.options) if (o.id) categoryNames[o.id] = o.text;
        }
      }
      return {
        statIndex: new StatIndex(stats),
        baseTypes: [...new Set(items.flatMap((g) => g.entries.map((e) => e.type)))],
        currencyNames,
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

// ---------- Objeto copiado ----------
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
      relocalize,
      lang: uiLang,
      gameLang: parsed.lang,
      currencyNames: ud.currencyNames,
      item: {
        itemClass: parsed.itemClass,
        categoryLabel: (category && ud.categoryNames[category]) || parsed.itemClass,
        rarity: parsed.rarity,
        name: parsed.name,
        typeLine: parsed.typeLine,
        baseType,
        category,
        itemLevel: parsed.itemLevel,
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
        statId: m.stat ? m.stat.id : null,
        defaultMin: defaultMin(m.value),
      })),
      pseudo: computePseudo(mods).map((p, i) => ({
        key: `p${i}`,
        statId: p.id,
        text: renderStat(ud.statIndex.byId.get(p.id) || `${p.id} #`, String(p.value)),
        value: p.value,
        defaultMin: defaultMin(p.value),
      })),
    };
    send('item', currentItem);
  } catch (err) {
    send('error', { message: t(uiLang, 'error.data', { message: localizedError(err).message }) });
  }
}

let lastClipboard = '';
function startClipboardWatcher() {
  lastClipboard = clipboard.readText();
  setInterval(() => {
    let text;
    try { text = clipboard.readText(); } catch { return; }
    if (text === lastClipboard) return;
    lastClipboard = text;
    if (looksLikeItem(text)) handleItemText(text);
  }, CLIPBOARD_POLL_MS);
}

// ---------- Búsqueda ----------
function simplifyListing(entry) {
  const { listing, item } = entry;
  const price = listing.price || null;
  return {
    id: entry.id,
    price: price && { amount: price.amount, currency: price.currency },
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

async function fetchAll(hashes, queryId) {
  const out = [];
  for (let i = 0; i < hashes.length; i += 10) {
    out.push(...await client.fetchListings(config.lang, hashes.slice(i, i + 10), queryId));
  }
  return out.map(simplifyListing);
}

ipcMain.handle('search', async (_e, spec) => {
  if (!currentItem) throw new Error(t(config.lang, 'error.noItem'));
  try {
    const body = buildQuery({ ...spec, item: currentItem.item });
    const res = await client.search(currentItem.gameLang, config.league, body);
    const listings = res.result.length ? await fetchAll(res.result.slice(0, 10), res.id) : [];
    return {
      queryId: res.id,
      total: res.total,
      hashes: res.result,
      listings,
      url: client.webUrl(config.lang, config.league, res.id),
    };
  } catch (err) {
    throw localizedError(err);
  }
});

// Anuncios ya encontrados, en el idioma actual (para "ver más" y al cambiar de idioma).
ipcMain.handle('listings', async (_e, { queryId, hashes }) => {
  try {
    return { listings: await fetchAll(hashes, queryId), url: client.webUrl(config.lang, config.league, queryId) };
  } catch (err) {
    throw localizedError(err);
  }
});

ipcMain.handle('config:get', async () => {
  try { await ensureLeagues(); } catch { /* se muestra sin ligas */ }
  return {
    ...config,
    leagues: leagues || [],
    hotkey: TOGGLE_HOTKEY,
    langs: Object.entries(LANGS).map(([id, l]) => ({ id, label: l.label })),
  };
});

ipcMain.handle('config:set', async (_e, patch) => {
  const langChanged = patch.lang && normalizeLang(patch.lang) !== config.lang;
  config = { ...config, ...patch, lang: normalizeLang(patch.lang || config.lang) };
  saveConfig();
  if (patch.contact !== undefined) makeClient();
  if (langChanged) {
    buildTrayMenu();
    if (lastItemText) handleItemText(lastItemText, { relocalize: true });
  }
  return config;
});

ipcMain.on('window:hide', () => hideWindow());
ipcMain.on('window:pin', (_e, value) => { pinned = Boolean(value); });
ipcMain.on('app:quit', () => app.quit());
ipcMain.on('open-url', (_e, url) => {
  if (typeof url === 'string' && /^https:\/\/(www|es)\.pathofexile\.com\//.test(url)) shell.openExternal(url);
});

// ---------- Ventana superpuesta ----------
function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  win = new BrowserWindow({
    width: 500,
    height: 720,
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
  win.on('blur', () => { if (!pinned) hideWindow(); });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

function showWindow() {
  if (!win) return;
  if (!win.isVisible()) {
    const cursor = screen.getCursorScreenPoint();
    const { workArea } = screen.getDisplayNearestPoint(cursor);
    const [w, h] = win.getSize();
    // A la derecha del cursor si cabe; si no, a la izquierda.
    let x = cursor.x + 24;
    if (x + w > workArea.x + workArea.width) x = cursor.x - w - 24;
    x = Math.max(workArea.x, Math.min(x, workArea.x + workArea.width - w));
    const y = Math.max(workArea.y, Math.min(cursor.y - 80, workArea.y + workArea.height - h));
    win.setPosition(Math.round(x), Math.round(y));
  }
  win.show();
  win.focus();
}

function hideWindow() {
  if (win && win.isVisible()) win.hide();
}

// ---------- Icono de bandeja (PNG generado, sin archivos externos) ----------
function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function pngIcon(size = 16) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const i = y * (size * 4 + 1) + 1 + x * 4;
      const border = x < 2 || y < 2 || x >= size - 2 || y >= size - 2;
      const coin = (x - size / 2 + 0.5) ** 2 + (y - size / 2 + 0.5) ** 2 < (size / 3.2) ** 2;
      const [r, g, b, a] = border ? [120, 90, 40, 255] : coin ? [230, 180, 80, 255] : [30, 24, 18, 255];
      raw[i] = r; raw[i + 1] = g; raw[i + 2] = b; raw[i + 3] = a;
    }
  }
  const chunk = (type, payload) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(payload.length);
    const body = Buffer.concat([Buffer.from(type), payload]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

function buildTrayMenu() {
  if (!tray) return;
  tray.setToolTip(t(config.lang, 'appTitle'));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: t(config.lang, 'tray.show', { hotkey: TOGGLE_HOTKEY }), click: () => showWindow() },
    { type: 'separator' },
    { label: t(config.lang, 'tray.quit'), click: () => app.quit() },
  ]));
}

function createTray() {
  tray = new Tray(nativeImage.createFromBuffer(pngIcon(32), { scaleFactor: 2 }));
  buildTrayMenu();
}

// ---------- Arranque ----------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.whenReady().then(() => {
    if (process.platform === 'darwin' && app.dock) app.dock.hide();
    loadConfig();
    makeClient();
    createWindow();
    createTray();
    globalShortcut.register(TOGGLE_HOTKEY, () => (win.isVisible() ? hideWindow() : showWindow()));
    startClipboardWatcher();
    // Precarga: ligas y datos del idioma de la interfaz (se reintenta al copiar un objeto).
    ensureLeagues().catch(() => {});
    dataFor(config.lang).catch(() => {});
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', (e) => e.preventDefault());
}

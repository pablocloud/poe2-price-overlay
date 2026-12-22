'use strict';
/* global overlay, I18N, ICONS, POE */

const $ = (id) => document.getElementById(id);
const GROUPS = ['implicit', 'prefix', 'suffix', 'explicit', 'desecrated', 'fractured', 'crafted', 'enchant', 'rune', 'pseudo'];
const BUDGET_DOTS = 5; // la regla corta de GGG permite 5 búsquedas cada 10 s
const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Segunda pantalla: esta misma interfaz abierta en el navegador del móvil (phone.js).
const PHONE = Boolean(overlay._info && overlay._info().phone);

let lang = PHONE ? I18N.normalizeLang(navigator.language) : 'en';
let hotkey = '';
let currencyNames = {};
let baseCurrency = 'exalted';
let current = null;     // último objeto recibido (equipo o apilable)
let state = null;       // equipo: selección de afijos
let history = [];       // búsquedas hechas con este objeto
let lastResult = null;  // última búsqueda
let shownListings = []; // anuncios en pantalla
let exchange = null;    // apilable: ofertas del mercado
let searching = false;   // false | 'exact' | 'similar' (no hay ninguno igual y se buscan parecidos)
let status = null;      // {key, params, message, isError, persist}
let statusTimer = null;
let tab = 'item';
let showMax = localStorage.getItem('showMax') === '1';
let appVersion = '';
let update = null;       // versión nueva: {version, current, notes}
let updating = false;
let updateCheck = null;  // resultado de «Buscar ahora»: {key, params}
const shownValues = new Map(); // último valor de cada precio grande, para animar el cambio

const tr = (key, params) => I18N.t(lang, key, params);
const icon = (name, size, cls) => ICONS.icon(name, size, cls);

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, '');
    else if (v !== false && v != null) node.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null) node.append(c.nodeType ? c : document.createTextNode(String(c)));
  return node;
}

function errorText(err) {
  return String(err.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

function groupOf(row) {
  if (row.pseudo) return 'pseudo';
  if (row.type === 'explicit' && row.affix) return row.affix;
  return row.type;
}

// ---------- Números y precios ----------
function fmtNum(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const v = Number(value);
  const digits = Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : Math.abs(v) >= 1 ? 2 : 4;
  return new Intl.NumberFormat(lang, { maximumFractionDigits: digits }).format(v);
}
const currencyName = (id) => currencyNames[id] || id;
const money = (value, currency) => (value == null ? '—' : `${fmtNum(value)} ${currencyName(currency)}`);

// Moneda de color para las divisas base (dibujada con CSS, sin imágenes del juego).
const COINS = ['exalted', 'divine', 'chaos'];
const coin = (currency) => (COINS.includes(currency) ? el('i', { class: `coin ${currency}` }) : null);

// Precio en línea: moneda, cantidad en negrita y divisa.
function moneyNode(value, currency) {
  if (value == null) return el('span', { class: 'money' }, '—');
  return el('span', { class: 'money' }, coin(currency), el('b', {}, fmtNum(value)), ' ', el('span', { class: 'cur' }, currencyName(currency)));
}

// Precio grande con animación al cambiar (key identifica el hueco: mínimo, mediana...).
function bigMoney(key, value, currency) {
  const amount = el('span', { class: 'amount' }, '—');
  if (value == null) { shownValues.delete(key); return [amount]; }
  countUp(amount, key, Number(value));
  return [amount, el('span', { class: 'cur' }, coin(currency), currencyName(currency))];
}

function countUp(node, key, to) {
  const from = shownValues.get(key);
  shownValues.set(key, to);
  if (REDUCED_MOTION || from == null || from === to || !Number.isFinite(from)) { node.textContent = fmtNum(to); return; }
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / 450);
    const eased = 1 - (1 - t) ** 3;
    node.textContent = fmtNum(t < 1 ? from + (to - from) * eased : to);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// Resalta los números dentro del texto de un afijo.
function highlight(text) {
  return String(text).split(/([+-]?\d+(?:[.,]\d+)?%?)/).map((part, i) => (i % 2 ? el('b', { class: 'v' }, part) : part));
}

// Vuelve a lanzar una animación CSS sobre un elemento.
function replay(node, cls) {
  node.classList.remove(cls);
  void node.offsetWidth;
  node.classList.add(cls);
}

function timeAgo(iso) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return tr('time.now');
  if (mins < 60) return tr('time.min', { n: mins });
  const hours = Math.round(mins / 60);
  if (hours < 48) return tr('time.h', { n: hours });
  return tr('time.d', { n: Math.round(hours / 24) });
}

// ---------- Idioma ----------
function applyStaticTexts() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-i18n]').forEach((n) => { n.textContent = tr(n.dataset.i18n); });
  document.querySelectorAll('[data-i18n-title]').forEach((n) => { n.title = tr(n.dataset.i18nTitle); });
  document.querySelectorAll('[data-i18n-placeholder]').forEach((n) => { n.placeholder = tr(n.dataset.i18nPlaceholder); });
  $('hotkeyHint').textContent = tr('settings.hotkey', { hotkey });
  $('emptyHotkey').replaceChildren(...(hotkey ? hotkey.split('+') : []).flatMap((k, i) => (i ? [' + ', el('kbd', {}, k)] : [el('kbd', {}, k)])));
}

// ---------- Avisos flotantes ----------
function renderStatus() {
  const s = $('status');
  const text = status ? (status.key ? tr(status.key, status.params) : status.message) : '';
  s.replaceChildren(...(text ? [icon(status.isError ? 'alert' : 'info', 16), el('span', {}, text)] : []));
  s.classList.toggle('hidden', !text);
  s.classList.toggle('error', Boolean(status && status.isError));
  if (text) replay(s, 'pop');
}
function setStatus(next) {
  status = next;
  clearTimeout(statusTimer);
  if (next && !next.isError && !next.persist) statusTimer = setTimeout(() => setStatus(null), 4500);
  renderStatus();
}

function renderAll() {
  applyStaticTexts();
  renderStatus();
  renderUpdate();
  renderTabs();
  if (current && current.kind === 'stack') renderStack();
  if (state) {
    renderItemHead();
    renderFiltersSummary();
    renderMinMode();
    renderPrice();
    renderMods();
    renderCompare();
    renderResults();
  }
  if (tab === 'history') loadHistory();
}

// ---------- Pestañas ----------
function renderTabs() {
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $('viewItem').classList.toggle('hidden', tab !== 'item');
  $('viewHistory').classList.toggle('hidden', tab !== 'history');
  $('searchBar').classList.toggle('hidden', !(tab === 'item' && state && current && current.kind === 'item'));
}
function showTab(name) {
  tab = name;
  renderTabs();
  if (name === 'history') loadHistory();
}

async function updateHistoryCount() {
  const n = (await overlay.getHistory()).length;
  $('historyCount').textContent = n > 99 ? '99+' : n;
  $('historyCount').classList.toggle('hidden', !n);
}

// ---------- Objeto ----------
function loadItem(data) {
  currencyNames = data.currencyNames || {};
  baseCurrency = data.baseCurrency || baseCurrency;
  if (data.lang) lang = data.lang;
  const sameItem = data.relocalize && current && current.id === data.id;
  current = data;
  if (tab !== 'item') showTab('item');
  $('empty').classList.add('hidden');
  if (!sameItem) updateHistoryCount();

  if (data.kind === 'stack') {
    state = null;
    searching = false;
    $('search').disabled = false;
    if (!sameItem) { exchange = null; setStatus(null); shownValues.clear(); }
    $('itemView').classList.add('hidden');
    $('stackView').classList.remove('hidden');
    if (!sameItem) replay($('stackView'), 'appear');
    renderAll();
    if (sameItem && exchange) loadExchange();
    return;
  }

  $('stackView').classList.add('hidden');
  $('itemView').classList.remove('hidden');
  if (!sameItem) replay($('itemView'), 'appear');

  // Mismo objeto en otro idioma o divisa: se conservan selección, comparación y resultados.
  if (sameItem && state) {
    state.item = data.item;
    const texts = new Map([...data.mods, ...data.pseudo].map((m) => [m.key, m.text]));
    for (const row of state.rows) if (texts.has(row.key)) row.text = texts.get(row.key);
    renderAll();
    refetchListings();
    return;
  }

  const { item } = data;
  const isUnique = item.rarity === 'unique';
  const minMode = data.minMode || 'pct';
  state = {
    item,
    minMode,
    advanced: data.mods.some((m) => m.affix),
    rows: [
      ...data.mods.map((m) => ({
        ...m,
        enabled: Boolean(m.statId) && !isUnique && ['explicit', 'desecrated', 'fractured', 'crafted'].includes(m.type),
        min: m.mins[minMode] ?? '',
        max: '',
      })),
      ...data.pseudo.map((p) => ({ ...p, pseudo: true, type: 'pseudo', enabled: false, min: p.mins[minMode] ?? '', max: '' })),
    ],
  };
  searching = false;
  $('search').disabled = false;
  history = [];
  lastResult = null;
  shownListings = [];
  shownValues.clear();

  $('useBase').checked = isUnique || !item.category;
  $('useBase').disabled = isUnique || !item.baseType || !item.category;
  $('useIlvl').checked = false;
  $('ilvl').value = item.itemLevel ?? '';
  $('useQuality').checked = false;
  $('quality').value = item.quality ?? '';
  $('useSockets').checked = false;
  $('sockets').value = item.sockets ?? '';
  $('corrupted').value = item.corrupted ? 'true' : 'false';
  $('minMode').value = minMode;
  $('more').classList.add('hidden');
  $('openWeb').classList.add('hidden');
  $('filters').open = false;
  setStatus(null);
  renderAll();
  if (data.autoSearch) search();
}

function chip(text, cls = '') {
  return el('span', { class: `chip ${cls}`.trim() }, text);
}

function renderItemHead() {
  const { item } = state;
  const rarity = item.rarity || 'normal';
  const card = $('itemGlyph').closest('.item-card');
  card.dataset.rarity = rarity;
  $('itemGlyph').replaceChildren(icon(ICONS.glyphFor(item.category), 17));
  $('itemName').className = `item-name rarity-${rarity}`;
  // Nombre y base son nombres propios: se muestran como los copia el juego.
  $('itemName').textContent = item.name || item.typeLine || '';
  card.title = [item.name || item.typeLine, tr(`rarity.${rarity}`)].filter(Boolean).join(' · ');
  const base = item.name ? item.baseType || item.typeLine : (item.baseType && item.baseType !== item.typeLine ? item.baseType : '');
  $('itemBase').textContent = base;
  $('itemBase').classList.toggle('hidden', !base);
  $('itemMeta').replaceChildren(...[
    item.categoryLabel ? chip(item.categoryLabel) : null,
    item.itemLevel ? chip(`iLvl ${item.itemLevel}`) : null,
    item.quality ? chip(`Q ${item.quality}%`) : null,
    item.sockets ? chip(`${tr('opt.sockets').replace(/\s*≥\s*$/, '')} ${item.sockets}`) : null,
    item.corrupted ? chip(tr('item.corrupted'), 'bad') : null,
    item.unidentified ? chip(tr('item.unidentified'), 'warn') : null,
  ].filter(Boolean));
  $('useBaseLabel').textContent = item.baseType ? tr('opt.useBaseWith', { base: item.baseType }) : tr('opt.useBase');
  document.querySelectorAll('[data-select="prefix"],[data-select="suffix"]').forEach((b) => {
    b.disabled = !state.advanced;
    b.title = state.advanced ? '' : tr('quick.needAdvanced');
  });
}

function renderMinMode() {
  const hasTier = state.rows.some((r) => r.tierMin != null);
  document.querySelectorAll('#minModeSeg [data-min]').forEach((b) => {
    b.classList.toggle('active', b.dataset.min === state.minMode);
    if (b.dataset.min === 'tier') {
      b.disabled = !hasTier;
      b.title = hasTier ? '' : tr('min.tierHint');
    }
  });
}

function tierClass(tier) {
  if (!tier) return '';
  return tier <= 1 ? 't1' : tier === 2 ? 't2' : tier === 3 ? 't3' : 'tn';
}

// Explicación del tier: del juego (Ctrl+Alt+C), calculado, con varias lecturas o sumado.
function tierTitle(row) {
  const reading = (o) => `T${o.tier}${o.hybrid ? ` ${tr('tier.hybridShort')}` : ''} (${o.tierRange})`;
  if (!row.tierCalculated) return [row.modName, tr('tier.game', { tier: row.tier })].filter(Boolean).join(' · ');
  if (row.tierMerged) return tr('tier.merged', { tier: row.tier, range: row.tierRange });
  if (row.tierAmbiguous) return tr('tier.options', { list: row.tierOptions.map(reading).join(tr('tier.or')) });
  return [
    tr('tier.calc', { tier: row.tier, count: row.tierCount, range: row.tierRange, level: row.modLevel }),
    row.hybrid ? tr('tier.hybrid') : null,
  ].filter(Boolean).join(' · ');
}

function tierChip(row) {
  if (!row.tier) return null;
  const mark = row.tierMerged ? '+' : row.tierAmbiguous ? '?' : '';
  return el('span', {
    class: `tier ${tierClass(row.tier)} ${row.tierAmbiguous ? 'maybe' : ''}`,
    title: tierTitle(row),
  }, `T${row.tier}${mark}`);
}

// Tier de un afijo de un anuncio ("P2", "S1", o "P7+S2" si la línea suma dos).
function listingTierChip(tier) {
  const parts = String(tier).split('+');
  const n = Number(parts[0].replace(/\D/g, ''));
  return el('span', { class: `tier ${parts.length > 1 ? 'tn' : tierClass(n)}` }, tier);
}

function renderMods() {
  const box = $('mods');
  box.classList.toggle('with-max', showMax);
  const matched = state.rows.filter((r) => r.statId);
  const seen = listingsPerStat();
  $('modsCount').textContent = matched.length ? `${matched.filter((r) => r.enabled).length}/${matched.length}` : '';
  box.replaceChildren();
  for (const group of GROUPS) {
    const rows = state.rows.filter((r) => groupOf(r) === group);
    if (!rows.length) continue;
    // Explícitos sin tipo cuando los demás sí lo tienen: el valor encaja como prefijo y como sufijo.
    const either = group === 'explicit' && state.advanced;
    const title = either ? tr('group.either') : tr(`group.${group}`);
    const badge = either ? tr('badge.either') : tr(`badge.${group}`);
    for (const row of rows) {
      const ok = Boolean(row.statId);
      const toggle = () => { if (ok) { row.enabled = !row.enabled; renderMods(); } };
      box.append(el('div', {
        class: `mod ${group} ${row.enabled ? 'on' : 'off'} ${ok ? '' : 'unmatched'}`,
        title: ok ? (row.tier ? tierTitle(row) : row.modName || '') : tr('mods.unmatched'),
      },
      el('input', {
        type: 'checkbox', checked: row.enabled, disabled: !ok,
        onchange: (e) => { row.enabled = e.target.checked; renderMods(); },
      }),
      el('span', { class: 'badge', title }, badge),
      el('div', { class: 'text', onclick: toggle }, highlight(row.text), tierChip(row)),
      seen && seen.has(row.key) ? el('span', {
        class: `seen ${seen.get(row.key) ? '' : 'none'}`,
        title: tr('similar.count', { n: seen.get(row.key), of: shownListings.length }),
      }, `${seen.get(row.key)}/${shownListings.length}`) : el('span'),
      el('label', { class: 'bound' }, el('span', {}, '≥'), el('input', {
        type: 'number', class: 'num', value: row.min, disabled: !ok, step: 'any', placeholder: tr('mods.min'),
        oninput: (e) => { row.min = e.target.value; },
      })),
      showMax ? el('label', { class: 'bound' }, el('span', {}, '≤'), el('input', {
        type: 'number', class: 'num', value: row.max, disabled: !ok, step: 'any', placeholder: tr('mods.max'),
        oninput: (e) => { row.max = e.target.value; },
      })) : null));
    }
  }
  if (!state.rows.length) box.append(el('p', { class: 'hint' }, tr('mods.none')));
  const calc = state.rows.filter((r) => r.tierCalculated);
  $('tiersInfo').classList.toggle('hidden', !calc.length);
  $('tiersInfo').title = [tr('tiers.calc'), calc.some((r) => r.tierAmbiguous) ? tr('tiers.maybe') : null].filter(Boolean).join(' ');
}

// ---------- Objetos parecidos ----------
const isSimilar = () => Boolean(lastResult && lastResult.similar && lastResult.similar.kind !== 'limited');
const matchOf = (listing) => POE.query.matchStats(listing.mods, lastResult.used);

// Con objetos parecidos: en cuántos de los anuncios mostrados aparece cada afijo buscado.
function listingsPerStat() {
  if (searching || !isSimilar() || !shownListings.length) return null;
  const all = shownListings.map(matchOf);
  return new Map(lastResult.used.map((u, i) => [u.key, all.filter((m) => m[i] === 'yes').length])
    .filter((_, i) => all[0][i] !== null));
}

// Aviso de que los precios son de objetos parecidos, no iguales.
function renderSimilar() {
  const box = $('similar');
  const s = !searching && lastResult && lastResult.similar;
  box.classList.toggle('hidden', !s && searching !== 'similar');
  if (searching === 'similar') { box.replaceChildren(icon('search', 14), el('span', {}, tr('similar.searching'))); return; }
  if (!s) return;
  const text = s.kind === 'relaxed' && !s.of ? tr('similar.relaxedAny') : tr(`similar.${s.kind}`, s);
  box.title = s.of ? tr('similar.tip') : '';
  box.replaceChildren(icon('info', 14), el('span', {}, text));
}

// Resumen de los filtros activos, visible con el panel plegado.
function renderFiltersSummary() {
  const parts = [];
  if ($('useBase').checked && state.item.baseType) parts.push(state.item.baseType);
  if ($('buyable').checked) parts.push(tr('opt.buyable'));
  if ($('useIlvl').checked) parts.push(`iLvl ≥ ${$('ilvl').value}`);
  if ($('useQuality').checked) parts.push(`${tr('opt.quality')} ${$('quality').value}`);
  if ($('useSockets').checked) parts.push(`${tr('opt.sockets')} ${$('sockets').value}`);
  if ($('corrupted').value !== 'any') parts.push(`${tr('opt.corrupted')}: ${tr(`opt.${$('corrupted').value === 'true' ? 'yes' : 'no'}`)}`);
  $('filtersSummary').textContent = `· ${parts.length ? parts.join(' · ') : tr('filters.none')}`;
}

// ---------- Tarjeta de precio ----------
function liquidity(total) {
  if (!total) return null;
  if (total >= 40) return 'high';
  if (total >= 10) return 'mid';
  return 'low';
}

function renderPrice() {
  const card = $('priceCard');
  const last = history[history.length - 1];
  const prev = history[history.length - 2];
  card.classList.toggle('idle', !last);
  card.classList.toggle('busy', searching);
  const big = (key, p) => (p ? bigMoney(key, p.value, p.currency) : bigMoney(key, null));
  $('priceMin').replaceChildren(...big('min', last && last.cheapest));
  $('priceMed').replaceChildren(...big('med', last && last.median));

  let main;
  if (searching) main = tr('price.searching');
  else if (!last) main = tr('price.idle');
  else if (!last.total) main = tr('price.noResults');
  else {
    const liq = liquidity(last.total);
    main = el('span', { class: `liq ${liq}`, title: `${tr(`liq.${liq}`)} · ${tr('price.basis')}` }, el('i'),
      tr('price.listings', { n: last.total >= 10000 ? '10000+' : last.total }));
  }
  const change = !searching && last && prev && last.median && prev.median && last.median.currency === prev.median.currency
    ? last.median.value - prev.median.value : null;
  $('priceInfo').replaceChildren(...[
    el('div', {}, main),
    change ? el('div', {
      class: `delta ${change > 0 ? 'up' : 'down'}`,
      title: tr('price.change', { delta: `${change > 0 ? '+' : '−'}${fmtNum(Math.abs(change))} ${currencyName(last.median.currency)}` }),
    }, `${change > 0 ? '▲ +' : '▼ −'}${fmtNum(Math.abs(change))}`) : null,
    !searching && last && last.fromCache ? el('div', { class: 'hint', title: tr('status.cached') }, tr('price.cached')) : null,
  ].filter(Boolean));
  renderChart(last);
  renderSimilar();
}

// Reparto de precios de los anuncios mostrados: un punto por anuncio, con la mediana marcada.
function renderChart(last) {
  const box = $('priceChart');
  const values = shownListings.slice(0, 10).map((l) => l.priceBase).filter((v) => v != null);
  if (searching || !last || values.length < 3) { box.classList.add('hidden'); box.replaceChildren(); return; }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pos = (v) => (max === min ? 50 : ((v - min) / (max - min)) * 100);
  const track = el('div', { class: 'track' });
  values.forEach((v, i) => {
    const dot = el('i', { class: `pt ${i === 0 ? 'first' : ''}`, title: money(v, baseCurrency) });
    dot.style.left = `${pos(v)}%`;
    track.append(dot);
  });
  if (last.median && last.median.currency === baseCurrency) {
    const med = el('i', { class: 'med' });
    med.style.left = `${pos(last.median.value)}%`;
    track.append(med);
  }
  box.replaceChildren(track);
  box.classList.remove('hidden');
}

function quickSelect(mode) {
  for (const row of state.rows) {
    if (!row.statId || row.pseudo) { if (mode === 'none') row.enabled = false; continue; }
    if (mode === 'all') row.enabled = row.type !== 'implicit' && row.type !== 'rune' && row.type !== 'enchant';
    else if (mode === 'none') row.enabled = false;
    else row.enabled = row.affix === mode;
  }
  renderMods();
}

function applyMinMode(mode) {
  state.minMode = mode;
  for (const row of state.rows) row.min = row.mins[mode] ?? '';
  renderMinMode();
  renderMods();
  overlay.setConfig({ minMode: mode });
}

// ---------- Búsqueda ----------
function currentSpec() {
  return {
    useBase: $('useBase').checked,
    ilvlMin: $('useIlvl').checked ? $('ilvl').value : null,
    qualityMin: $('useQuality').checked ? $('quality').value : null,
    socketsMin: $('useSockets').checked ? $('sockets').value : null,
    corrupted: $('corrupted').value,
    buyableOnly: $('buyable').checked,
    stats: state.rows.filter((r) => r.enabled && r.statId).map((r) => ({ id: r.statId, min: r.min, max: r.max })),
  };
}

const OPTION_IDS = ['useBase', 'useIlvl', 'ilvl', 'useQuality', 'quality', 'useSockets', 'sockets', 'corrupted', 'buyable'];

function snapshot() {
  const opts = {};
  for (const id of OPTION_IDS) opts[id] = $(id).type === 'checkbox' ? $(id).checked : $(id).value;
  return { rows: state.rows.map((r) => ({ key: r.key, enabled: r.enabled, min: r.min, max: r.max })), opts };
}

function restore(snap) {
  for (const s of snap.rows) {
    const row = state.rows.find((r) => r.key === s.key);
    if (row) Object.assign(row, { enabled: s.enabled, min: s.min, max: s.max });
  }
  for (const [id, v] of Object.entries(snap.opts)) {
    if ($(id).type === 'checkbox') $(id).checked = v; else $(id).value = v;
  }
  renderFiltersSummary();
  renderMods();
}

// Búsquedas disponibles: puntos + número.
function showBudget(n) {
  const box = $('budget');
  if (n == null) { box.replaceChildren(); box.classList.add('hidden'); return; }
  const dots = el('span', { class: 'dots' });
  for (let i = 0; i < BUDGET_DOTS; i++) dots.append(el('i', { class: i < n ? 'on' : '' }));
  box.replaceChildren(dots, el('span', {}, tr('budget.short', { n })));
  box.classList.remove('hidden');
  box.classList.toggle('low', n <= 1);
}

async function search() {
  if (!state || searching) return;
  const mine = state; // si se copia otro objeto a mitad, este resultado se descarta
  searching = 'exact';
  $('search').disabled = true;
  setStatus(null);
  renderPrice();
  renderResults();
  const snap = snapshot();
  try {
    const used = state.rows.filter((r) => r.enabled && r.statId).map((r) => ({ key: r.key, id: r.statId, min: r.min, max: r.max }));
    const result = await overlay.search(currentSpec(), (phase) => {
      if (state !== mine) return;
      searching = phase;
      renderPrice();
    });
    if (state !== mine) return;
    lastResult = { ...result, used };
    shownListings = result.listings;
    history.push({ snap, used, similar: isSimilar() ? result.similar : null, total: result.total, fromCache: result.fromCache, ...result.summary });
    replay($('priceCard'), 'flash');
    showBudget(result.budget);
    renderCompare();
  } catch (err) {
    if (state === mine) setStatus({ message: errorText(err), isError: true });
  } finally {
    if (state === mine) {
      searching = false;
      $('search').disabled = false;
      renderPrice();
      renderMods();
      renderResults();
    }
  }
}

function short(text) {
  return text.length > 34 ? `${text.slice(0, 32)}…` : text;
}

function renderCompare() {
  $('compareWrap').classList.toggle('hidden', history.length < 2);
  const tbody = $('compare').querySelector('tbody');
  tbody.replaceChildren();
  const textOf = (key) => (state.rows.find((r) => r.key === key) || { text: key }).text;
  // En el móvil no cabe el nombre de la divisa en cada fila: ya está en la tarjeta del precio.
  const fmt = (p) => (!p ? '—' : PHONE && p.currency === baseCurrency ? fmtNum(p.value) : money(p.value, p.currency));
  history.forEach((h, i) => {
    const prev = history[i - 1];
    const prevKeys = new Set(prev ? prev.used.map((u) => u.key) : []);
    const nowKeys = new Set(h.used.map((u) => u.key));
    const parts = [];
    if (prev) {
      for (const u of h.used) if (!prevKeys.has(u.key)) parts.push(el('span', { class: 'diff-add' }, `+ ${short(textOf(u.key))}`));
      for (const u of prev.used) if (!nowKeys.has(u.key)) parts.push(el('span', { class: 'diff-del' }, `− ${short(textOf(u.key))}`));
    }
    if (!parts.length) parts.push(el('span', { class: 'hint' }, h.used.length ? tr('compare.mods', { n: h.used.length }) : tr('compare.none')));
    if (h.similar) parts.unshift(el('span', { class: 'hint' }, tr('compare.atLeast', h.similar)));
    tbody.append(el('tr', {
      class: i === history.length - 1 ? 'current' : '',
      title: `${parts.map((p) => p.textContent).join('\n')}\n\n${tr('compare.hint')}`,
      onclick: () => restore(h.snap),
    },
    el('td', {}, el('span', { class: 'rank' }, i + 1)), el('td', {}, el('div', { class: 'diffs' }, parts)), el('td', { class: 'num' }, h.total >= 10000 ? '10000+' : h.total),
    el('td', { class: 'num' }, fmt(h.cheapest)), el('td', { class: 'num strong' }, fmt(h.median))));
  });
  const scroll = tbody.closest('.compare-scroll');
  scroll.scrollTop = scroll.scrollHeight; // la última búsqueda, siempre a la vista
}

// Fila de anuncio u oferta: posición, precio y datos.
function listingRow({ rank, price, approx, match, meta, details }) {
  const node = el('div', { class: `listing ${details ? 'expandable' : ''}`, onclick: details ? () => node.classList.toggle('open') : null },
    el('div', { class: 'top' },
      el('span', { class: 'rank' }, rank),
      el('span', { class: 'price' }, price, approx),
      match || null,
      el('span', { class: 'meta' }, meta),
      details ? icon('chevron', 14, 'chev') : null),
    details ? el('div', { class: 'details' }, details) : null);
  node.style.animationDelay = `${Math.min(rank, 10) * 25}ms`;
  return node;
}

const approxNode = (value, currency) => (value != null && currency !== baseCurrency
  ? el('span', { class: 'approx' }, tr('listing.approx', { value: fmtNum(value), currency: currencyName(baseCurrency) }))
  : null);

function avatar(name) {
  const hue = [...String(name || '?')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const a = el('span', { class: 'avatar' }, String(name || '?').charAt(0).toUpperCase());
  a.style.background = `hsl(${hue} 35% 32%)`;
  return a;
}

function renderResults() {
  const box = $('results');
  box.classList.toggle('stale', searching && shownListings.length > 0);
  if (searching && !shownListings.length) {
    box.replaceChildren(...Array.from({ length: 6 }, () => el('div', { class: 'listing skeleton' }, el('i'), el('i'))));
    return;
  }
  const similar = isSimilar();
  const texts = new Map(state.rows.map((r) => [r.key, r.text]));
  // Afijos buscados que este anuncio no tiene, o que tiene fuera de los límites.
  const lacking = (match) => match.flatMap((m, i) => (m === 'no' || m === 'low'
    ? [el('li', { class: 'missing' }, `${tr(m === 'no' ? 'similar.missing' : 'similar.low')}: ${texts.get(lastResult.used[i].key)}`)] : []));
  const matchChip = (match) => {
    const known = match.filter((m) => m !== null);
    if (!known.length) return null;
    const n = known.filter((m) => m === 'yes').length;
    return el('span', { class: 'match', title: tr('similar.match', { n, of: known.length }) }, `${n}/${known.length}`);
  };
  const matches = shownListings.map((l) => (similar ? matchOf(l) : []));
  box.replaceChildren(...shownListings.map((l, i) => listingRow({
    rank: i + 1,
    price: l.price ? moneyNode(l.price.amount, l.price.currency) : tr('listing.noPrice'),
    approx: l.price ? approxNode(l.priceBase, l.price.currency) : null,
    meta: [l.ilvl ? `iLvl ${l.ilvl}` : null, l.corrupted ? tr('item.corrupted') : null, timeAgo(l.indexed)].filter(Boolean).join(' · '),
    match: matchChip(matches[i]),
    details: [
      el('div', { class: 'seller' }, avatar(l.account), el('span', {}, [l.name ? `${l.name} — ${l.typeLine}` : l.typeLine, l.account].filter(Boolean).join(' · '))),
      el('ul', {}, l.mods.map((m) => el('li', { class: m.type }, highlight(m.text), m.tier ? listingTierChip(m.tier) : null)), lacking(matches[i])),
    ],
  })));
  $('openWeb').classList.toggle('hidden', !lastResult);
  $('more').classList.toggle('hidden', !lastResult || shownListings.length >= lastResult.hashes.length);
}

async function more() {
  if (!lastResult) return;
  $('more').disabled = true;
  try {
    const next = lastResult.hashes.slice(shownListings.length, shownListings.length + 10);
    const res = await overlay.listings({ queryId: lastResult.queryId, hashes: next });
    shownListings = shownListings.concat(res.listings);
    renderMods();
    renderResults();
  } catch (err) {
    setStatus({ message: errorText(err), isError: true });
  } finally {
    $('more').disabled = false;
  }
}

// Vuelve a pedir los anuncios en pantalla (otro idioma o divisa). Usa la caché.
async function refetchListings() {
  if (!lastResult || !shownListings.length) return;
  try {
    const res = await overlay.listings({ queryId: lastResult.queryId, hashes: lastResult.hashes.slice(0, shownListings.length) });
    shownListings = res.listings;
    lastResult.url = res.url;
    renderResults();
    renderPrice();
  } catch (err) {
    setStatus({ message: errorText(err), isError: true });
  }
}

// ---------- Apilables ----------
function renderStack() {
  const { item, ninja } = current;
  $('stackName').textContent = item.name;
  $('stackMeta').replaceChildren(...[
    item.categoryLabel ? chip(item.categoryLabel) : null,
    item.stackSize ? chip(`×${item.stackSize}`) : null,
  ].filter(Boolean));
  const box = $('ninja');
  if (!ninja) {
    box.classList.add('idle');
    box.replaceChildren(el('div', { class: 'price-info' }, tr('stack.noNinja')));
  } else {
    box.classList.remove('idle');
    const others = Object.entries(ninja.unit).filter(([c]) => c !== baseCurrency && c !== item.staticId);
    box.replaceChildren(
      el('div', { class: 'price-top' }, el('span', { class: 'eyebrow' }, `${tr('stack.ninja')} · ${tr('stack.unit')}`)),
      el('div', { class: 'value' }, ...bigMoney('ninja', ninja.unit[baseCurrency], baseCurrency)),
      el('div', { class: 'chips' }, others.map(([c, v]) => el('span', { class: 'chip money-chip' }, moneyNode(v, c)))),
      item.stackSize > 1 && ninja.total != null
        ? el('div', { class: 'price-info' }, tr('stack.total', { n: item.stackSize, value: money(ninja.total, baseCurrency) }))
        : null,
    );
  }
  renderOffers();
}

async function loadExchange() {
  $('exchangeBtn').disabled = true;
  $('offers').replaceChildren(el('div', { class: 'results' }, Array.from({ length: 4 }, () => el('div', { class: 'listing skeleton' }, el('i'), el('i')))));
  try {
    exchange = await overlay.exchange();
    setStatus(null);
    renderOffers();
  } catch (err) {
    renderOffers();
    setStatus({ message: errorText(err), isError: true });
  } finally {
    $('exchangeBtn').disabled = false;
  }
}

function renderOffers() {
  const box = $('offers');
  $('exchangeWeb').classList.toggle('hidden', !exchange);
  if (!exchange) { box.replaceChildren(); return; }
  if (!exchange.offers.length) { box.replaceChildren(el('p', { class: 'hint' }, tr('stack.noOffers'))); return; }
  box.replaceChildren(
    el('div', { class: 'section-head' }, el('h2', {}, icon('tag', 14), el('span', {}, tr('stack.offersTitle')))),
    el('div', { class: 'results' }, exchange.offers.map((o, i) => listingRow({
      rank: i + 1,
      price: moneyNode(o.per, o.currency),
      approx: approxNode(o.perBase, o.currency),
      meta: [tr('stack.stock', { n: o.stock }), timeAgo(o.indexed)].join(' · '),
      details: null,
    }))),
  );
}

// ---------- Historial ----------
async function loadHistory() {
  const entries = await overlay.getHistory();
  const date = new Intl.DateTimeFormat(lang, { dateStyle: 'short', timeStyle: 'short' });
  $('historyList').replaceChildren(...entries.map((e) => {
    const rarity = e.rarity || (e.source === 'poe.ninja' ? 'currency' : 'normal');
    return el('div', { class: 'hist', 'data-rarity': rarity, title: e.time ? date.format(new Date(e.time)) : '' },
      el('div', { class: 'glyph sm' }, icon(e.source === 'poe.ninja' ? 'currency' : ICONS.glyphFor(e.cat), 18)),
      el('div', { class: 'hist-main' },
        el('div', { class: `hist-name rarity-${rarity}` }, e.name || ''),
        el('div', { class: 'hint' }, [
          e.base && e.base !== e.name ? e.base : e.category, e.time ? timeAgo(e.time) : null,
          e.listings != null ? tr('price.listings', { n: e.listings >= 10000 ? '10000+' : e.listings }) : null,
          e.similar ? `≈ ${tr('similar.short')}` : null,
        ].filter(Boolean).join(' · '))),
      el('div', { class: 'hist-price' },
        e.median != null ? moneyNode(e.median, e.currency) : el('span', { class: 'hint' }, '—'),
        e.cheapest != null && e.cheapest !== e.median ? el('div', { class: 'hint' }, `${tr('compare.cheapest')} ${fmtNum(e.cheapest)}`) : null));
  }));
  $('historyEmpty').classList.toggle('hidden', entries.length > 0);
  $('historyCount').textContent = entries.length > 99 ? '99+' : entries.length;
  $('historyCount').classList.toggle('hidden', !entries.length);
}

// ---------- Actualizaciones ----------
// Las notas de la release traen la lista de cambios como «- texto».
function noteLines(notes) {
  return (notes || '').split('\n').map((l) => l.trim()).filter((l) => /^[-*•]\s+/.test(l))
    .map((l) => l.replace(/^[-*•]\s+/, '')).slice(0, 12);
}

function renderUpdate() {
  $('updateBtn').classList.toggle('hidden', !update);
  $('updateStatus').textContent = updateCheck ? tr(updateCheck.key, updateCheck.params)
    : appVersion ? tr('update.installed', { version: appVersion }) : '';
  if (!update) return;
  $('updateBtn').title = `${tr('update.available')} · v${update.version}`;
  $('updateVersions').textContent = tr('update.versions', { version: update.version, current: update.current });
  const lines = noteLines(update.notes);
  $('updateNotes').replaceChildren(...lines.map((l) => el('li', {}, l)));
  $('updateNotesWrap').classList.toggle('hidden', !lines.length);
}

function showUpdate(open = true) {
  if (open && !update) return;
  if (!open && updating) return; // no se cierra a mitad de la instalación
  if (open) toggleSettings(false);
  $('updateSheet').classList.toggle('hidden', !open);
}

function setUpdateBusy(busy) {
  updating = busy;
  for (const id of ['updateInstall', 'updateLater', 'updateSkip']) $(id).disabled = busy;
  $('updateProgress').classList.toggle('hidden', !busy);
}

function setUpdateProgress(p) {
  const known = typeof p === 'number';
  $('updateProgress').classList.toggle('indeterminate', p === null);
  $('updateBar').style.width = p === 'installing' ? '100%' : known ? `${Math.round(p * 100)}%` : '';
  $('updateProgressText').textContent = p === 'installing' ? tr('update.installing')
    : tr('update.downloading', { pct: known ? `${Math.round(p * 100)} %` : '' }).trim();
}

async function installUpdate() {
  if (updating || !update) return;
  $('updateError').classList.add('hidden');
  $('updateManual').classList.add('hidden');
  setUpdateBusy(true);
  setUpdateProgress(0);
  try {
    await overlay.installUpdate(setUpdateProgress); // al terminar, la app se reinicia
  } catch (err) {
    setUpdateBusy(false);
    $('updateError').textContent = tr('update.failed', { error: errorText(err) });
    $('updateError').classList.remove('hidden');
    $('updateManual').classList.remove('hidden');
  }
}

async function checkUpdateNow() {
  updateCheck = { key: 'update.checking' };
  $('checkUpdate').disabled = true;
  renderUpdate();
  try {
    const found = await overlay.checkUpdate();
    if (found) {
      update = found;
      updateCheck = { key: 'update.found', params: { version: found.version } };
      renderUpdate();
      showUpdate(true);
    } else {
      updateCheck = { key: 'update.upToDate' };
    }
  } catch {
    updateCheck = { key: 'update.checkFailed' };
  }
  $('checkUpdate').disabled = false;
  renderUpdate();
}

// ---------- Segunda pantalla ----------
let remoteTimer = null;
let remoteLinks = [];

function qrNode({ size, cells }) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `-3 -3 ${size + 6} ${size + 6}`); // con margen blanco: sin él no se lee
  svg.setAttribute('shape-rendering', 'crispEdges');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', [...cells].map((c, i) => (c === '1' ? `M${i % size} ${Math.floor(i / size)}h1v1h-1z` : '')).join(''));
  svg.append(path);
  return svg;
}

function renderRemoteLink() {
  const link = remoteLinks.find((l) => l.address === $('remoteAddress').value) || remoteLinks[0];
  if ($('remoteUrl').textContent === (link ? link.url : '')) return;
  $('remoteUrl').textContent = link ? link.url : '';
  $('remoteQr').replaceChildren(...(link && link.qr ? [qrNode(link.qr)] : []));
}

async function renderRemote() {
  const info = await overlay.remoteInfo();
  if (!info) return;
  $('remotePanel').classList.toggle('hidden', !info.on);
  $('phoneOnlyRow').classList.toggle('hidden', !info.on);
  clearTimeout(remoteTimer);
  if (!info.on) return;
  const chosen = $('remoteAddress').value;
  remoteLinks = info.links;
  $('remoteAddress').replaceChildren(...info.links.map((l) => el('option', { value: l.address, selected: l.address === chosen }, l.address)));
  $('remoteAddress').classList.toggle('hidden', info.links.length < 2);
  renderRemoteLink();
  const status = info.error ? tr('phone.failed', { error: info.error })
    : !info.links.length ? tr('phone.noNetwork')
      : info.phones ? tr(info.phones === 1 ? 'phone.one' : 'phone.many', { n: info.phones }) : tr('phone.waiting');
  $('remoteStatus').textContent = status;
  $('remoteStatus').className = `remote-status ${info.phones ? 'on' : info.error || !info.links.length ? 'bad' : ''}`;
  // Mientras se ve el panel, el estado se mantiene al día.
  if (!$('settings').classList.contains('hidden')) remoteTimer = setTimeout(renderRemote, 2000);
}

// En el móvil: punto de conexión con el PC y avisos cuando se corta.
function renderLink(connection) {
  const key = { on: 'phone.connected', off: 'phone.reconnecting', expired: 'phone.expired' }[connection];
  $('link').className = `link-dot ${connection}`;
  $('link').title = tr(key);
  $('link').setAttribute('aria-label', tr(key));
  if (connection !== 'on') setStatus({ key, isError: connection === 'expired', persist: true });
  else if (status && status.key === 'phone.reconnecting') setStatus(null);
}

// ---------- Ajustes ----------
function toggleSettings(open = $('settings').classList.contains('hidden')) {
  $('settings').classList.toggle('hidden', !open);
  $('settingsBtn').classList.toggle('active', open);
  if (open) renderRemote(); else clearTimeout(remoteTimer);
}

async function loadSettings() {
  const cfg = await overlay.getConfig();
  lang = cfg.lang;
  hotkey = cfg.hotkey;
  baseCurrency = cfg.baseCurrency;
  for (const c of cfg.currencies) currencyNames[c.id] = currencyNames[c.id] || c.label;
  $('lang').replaceChildren(...cfg.langs.map((l) => el('option', { value: l.id, selected: l.id === cfg.lang }, l.label)));
  $('league').replaceChildren(...cfg.leagues.map((l) => el('option', { value: l, selected: l === cfg.league }, l)));
  $('baseCurrency').replaceChildren(...cfg.currencies.map((c) => el('option', { value: c.id, selected: c.id === cfg.baseCurrency }, c.label)));
  $('position').value = cfg.position;
  $('autoSearch').checked = cfg.autoSearch;
  $('focusOnShow').checked = cfg.focusOnShow;
  $('restoreClipboard').checked = cfg.restoreClipboard;
  $('autoUpdate').checked = cfg.autoUpdate;
  $('remote').checked = cfg.remote;
  $('phoneOnly').checked = cfg.phoneOnly;
  appVersion = cfg.version || '';
  $('contact').value = cfg.contact || '';
  $('version').textContent = cfg.version ? `v${cfg.version}` : '';
  showBudget(cfg.budget);
  renderAll();
  updateHistoryCount();
}

// ---------- Eventos ----------
overlay.onItem(loadItem);
overlay.onLoading((info) => setStatus({ message: info.message, persist: true }));
overlay.onError((info) => setStatus({ message: info.message, isError: true }));
overlay.onUpdate((found) => {
  if (updating) return;
  update = found;
  renderUpdate();
  showUpdate(true);
});

$('search').addEventListener('click', search);
$('more').addEventListener('click', more);
$('openWeb').addEventListener('click', () => lastResult && overlay.openUrl(lastResult.url));
$('exchangeBtn').addEventListener('click', loadExchange);
$('exchangeWeb').addEventListener('click', () => exchange && overlay.openUrl(exchange.url));
$('clearCompare').addEventListener('click', () => { history = [history[history.length - 1]].filter(Boolean); renderCompare(); });
$('minMode').addEventListener('change', (e) => applyMinMode(e.target.value));
document.querySelectorAll('#minModeSeg [data-min]').forEach((b) => b.addEventListener('click', () => {
  $('minMode').value = b.dataset.min;
  $('minMode').dispatchEvent(new Event('change'));
}));
$('showMax').checked = showMax;
$('showMax').addEventListener('change', (e) => {
  showMax = e.target.checked;
  localStorage.setItem('showMax', showMax ? '1' : '0');
  if (state) renderMods();
});
$('filters').addEventListener('change', () => { if (state) renderFiltersSummary(); });
$('filters').addEventListener('input', () => { if (state) renderFiltersSummary(); });
document.querySelectorAll('[data-select]').forEach((b) => b.addEventListener('click', () => quickSelect(b.dataset.select)));
document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
$('status').addEventListener('click', () => setStatus(null));
$('close').addEventListener('click', () => overlay.hide());
$('pin').addEventListener('click', (e) => {
  const on = !e.currentTarget.classList.contains('active');
  e.currentTarget.classList.toggle('active', on);
  overlay.pin(on);
});
$('settingsBtn').addEventListener('click', () => toggleSettings());
$('settings').addEventListener('click', (e) => { if (e.target === $('settings')) toggleSettings(false); });
$('league').addEventListener('change', (e) => overlay.setConfig({ league: e.target.value }));
$('lang').addEventListener('change', async (e) => {
  lang = e.target.value;
  renderAll(); // la interfaz cambia ya; los modificadores llegan traducidos
  await overlay.setConfig({ lang });
});
$('baseCurrency').addEventListener('change', (e) => {
  baseCurrency = e.target.value;
  overlay.setConfig({ baseCurrency }); // se rehace el objeto y los precios en la nueva divisa
});
$('position').addEventListener('change', (e) => overlay.setConfig({ position: e.target.value }));
$('remote').addEventListener('change', async (e) => {
  await overlay.setConfig({ remote: e.target.checked });
  renderRemote();
});
$('remoteAddress').addEventListener('change', renderRemoteLink);
$('remoteNew').addEventListener('click', async () => {
  await overlay.newRemoteCode();
  renderRemote();
});
for (const id of ['autoSearch', 'focusOnShow', 'restoreClipboard', 'autoUpdate', 'phoneOnly']) {
  $(id).addEventListener('change', (e) => overlay.setConfig({ [id]: e.target.checked }));
}
$('contact').addEventListener('change', (e) => overlay.setConfig({ contact: e.target.value.trim() }));
$('quit').addEventListener('click', () => overlay.quit());
$('checkUpdate').addEventListener('click', checkUpdateNow);
$('updateBtn').addEventListener('click', () => showUpdate(true));
$('updateInstall').addEventListener('click', installUpdate);
$('updateLater').addEventListener('click', () => showUpdate(false));
$('updateManual').addEventListener('click', () => overlay.openReleases());
$('updateSkip').addEventListener('click', () => {
  overlay.setConfig({ skipVersion: update.version });
  update = null;
  showUpdate(false);
  renderUpdate();
});
$('updateSheet').addEventListener('click', (e) => { if (e.target === $('updateSheet')) showUpdate(false); });
$('exportHistory').addEventListener('click', async () => {
  try {
    const file = await overlay.exportHistory();
    if (file) setStatus({ key: 'history.exported', params: { path: file } });
  } catch (err) {
    setStatus({ message: errorText(err), isError: true });
  }
});
// Doble clic para confirmar: un diálogo nativo quitaría el foco y ocultaría la ventana.
let clearArmed = null;
$('clearHistory').addEventListener('click', async (e) => {
  const label = e.currentTarget.querySelector('span');
  if (!clearArmed) {
    label.textContent = tr('history.confirmClear');
    e.currentTarget.classList.add('armed');
    const btn = e.currentTarget;
    clearArmed = setTimeout(() => { clearArmed = null; label.textContent = tr('history.clear'); btn.classList.remove('armed'); }, 4000);
    return;
  }
  clearTimeout(clearArmed);
  clearArmed = null;
  label.textContent = tr('history.clear');
  e.currentTarget.classList.remove('armed');
  await overlay.clearHistory();
  loadHistory();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!$('updateSheet').classList.contains('hidden')) showUpdate(false);
    else if (!$('settings').classList.contains('hidden')) toggleSettings(false);
    else overlay.hide();
  } else if (e.key === 'Enter' && tab === 'item' && state && !e.target.matches('select, button')
    && $('updateSheet').classList.contains('hidden')) search();
});

ICONS.hydrate();
applyStaticTexts();
if (PHONE) {
  document.documentElement.classList.add('phone');
  // Al conectar (y al reconectar) se leen idioma, liga y divisa del PC.
  overlay.onState((connection) => {
    renderLink(connection);
    if (connection === 'on') loadSettings().catch(() => {});
  });
  // Sin ratón no hay textos al pasar por encima: se enseñan al tocar.
  document.addEventListener('click', (e) => {
    const hint = e.target.closest('.tier, .tiers-info, .seen, .match, .liq, .similar, .delta');
    if (!hint || !hint.title) return;
    e.stopPropagation();
    setStatus({ message: hint.title });
  }, true);
} else {
  loadSettings();
}

'use strict';
/* global overlay, I18N, ICONS, POE, UI */

const $ = (id) => document.getElementById(id);
const GROUPS = ['implicit', 'prefix', 'suffix', 'explicit', 'desecrated', 'fractured', 'crafted', 'enchant', 'rune', 'pseudo'];
const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Segunda pantalla: esta misma interfaz abierta en el navegador del móvil (phone.js).
const PHONE = Boolean(overlay._info && overlay._info().phone);

let lang = PHONE ? I18N.normalizeLang(navigator.language) : 'en';
let hotkey = '';
let marketHotkey = '';
let currencyNames = {};
let baseCurrency = 'exalted';
let extraCurrencies = []; // otras divisas en las que se ven también los precios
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
let news = null;         // novedades: {version, from, pending}
const shownValues = new Map(); // último {value, currency} de cada precio grande, para animar el cambio

const tr = (key, params) => I18N.t(lang, key, params);
const icon = (name, size, cls) => ICONS.icon(name, size, cls);
const { el, errorText, highlight, replay, picture, coin, tierClass, listingTierChip, avatar } = UI;

function groupOf(row) {
  if (row.pseudo) return 'pseudo';
  if (row.type === 'explicit' && row.affix) return row.affix;
  return row.type;
}

// ---------- Números y precios ----------
const currencyName = (id) => currencyNames[id] || id;
const { fmtNum, moneyNode, moneyText, inMain, pricesIn, alsoNode, approxNode, timeAgo } = UI.format({
  lang: () => lang, currencyName, tr, currencies: () => [baseCurrency, ...extraCurrencies],
});
const showBudget = (n) => UI.renderBudget($('budget'), n, tr('budget.short', { n }));
const money = (value, currency) => (value == null ? '—' : moneyText({ value, currency }));

// Precio grande con animación al cambiar (key identifica el hueco: mínimo, mediana...).
// Con `rates`, debajo sale en las demás divisas elegidas.
function bigMoney(key, value, currency, rates) {
  const amount = el('span', { class: 'amount' }, '—');
  if (value == null) { shownValues.delete(key); return [amount]; }
  const before = shownValues.get(key);
  shownValues.set(key, { value: Number(value), currency });
  countUp(amount, before && before.currency === currency ? before.value : null, Number(value));
  return [amount, el('span', { class: 'cur' }, coin(currency), currencyName(currency)), rates ? alsoNode(pricesIn(value, currency, rates)) : null].filter(Boolean);
}

function countUp(node, from, to) {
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

// ---------- Idioma ----------
function applyStaticTexts() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-i18n]').forEach((n) => { n.textContent = tr(n.dataset.i18n); });
  document.querySelectorAll('[data-i18n-title]').forEach((n) => { n.title = tr(n.dataset.i18nTitle); });
  document.querySelectorAll('[data-i18n-placeholder]').forEach((n) => { n.placeholder = tr(n.dataset.i18nPlaceholder); });
  $('hotkeyHint').textContent = tr('settings.hotkey', { hotkey, market: marketHotkey });
  $('marketBtn').title = `${tr('market.open')}${marketHotkey ? ` (${marketHotkey})` : ''}`;
  const keys = (shortcut) => (shortcut ? shortcut.split('+') : []).flatMap((k, i) => (i ? [' + ', el('kbd', {}, k)] : [el('kbd', {}, k)]));
  $('emptyHotkey').replaceChildren(...keys(hotkey));
  $('emptyMarketHotkey').replaceChildren(...keys(marketHotkey));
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
  renderNews();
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
  extraCurrencies = data.extraCurrencies || [];
  if (data.lang) lang = data.lang;
  const sameItem = data.relocalize && current && current.id === data.id;
  current = data;
  if (!data.relocalize) showNews(false); // que no tape el precio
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
  $('tradeType').value = data.tradeType === 'instant' ? 'instant' : 'any';
  $('tradeType').disabled = false;
  $('more').classList.add('hidden');
  $('openWeb').classList.add('hidden');
  $('filters').open = false;
  setStatus(null);
  renderAll();
  // Con la web de mercado abierta, la búsqueda se hace allí (en el móvil, siempre).
  if (data.autoSearch && (PHONE || !data.marketOpen)) search();
}

function chip(text, cls = '') {
  return el('span', { class: `chip ${cls}`.trim() }, text);
}

function renderItemHead() {
  const { item } = state;
  const rarity = item.rarity || 'normal';
  const card = $('itemGlyph').closest('.item-card');
  card.dataset.rarity = rarity;
  $('itemGlyph').replaceChildren(picture(item.image, icon(ICONS.glyphFor(item.category), 17)));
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

// Explicación del tier: del juego (Ctrl+Alt+C), calculado, con varias lecturas o sumado.
function tierTitle(row) {
  const reading = (o) => `T${o.tier}${o.hybrid ? ` ${tr('tier.hybridShort')}` : ''} (${o.tierRange}${o.old ? `, ${tr('tier.old')}` : ''})`;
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
  // La compra inmediata siempre se puede comprar ya: la casilla no cambia nada.
  const instant = $('tradeType').value === 'instant';
  $('buyable').disabled = instant;
  if ($('buyable').checked && !instant) parts.push(tr('opt.buyable'));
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
  // Al cambiar de divisa principal, los precios ya encontrados se pasan a la nueva.
  const inMainCurrency = (h) => h && { ...h, cheapest: inMain(h.cheapest, h.rates), median: inMain(h.median, h.rates) };
  const last = inMainCurrency(history[history.length - 1]);
  const prev = inMainCurrency(history[history.length - 2]);
  card.classList.toggle('idle', !last);
  card.classList.toggle('busy', searching);
  const big = (key, p) => (p ? bigMoney(key, p.value, p.currency, last.rates) : bigMoney(key, null));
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
  const values = shownListings.slice(0, 10).map((l) => (l.price ? inMain({ value: l.price.amount, currency: l.price.currency }, lastResult.rates) : null))
    .filter((p) => p && p.currency === baseCurrency).map((p) => p.value);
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
    tradeType: $('tradeType').value,
    buyableOnly: $('buyable').checked,
    stats: state.rows.filter((r) => r.enabled && r.statId).map((r) => ({ id: r.statId, min: r.min, max: r.max })),
  };
}

const OPTION_IDS = ['useBase', 'useIlvl', 'ilvl', 'useQuality', 'quality', 'useSockets', 'sockets', 'corrupted', 'buyable', 'tradeType'];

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

async function search() {
  if (!state || searching) return;
  const mine = state; // si se copia otro objeto a mitad, este resultado se descarta
  searching = 'exact';
  $('search').disabled = true;
  $('tradeType').disabled = true;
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
    history.push({ snap, used, similar: isSimilar() ? result.similar : null, total: result.total, fromCache: result.fromCache, rates: result.rates, ...result.summary });
    replay($('priceCard'), 'flash');
    showBudget(result.budget);
    renderCompare();
  } catch (err) {
    if (state === mine) setStatus({ message: errorText(err), isError: true });
  } finally {
    if (state === mine) {
      searching = false;
      $('search').disabled = false;
      $('tradeType').disabled = false;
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
  const also = (p, rates) => (p ? pricesIn(p.value, p.currency, rates).map((x) => `≈ ${moneyText(x)}`).join('\n') || null : null);
  const fmt = (p) => (!p ? '—' : PHONE && p.currency === baseCurrency ? fmtNum(p.value) : money(p.value, p.currency));
  history.forEach((h, i) => {
    const [cheapest, median] = [inMain(h.cheapest, h.rates), inMain(h.median, h.rates)];
    const prev = history[i - 1];
    const prevKeys = new Set(prev ? prev.used.map((u) => u.key) : []);
    const nowKeys = new Set(h.used.map((u) => u.key));
    const parts = [];
    if (prev) {
      if (h.snap.opts.tradeType !== prev.snap.opts.tradeType) parts.push(el('span', { class: 'diff-add' }, `${tr('trade.label')}: ${tr(`trade.${h.snap.opts.tradeType}`)}`));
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
    el('td', { class: 'num', title: also(cheapest, h.rates) }, fmt(cheapest)), el('td', { class: 'num strong', title: also(median, h.rates) }, fmt(median))));
  });
  const scroll = tbody.closest('.compare-scroll');
  scroll.scrollTop = scroll.scrollHeight; // la última búsqueda, siempre a la vista
}

// Fila de anuncio u oferta: posición, precio y datos.
function listingRow({ rank, image, price, approx, match, meta, details }) {
  const node = el('div', { class: `listing ${details ? 'expandable' : ''}`, onclick: details ? () => node.classList.toggle('open') : null },
    el('div', { class: 'top' },
      el('span', { class: 'rank' }, rank),
      image ? el('span', { class: 'thumb' }, picture(image)) : null,
      el('span', { class: 'price' }, price, approx),
      match || null,
      el('span', { class: 'meta' }, meta),
      details ? icon('chevron', 14, 'chev') : null),
    details ? el('div', { class: 'details' }, details) : null);
  node.style.animationDelay = `${Math.min(rank, 10) * 25}ms`;
  return node;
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
    image: l.image,
    price: l.price ? moneyNode(l.price.amount, l.price.currency) : tr('listing.noPrice'),
    approx: l.price ? approxNode(pricesIn(l.price.amount, l.price.currency, lastResult.rates)) : null,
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
  const mine = lastResult;
  $('more').disabled = true;
  try {
    const next = mine.hashes.slice(shownListings.length, shownListings.length + 10);
    const res = await overlay.listings({ queryId: mine.queryId, hashes: next });
    if (lastResult !== mine) return;
    shownListings = shownListings.concat(res.listings);
    mine.rates = { ...mine.rates, ...res.rates };
    renderMods();
    renderResults();
  } catch (err) {
    if (lastResult === mine) setStatus({ message: errorText(err), isError: true });
  } finally {
    $('more').disabled = false;
  }
}

// Vuelve a pedir los anuncios en pantalla (otro idioma o divisa). Usa la caché.
async function refetchListings() {
  if (!lastResult || !shownListings.length) return;
  const mine = lastResult; // si se copia otro objeto o se busca otra vez a mitad, esta respuesta ya no vale
  try {
    const res = await overlay.listings({ queryId: mine.queryId, hashes: mine.hashes.slice(0, shownListings.length) });
    if (lastResult !== mine) return;
    shownListings = res.listings;
    Object.assign(mine, { url: res.url, rates: res.rates });
    renderResults();
    renderPrice();
  } catch (err) {
    if (lastResult === mine) setStatus({ message: errorText(err), isError: true });
  }
}

// ---------- Apilables ----------
function renderStack() {
  const { item, ninja } = current;
  $('stackGlyph').replaceChildren(picture(item.image, icon('currency', 17)));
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
        ? el('div', { class: 'price-info' }, tr('stack.total', { n: item.stackSize, value: [{ value: ninja.total, currency: baseCurrency }, ...pricesIn(ninja.total, baseCurrency, ninja.rates)].map(moneyText).join(' · ') }))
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
      approx: approxNode(pricesIn(o.per, o.currency, exchange.rates)),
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
    const price = (value) => (value != null ? inMain({ value, currency: e.currency }, e.rates) : null);
    const [median, cheapest] = [price(e.median), price(e.cheapest)];
    return el('div', { class: 'hist', 'data-rarity': rarity, title: e.time ? date.format(new Date(e.time)) : '' },
      el('div', { class: 'glyph sm' }, picture(e.image, icon(e.source === 'poe.ninja' ? 'currency' : ICONS.glyphFor(e.cat), 18))),
      el('div', { class: 'hist-main' },
        el('div', { class: `hist-name rarity-${rarity}` }, e.name || ''),
        el('div', { class: 'hint' }, [
          e.base && e.base !== e.name ? e.base : e.category, e.time ? timeAgo(e.time) : null,
          e.listings != null ? tr('price.listings', { n: e.listings >= 10000 ? '10000+' : e.listings }) : null,
          e.similar ? `≈ ${tr('similar.short')}` : null,
        ].filter(Boolean).join(' · '))),
      el('div', { class: 'hist-price' },
        median ? moneyNode(median.value, median.currency) : el('span', { class: 'hint' }, '—'),
        median ? alsoNode(pricesIn(median.value, median.currency, e.rates)) : null,
        cheapest && e.cheapest !== e.median ? el('div', { class: 'hint' }, `${tr('compare.cheapest')} ${fmtNum(cheapest.value)}`) : null));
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

// ---------- Novedades ----------
const isOpen = (id) => !$(id).classList.contains('hidden');

function renderNews() {
  if (!news || !isOpen('newsSheet')) return;
  const { version, from, pending } = news;
  $('newsTitle').textContent = tr(pending ? 'news.title' : 'news.titleAgain');
  $('newsVersion').textContent = pending && from ? tr('news.versionFrom', { version, from }) : tr('news.version', { version });
  $('newsList').replaceChildren(...POE.changelog.newsFor(version, pending ? from : null).map((n) => el('li', {},
    el('div', { class: 'news-ico' }, icon(n.icon, 16)), el('div', {}, el('b', {}, n[lang][0]), el('span', {}, n[lang][1])))));
}

function showNews(open) {
  if (open === isOpen('newsSheet')) return;
  $('newsSheet').classList.toggle('hidden', !open);
  if (open) {
    toggleSettings(false);
    renderNews();
    $('newsOk').focus();
  } else if (news.pending) {
    news.pending = false;
    overlay.setConfig({ seenVersion: news.version }); // ya leídas: no vuelven a salir solas
  }
}

// Al arrancar: si la app es más nueva que la última vez, se abre la ventana con el resumen.
async function loadNews() {
  news = await overlay.whatsNew();
  if (!news.pending) return;
  showNews(true);
  await overlay.show();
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

// «Y también en»: las divisas que no son la principal, para activar las que quieras.
function renderExtraCurrencies(currencies) {
  $('extraCurrencies').replaceChildren(...currencies.filter((c) => c.id !== baseCurrency).map((c) => el('button', {
    type: 'button', class: `pick ${extraCurrencies.includes(c.id) ? 'active' : ''}`, 'aria-pressed': String(extraCurrencies.includes(c.id)), 'data-currency': c.id,
    onclick: () => {
      const on = !extraCurrencies.includes(c.id);
      saveCurrencies({ extraCurrencies: on ? [...extraCurrencies, c.id] : extraCurrencies.filter((x) => x !== c.id) }, currencies);
    },
  }, coin(c.id), currencyName(c.id))));
}
// Se rehacen el objeto y los precios con las divisas nuevas.
async function saveCurrencies(patch, currencies) {
  const cfg = await overlay.setConfig(patch);
  ({ baseCurrency, extraCurrencies = [] } = cfg);
  renderExtraCurrencies(currencies);
  if (tab === 'history') loadHistory();
}

async function loadSettings() {
  const cfg = await overlay.getConfig();
  lang = cfg.lang;
  hotkey = cfg.hotkey;
  marketHotkey = cfg.marketHotkey || '';
  baseCurrency = cfg.baseCurrency;
  extraCurrencies = cfg.extraCurrencies || [];
  currencyNames = { ...currencyNames, ...Object.fromEntries(cfg.currencies.map((c) => [c.id, c.label])) };
  $('lang').replaceChildren(...cfg.langs.map((l) => el('option', { value: l.id, selected: l.id === cfg.lang }, l.label)));
  $('league').replaceChildren(...cfg.leagues.map((l) => el('option', { value: l, selected: l === cfg.league }, l)));
  $('baseCurrency').replaceChildren(...cfg.currencies.map((c) => el('option', { value: c.id, selected: c.id === cfg.baseCurrency }, c.label)));
  $('baseCurrency').onchange = (e) => saveCurrencies({ baseCurrency: e.target.value }, cfg.currencies);
  renderExtraCurrencies(cfg.currencies);
  $('position').value = cfg.position;
  $('autoSearch').checked = cfg.autoSearch;
  $('focusOnShow').checked = cfg.focusOnShow;
  $('restoreClipboard').checked = cfg.restoreClipboard;
  $('autoUpdate').checked = cfg.autoUpdate;
  $('remote').checked = cfg.remote;
  $('phoneOnly').checked = cfg.phoneOnly;
  $('marketOnly').checked = cfg.marketOnly !== false;
  // En macOS sale también encima de la pantalla completa.
  $('fullscreenTip').classList.toggle('hidden', overlay._info?.().os === 'macos');
  appVersion = cfg.version || '';
  $('contact').value = cfg.contact || '';
  $('version').textContent = cfg.version ? `v${cfg.version}` : '';
  showBudget(cfg.budget);
  renderAll();
  updateHistoryCount();
}

// ---------- Eventos ----------
overlay.onItem(loadItem);
// La imagen puede llegar después que el objeto (se aprende de los anuncios).
overlay.onImage(({ id, image }) => {
  if (!current || current.id !== id || !state) return;
  current.item.image = image;
  renderItemHead();
});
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
// Se recuerda para los siguientes objetos. Si ya hay un precio a la vista, era del otro tipo: se busca otra vez.
$('tradeType').addEventListener('change', (e) => {
  overlay.setConfig({ tradeType: e.target.value });
  renderFiltersSummary();
  if (lastResult) search();
});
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
$('marketBtn').addEventListener('click', async () => {
  try { await overlay.openMarket(); } catch (err) { setStatus({ message: errorText(err), isError: true }); }
});
$('settings').addEventListener('click', (e) => { if (e.target === $('settings')) toggleSettings(false); });
$('league').addEventListener('change', (e) => overlay.setConfig({ league: e.target.value }));
$('lang').addEventListener('change', async (e) => {
  lang = e.target.value;
  renderAll(); // la interfaz cambia ya; los modificadores llegan traducidos
  await overlay.setConfig({ lang });
  loadSettings(); // los nombres de las divisas, en el idioma nuevo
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
for (const id of ['autoSearch', 'focusOnShow', 'restoreClipboard', 'autoUpdate', 'phoneOnly', 'marketOnly']) {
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
// Donar y avisar de un fallo. Discord no tiene enlaces por nombre de usuario: se copia para buscarlo allí.
const DISCORD = 'mundosvt';
document.querySelectorAll('[data-support=donate]').forEach((b) => b.addEventListener('click', () => overlay.openDonate()));
document.querySelectorAll('[data-support=discord]').forEach((b) => b.addEventListener('click', async () => {
  const copied = await overlay.copyText(DISCORD).then(() => true, () => false);
  setStatus({ key: copied ? 'support.copied' : 'support.write', params: { name: DISCORD } });
}));
$('newsOk').addEventListener('click', () => showNews(false));
$('newsAll').addEventListener('click', () => overlay.openReleases());
$('showNews').addEventListener('click', () => { if (news) showNews(true); });
$('newsSheet').addEventListener('click', (e) => { if (e.target === $('newsSheet')) showNews(false); });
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
    if (isOpen('updateSheet')) showUpdate(false);
    else if (isOpen('newsSheet')) showNews(false);
    else if (!$('settings').classList.contains('hidden')) toggleSettings(false);
    else overlay.hide();
  } else if (e.key === 'Enter' && tab === 'item' && state && !e.target.matches('select, button')
    && !isOpen('updateSheet') && !isOpen('newsSheet')) search();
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
    const hint = e.target.closest('.tier, .tiers-info, .seen, .match, .liq, .similar, .delta, .approx.several');
    if (!hint || !hint.title) return;
    e.stopPropagation();
    setStatus({ message: hint.title });
  }, true);
} else {
  loadSettings();
  loadNews().catch(() => {});
}

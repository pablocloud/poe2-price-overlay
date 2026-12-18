'use strict';
/* global overlay, I18N */

const $ = (id) => document.getElementById(id);
const GROUPS = ['implicit', 'prefix', 'suffix', 'explicit', 'desecrated', 'fractured', 'crafted', 'enchant', 'rune', 'pseudo'];

let lang = 'en';
let hotkey = '';
let currencyNames = {};
let baseCurrency = 'exalted';
let current = null;    // último payload de main (objeto o apilable)
let state = null;      // equipo: selección de afijos
let history = [];      // búsquedas hechas con este objeto
let lastResult = null; // última búsqueda
let shownListings = []; // anuncios en pantalla
let exchange = null;   // apilable: ofertas del mercado
let searching = false;
let status = null;     // {key, params, message, isError}
let tab = 'item';
let showMax = localStorage.getItem('showMax') === '1';

const tr = (key, params) => I18N.t(lang, key, params);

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

const currencyName = (id) => currencyNames[id] || id;
const money = (value, currency) => (value == null ? '—' : `${value} ${currencyName(currency)}`);

function formatPrice(price) {
  if (!price) return tr('listing.noPrice');
  return money(price.amount, price.currency);
}

// ---------- Idioma ----------
function applyStaticTexts() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-i18n]').forEach((n) => { n.textContent = tr(n.dataset.i18n); });
  document.querySelectorAll('[data-i18n-title]').forEach((n) => { n.title = tr(n.dataset.i18nTitle); });
  document.querySelectorAll('[data-i18n-placeholder]').forEach((n) => { n.placeholder = tr(n.dataset.i18nPlaceholder); });
  $('hotkeyHint').textContent = tr('settings.hotkey', { hotkey });
}

function renderStatus() {
  const s = $('status');
  const text = status ? (status.key ? tr(status.key, status.params) : status.message) : '';
  s.textContent = text || '';
  s.classList.toggle('hidden', !text);
  s.classList.toggle('error', Boolean(status && status.isError));
}
function setStatus(next) { status = next; renderStatus(); }

function renderAll() {
  applyStaticTexts();
  renderStatus();
  renderTabs();
  if (current && current.kind === 'stack') renderStack();
  if (state) {
    renderItemHead();
    renderFiltersSummary();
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

// ---------- Objeto ----------
function loadItem(data) {
  currencyNames = data.currencyNames || {};
  baseCurrency = data.baseCurrency || baseCurrency;
  if (data.lang) lang = data.lang;
  const sameItem = data.relocalize && current && current.id === data.id;
  current = data;
  if (tab !== 'item') showTab('item');
  $('empty').classList.add('hidden');

  if (data.kind === 'stack') {
    state = null;
    if (!sameItem) exchange = null;
    $('itemView').classList.add('hidden');
    $('stackView').classList.remove('hidden');
    if (!sameItem) setStatus(null);
    renderAll();
    if (sameItem && exchange) loadExchange();
    return;
  }

  $('stackView').classList.add('hidden');
  $('itemView').classList.remove('hidden');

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
  history = [];
  lastResult = null;
  shownListings = [];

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
  $('budget').textContent = '';
  $('filters').open = false;
  setStatus(null);
  renderAll();
  if (data.autoSearch) search();
}

function renderItemHead() {
  const { item } = state;
  const rarity = `rarity-${item.rarity || 'normal'}`;
  $('itemName').className = `item-name ${rarity}`;
  $('itemBase').className = `item-base ${rarity}`;
  // Nombre y base son nombres propios: se muestran como los copia el juego.
  $('itemName').textContent = item.name || item.typeLine || '';
  $('itemBase').textContent = item.name ? item.baseType || item.typeLine : (item.baseType && item.baseType !== item.typeLine ? item.baseType : '');
  $('itemMeta').textContent = [
    item.categoryLabel, item.itemLevel ? `iLvl ${item.itemLevel}` : null,
    item.corrupted ? tr('item.corrupted') : null, item.unidentified ? tr('item.unidentified') : null,
  ].filter(Boolean).join(' · ');
  $('useBaseLabel').textContent = item.baseType ? tr('opt.useBaseWith', { base: item.baseType }) : tr('opt.useBase');
  document.querySelectorAll('[data-select="prefix"],[data-select="suffix"]').forEach((b) => {
    b.disabled = !state.advanced;
    b.title = state.advanced ? '' : tr('quick.needAdvanced');
  });
  const tierOption = $('minMode').querySelector('option[value="tier"]');
  tierOption.disabled = !state.rows.some((r) => r.tierMin != null);
  $('minMode').title = tierOption.disabled ? tr('min.tierHint') : '';
}

function renderMods() {
  const box = $('mods');
  box.classList.toggle('with-max', showMax);
  box.replaceChildren(el('div', { class: 'mods-head' },
    el('span'), el('span'), el('span', {}, tr('mods.min')), showMax ? el('span', {}, tr('mods.max')) : null));
  for (const group of GROUPS) {
    const rows = state.rows.filter((r) => groupOf(r) === group);
    if (!rows.length) continue;
    box.append(el('div', { class: `group-title ${group}` }, tr(`group.${group}`)));
    for (const row of rows) {
      const matched = Boolean(row.statId);
      const toggle = () => { if (matched) { row.enabled = !row.enabled; renderMods(); } };
      box.append(el('div', {
        class: `mod ${group} ${row.enabled ? 'on' : 'off'} ${matched ? '' : 'unmatched'}`,
        title: matched ? (row.modName ? `${row.modName}${row.tier ? ` T${row.tier}` : ''}` : '') : tr('mods.unmatched'),
      },
      el('input', {
        type: 'checkbox', checked: row.enabled, disabled: !matched,
        onchange: (e) => { row.enabled = e.target.checked; renderMods(); },
      }),
      el('span', { class: 'text', onclick: toggle }, row.text, row.tier ? el('span', { class: 'tier' }, `T${row.tier}`) : null),
      el('input', {
        type: 'number', class: 'num', value: row.min, disabled: !matched, step: 'any',
        oninput: (e) => { row.min = e.target.value; },
      }),
      showMax ? el('input', {
        type: 'number', class: 'num', value: row.max, disabled: !matched, step: 'any',
        oninput: (e) => { row.max = e.target.value; },
      }) : null));
    }
  }
  if (!state.rows.length) box.append(el('p', { class: 'hint' }, tr('mods.none')));
}

// Resumen de los filtros activos, visible con el panel plegado.
function renderFiltersSummary() {
  const parts = [];
  if ($('useBase').checked && state.item.baseType) parts.push(state.item.baseType);
  if ($('online').checked) parts.push(tr('opt.online'));
  if ($('useIlvl').checked) parts.push(`iLvl ≥ ${$('ilvl').value}`);
  if ($('useQuality').checked) parts.push(`${tr('opt.quality')} ${$('quality').value}`);
  if ($('useSockets').checked) parts.push(`${tr('opt.sockets')} ${$('sockets').value}`);
  if ($('corrupted').value !== 'any') parts.push(`${tr('opt.corrupted')}: ${tr(`opt.${$('corrupted').value === 'true' ? 'yes' : 'no'}`)}`);
  $('filtersSummary').textContent = `· ${parts.length ? parts.join(' · ') : tr('filters.none')}`;
}

// Tarjeta de precio: más barato y mediana de la última búsqueda.
function renderPrice() {
  const card = $('priceCard');
  const last = history[history.length - 1];
  const prev = history[history.length - 2];
  const fmt = (p) => (p ? money(p.value, p.currency) : '—');
  card.classList.toggle('idle', !last);
  card.classList.toggle('busy', searching);
  $('priceMin').textContent = last ? fmt(last.cheapest) : '—';
  $('priceMed').textContent = last ? fmt(last.median) : '—';
  const info = [];
  if (searching) info.push(tr('price.searching'));
  else if (!last) info.push(tr('price.idle'));
  else if (!last.total) info.push(tr('price.noResults'));
  else {
    info.push(tr('price.listings', { n: last.total >= 10000 ? '10000+' : last.total }), tr('price.basis'));
    if (last.fromCache) info.push(tr('status.cached'));
  }
  const change = !searching && last && prev && last.median && prev.median && last.median.currency === prev.median.currency
    ? last.median.value - prev.median.value : null;
  $('priceInfo').replaceChildren(...[
    info.join(' · '),
    change ? el('div', { class: change > 0 ? 'up' : 'down' },
      tr('price.change', { delta: `${change > 0 ? '▲ +' : '▼ '}${Math.round(change * 100) / 100} ${currencyName(last.median.currency)}` })) : null,
  ].filter(Boolean));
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
  for (const row of state.rows) row.min = row.mins[mode] ?? '';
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
    onlineOnly: $('online').checked,
    stats: state.rows.filter((r) => r.enabled && r.statId).map((r) => ({ id: r.statId, min: r.min, max: r.max })),
  };
}

const OPTION_IDS = ['useBase', 'useIlvl', 'ilvl', 'useQuality', 'quality', 'useSockets', 'sockets', 'corrupted', 'online'];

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
  renderMods();
}

function showBudget(n) {
  $('budget').textContent = n == null ? '' : tr('status.budget', { n });
}

async function search() {
  if (!state || searching) return;
  searching = true;
  $('search').disabled = true;
  setStatus(null);
  renderPrice();
  const snap = snapshot();
  try {
    const result = await overlay.search(currentSpec());
    lastResult = result;
    shownListings = result.listings;
    const used = state.rows.filter((r) => r.enabled && r.statId).map((r) => ({ key: r.key, min: r.min, max: r.max }));
    history.push({ snap, used, total: result.total, fromCache: result.fromCache, ...result.summary });
    showBudget(result.budget);
    renderCompare();
    renderResults();
  } catch (err) {
    setStatus({ message: errorText(err), isError: true });
  } finally {
    searching = false;
    $('search').disabled = false;
    renderPrice();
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
  const fmt = (p) => (p ? money(p.value, p.currency) : '—');
  history.forEach((h, i) => {
    const prev = history[i - 1];
    const prevKeys = new Set(prev ? prev.used.map((u) => u.key) : []);
    const nowKeys = new Set(h.used.map((u) => u.key));
    const parts = [];
    if (prev) {
      for (const u of h.used) if (!prevKeys.has(u.key)) parts.push(el('div', { class: 'diff-add' }, `+ ${short(textOf(u.key))}`));
      for (const u of prev.used) if (!nowKeys.has(u.key)) parts.push(el('div', { class: 'diff-del' }, `− ${short(textOf(u.key))}`));
    }
    if (!parts.length) parts.push(el('div', { class: 'hint' }, h.used.length ? tr('compare.mods', { n: h.used.length }) : tr('compare.none')));
    tbody.append(el('tr', {
      class: i === history.length - 1 ? 'current' : '',
      title: tr('compare.hint'),
      onclick: () => restore(h.snap),
    },
    el('td', {}, i + 1), el('td', {}, parts), el('td', { class: 'num' }, h.total >= 10000 ? '10000+' : h.total),
    el('td', { class: 'num' }, fmt(h.cheapest)), el('td', { class: 'num strong' }, fmt(h.median))));
  });
}

function timeAgo(iso) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 60) return tr('time.min', { n: mins });
  const hours = Math.round(mins / 60);
  if (hours < 48) return tr('time.h', { n: hours });
  return tr('time.d', { n: Math.round(hours / 24) });
}

function renderResults() {
  const box = $('results');
  box.replaceChildren();
  for (const l of shownListings) {
    const approx = l.price && l.priceBase != null && l.price.currency !== baseCurrency
      ? el('span', { class: 'approx' }, tr('listing.approx', { value: l.priceBase, currency: currencyName(baseCurrency) }))
      : null;
    const node = el('div', { class: 'listing', onclick: () => node.classList.toggle('open') },
      el('div', { class: 'top' },
        el('span', { class: 'price' }, formatPrice(l.price), approx),
        el('span', { class: 'meta' }, [
          l.ilvl ? `iLvl ${l.ilvl}` : null, l.corrupted ? tr('item.corrupted') : null, timeAgo(l.indexed),
        ].filter(Boolean).join(' · '))),
      el('div', { class: 'details' },
        el('div', { class: 'meta' }, [l.name ? `${l.name} — ${l.typeLine}` : l.typeLine, l.account].filter(Boolean).join(' · ')),
        el('ul', {}, l.mods.map((m) => el('li', { class: m.type }, m.text + (m.tier ? ` (${m.tier})` : ''))))));
    box.append(node);
  }
  $('resultsTitle').classList.toggle('hidden', !shownListings.length);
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
    renderResults();
  } catch (err) {
    setStatus({ message: errorText(err), isError: true });
  } finally {
    $('more').disabled = false;
  }
}

// Vuelve a pedir los anuncios en pantalla (otro idioma o divisa). Usa la caché de main.
async function refetchListings() {
  if (!lastResult || !shownListings.length) return;
  try {
    const res = await overlay.listings({ queryId: lastResult.queryId, hashes: lastResult.hashes.slice(0, shownListings.length) });
    shownListings = res.listings;
    lastResult.url = res.url;
    renderResults();
  } catch (err) {
    setStatus({ message: errorText(err), isError: true });
  }
}

// ---------- Apilables ----------
function renderStack() {
  const { item, ninja } = current;
  $('stackName').textContent = item.name;
  $('stackMeta').textContent = [item.categoryLabel, item.stackSize ? `×${item.stackSize}` : null].filter(Boolean).join(' · ');
  const box = $('ninja');
  if (!ninja) {
    box.replaceChildren(el('div', { class: 'hint' }, tr('stack.noNinja')));
  } else {
    const others = Object.entries(ninja.unit).filter(([c]) => c !== baseCurrency && c !== item.staticId);
    box.replaceChildren(
      el('div', { class: 'hint' }, `${tr('stack.ninja')} · ${tr('stack.unit')}`),
      el('div', { class: 'big' }, money(ninja.unit[baseCurrency], baseCurrency)),
      el('div', { class: 'meta' }, others.map(([c, v]) => money(v, c)).join(' · ')),
      item.stackSize > 1 && ninja.total != null
        ? el('div', {}, tr('stack.total', { n: item.stackSize, value: money(ninja.total, baseCurrency) }))
        : null,
    );
  }
  renderOffers();
}

async function loadExchange() {
  $('exchangeBtn').disabled = true;
  setStatus({ key: 'status.searching' });
  try {
    exchange = await overlay.exchange();
    setStatus(null);
    renderOffers();
  } catch (err) {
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
    el('h3', {}, tr('stack.offersTitle')),
    el('div', { class: 'results' }, exchange.offers.map((o) => el('div', { class: 'listing' },
      el('div', { class: 'top' },
        el('span', { class: 'price' }, money(o.per, o.currency),
          o.perBase != null && o.currency !== baseCurrency
            ? el('span', { class: 'approx' }, tr('listing.approx', { value: o.perBase, currency: currencyName(baseCurrency) }))
            : null),
        el('span', { class: 'meta' }, [tr('stack.stock', { n: o.stock }), timeAgo(o.indexed), o.account].filter(Boolean).join(' · ')))))),
  );
}

// ---------- Historial ----------
async function loadHistory() {
  const entries = await overlay.getHistory();
  const tbody = $('historyTable').querySelector('tbody');
  const date = new Intl.DateTimeFormat(lang, { dateStyle: 'short', timeStyle: 'short' });
  tbody.replaceChildren(...entries.map((e) => el('tr', {},
    el('td', {}, e.time ? date.format(new Date(e.time)) : ''),
    el('td', {}, e.name, e.base && e.base !== e.name ? el('div', { class: 'hint' }, e.base) : null),
    el('td', { class: 'num' }, e.listings == null ? '—' : e.listings >= 10000 ? '10000+' : e.listings),
    el('td', { class: 'num' }, money(e.cheapest, e.currency)),
    el('td', { class: 'num' }, money(e.median, e.currency)))));
  $('historyEmpty').classList.toggle('hidden', entries.length > 0);
  $('historyTable').classList.toggle('hidden', entries.length === 0);
}

// ---------- Ajustes ----------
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
  $('contact').value = cfg.contact || '';
  showBudget(cfg.budget);
  renderAll();
}

// ---------- Eventos ----------
overlay.onItem(loadItem);
overlay.onLoading((info) => setStatus({ message: info.message }));
overlay.onError((info) => setStatus({ message: info.message, isError: true }));

$('search').addEventListener('click', search);
$('more').addEventListener('click', more);
$('openWeb').addEventListener('click', () => lastResult && overlay.openUrl(lastResult.url));
$('exchangeBtn').addEventListener('click', loadExchange);
$('exchangeWeb').addEventListener('click', () => exchange && overlay.openUrl(exchange.url));
$('clearCompare').addEventListener('click', () => { history = []; renderCompare(); });
$('minMode').addEventListener('change', (e) => applyMinMode(e.target.value));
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
$('close').addEventListener('click', () => overlay.hide());
$('pin').addEventListener('click', (e) => {
  const on = !e.currentTarget.classList.contains('active');
  e.currentTarget.classList.toggle('active', on);
  overlay.pin(on);
});
$('settingsBtn').addEventListener('click', () => $('settings').classList.toggle('hidden'));
$('league').addEventListener('change', (e) => overlay.setConfig({ league: e.target.value }));
$('lang').addEventListener('change', async (e) => {
  lang = e.target.value;
  renderAll(); // la interfaz cambia ya; los modificadores llegan traducidos desde main
  await overlay.setConfig({ lang });
});
$('baseCurrency').addEventListener('change', (e) => {
  baseCurrency = e.target.value;
  overlay.setConfig({ baseCurrency }); // main rehace el objeto y los precios en la nueva divisa
});
$('position').addEventListener('change', (e) => overlay.setConfig({ position: e.target.value }));
for (const id of ['autoSearch', 'focusOnShow', 'restoreClipboard']) {
  $(id).addEventListener('change', (e) => overlay.setConfig({ [id]: e.target.checked }));
}
$('contact').addEventListener('change', (e) => overlay.setConfig({ contact: e.target.value.trim() }));
$('quit').addEventListener('click', () => overlay.quit());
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
  const btn = e.currentTarget;
  if (!clearArmed) {
    btn.textContent = tr('history.confirmClear');
    clearArmed = setTimeout(() => { clearArmed = null; btn.textContent = tr('history.clear'); }, 4000);
    return;
  }
  clearTimeout(clearArmed);
  clearArmed = null;
  btn.textContent = tr('history.clear');
  await overlay.clearHistory();
  loadHistory();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') overlay.hide();
  else if (e.key === 'Enter' && tab === 'item' && state && !e.target.matches('select, button')) search();
});

applyStaticTexts();
loadSettings();

'use strict';
/* global overlay, I18N */

const $ = (id) => document.getElementById(id);
const GROUPS = ['implicit', 'prefix', 'suffix', 'explicit', 'desecrated', 'fractured', 'crafted', 'enchant', 'rune', 'pseudo'];

let lang = 'en';
let hotkey = '';
let currencyNames = {};
let state = null;      // objeto actual + selección
let history = [];      // búsquedas hechas con este objeto
let lastResult = null; // última búsqueda
let shownListings = []; // anuncios en pantalla
let searching = false;
let status = null;     // {key, params, message, isError}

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

function formatPrice(price) {
  if (!price) return tr('listing.noPrice');
  return `${price.amount} ${currencyNames[price.currency] || price.currency}`;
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
  if (!state) return;
  renderItemHead();
  renderMods();
  renderCompare();
  renderResults();
}

// ---------- Objeto ----------
function loadItem(data) {
  currencyNames = data.currencyNames || {};
  if (data.lang && data.lang !== lang) { lang = data.lang; }

  // Mismo objeto en otro idioma: se conservan selección, comparación y resultados.
  if (data.relocalize && state) {
    state.item = data.item;
    const texts = new Map([...data.mods, ...data.pseudo].map((m) => [m.key, m.text]));
    for (const row of state.rows) if (texts.has(row.key)) row.text = texts.get(row.key);
    renderAll();
    refetchListings();
    return;
  }

  const { item } = data;
  const isUnique = item.rarity === 'unique';
  state = {
    item,
    advanced: data.mods.some((m) => m.affix),
    rows: [
      ...data.mods.map((m) => ({
        ...m,
        enabled: Boolean(m.statId) && !isUnique && ['explicit', 'desecrated', 'fractured', 'crafted'].includes(m.type),
        min: m.defaultMin ?? '',
        max: '',
      })),
      ...data.pseudo.map((p) => ({ ...p, pseudo: true, type: 'pseudo', enabled: false, min: p.defaultMin ?? '', max: '' })),
    ],
  };
  history = [];
  lastResult = null;
  shownListings = [];

  $('empty').classList.add('hidden');
  $('itemView').classList.remove('hidden');
  $('useBase').checked = isUnique || !item.category;
  $('useBase').disabled = isUnique || !item.baseType || !item.category;
  $('useIlvl').checked = false;
  $('ilvl').value = item.itemLevel ?? '';
  $('more').classList.add('hidden');
  $('openWeb').classList.add('hidden');
  setStatus(null);
  renderAll();
  search();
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
  $('title').textContent = item.name || item.typeLine || tr('appTitle');
  $('useBaseLabel').textContent = item.baseType ? tr('opt.useBaseWith', { base: item.baseType }) : tr('opt.useBase');
  document.querySelectorAll('[data-select="prefix"],[data-select="suffix"]').forEach((b) => {
    b.disabled = !state.advanced;
    b.title = state.advanced ? '' : tr('quick.needAdvanced');
  });
}

function renderMods() {
  const box = $('mods');
  box.replaceChildren(el('div', { class: 'mods-head' },
    el('span'), el('span'), el('span', {}, tr('mods.mod')), el('span', {}, tr('mods.min')), el('span', {}, tr('mods.max'))));
  for (const group of GROUPS) {
    const rows = state.rows.filter((r) => groupOf(r) === group);
    if (!rows.length) continue;
    box.append(el('div', { class: 'group-title' }, tr(`group.${group}`)));
    for (const row of rows) {
      const matched = Boolean(row.statId);
      const tierText = row.tier ? ` T${row.tier}` : '';
      box.append(el('div', {
        class: `mod ${row.enabled ? '' : 'off'} ${matched ? '' : 'unmatched'}`,
        title: matched ? (row.modName ? `${row.modName}${tierText}` : '') : tr('mods.unmatched'),
      },
      el('input', {
        type: 'checkbox', checked: row.enabled, disabled: !matched,
        onchange: (e) => { row.enabled = e.target.checked; renderMods(); },
      }),
      el('span', { class: `badge ${group}` }, tr(`badge.${group}`) + tierText),
      el('span', { class: 'text' }, row.text),
      el('input', {
        type: 'number', class: 'num', value: row.min, disabled: !matched, step: 'any',
        oninput: (e) => { row.min = e.target.value; },
      }),
      el('input', {
        type: 'number', class: 'num', value: row.max, disabled: !matched, step: 'any',
        oninput: (e) => { row.max = e.target.value; },
      })));
    }
  }
  if (!state.rows.length) box.append(el('p', { class: 'hint' }, tr('mods.none')));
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

// ---------- Búsqueda ----------
function currentSpec() {
  return {
    useBase: $('useBase').checked,
    ilvlMin: $('useIlvl').checked ? $('ilvl').value : null,
    onlineOnly: $('online').checked,
    stats: state.rows.filter((r) => r.enabled && r.statId).map((r) => ({ id: r.statId, min: r.min, max: r.max })),
  };
}

function snapshot() {
  return {
    rows: state.rows.map((r) => ({ key: r.key, enabled: r.enabled, min: r.min, max: r.max })),
    useBase: $('useBase').checked,
    useIlvl: $('useIlvl').checked,
    ilvl: $('ilvl').value,
    online: $('online').checked,
  };
}

function restore(snap) {
  for (const s of snap.rows) {
    const row = state.rows.find((r) => r.key === s.key);
    if (row) Object.assign(row, { enabled: s.enabled, min: s.min, max: s.max });
  }
  $('useBase').checked = snap.useBase;
  $('useIlvl').checked = snap.useIlvl;
  $('ilvl').value = snap.ilvl;
  $('online').checked = snap.online;
  renderMods();
}

// La API ordena por precio ya convertido a una misma divisa, así que la
// mediana es simplemente el anuncio del medio (en la divisa que pidió el vendedor).
function summarize(listings) {
  const priced = listings.filter((l) => l.price);
  if (!priced.length) return { cheapest: null, median: null };
  return { cheapest: priced[0].price, median: priced[Math.floor((priced.length - 1) / 2)].price };
}

async function search() {
  if (!state || searching) return;
  searching = true;
  $('search').disabled = true;
  setStatus({ key: 'status.searching' });
  const snap = snapshot();
  try {
    const result = await overlay.search(currentSpec());
    lastResult = result;
    shownListings = result.listings;
    const used = state.rows.filter((r) => r.enabled && r.statId).map((r) => ({ key: r.key, min: r.min, max: r.max }));
    history.push({ snap, used, total: result.total, ...summarize(result.listings) });
    setStatus(result.total ? null : { key: 'status.noResults' });
    renderCompare();
    renderResults();
  } catch (err) {
    setStatus({ message: errorText(err), isError: true });
  } finally {
    searching = false;
    $('search').disabled = false;
  }
}

function short(text) {
  return text.length > 34 ? `${text.slice(0, 32)}…` : text;
}

function renderCompare() {
  $('compareWrap').classList.toggle('hidden', history.length === 0);
  const tbody = $('compare').querySelector('tbody');
  tbody.replaceChildren();
  const textOf = (key) => (state.rows.find((r) => r.key === key) || { text: key }).text;
  history.forEach((h, i) => {
    const prev = history[i - 1];
    const prevKeys = new Set(prev ? prev.used.map((u) => u.key) : []);
    const nowKeys = new Set(h.used.map((u) => u.key));
    const parts = h.used.map((u) => el('div', { class: prev && !prevKeys.has(u.key) ? 'diff-add' : '' },
      `${short(textOf(u.key))}${u.min !== '' ? ` ≥${u.min}` : ''}${u.max !== '' ? ` ≤${u.max}` : ''}`));
    if (prev) {
      for (const u of prev.used) if (!nowKeys.has(u.key)) parts.push(el('div', { class: 'diff-del' }, short(textOf(u.key))));
    }
    if (!parts.length) parts.push(el('div', { class: 'hint' }, tr('compare.none')));
    tbody.append(el('tr', {
      class: i === history.length - 1 ? 'current' : '',
      onclick: () => restore(h.snap),
    },
    el('td', {}, i + 1), el('td', {}, parts), el('td', {}, h.total >= 10000 ? '10000+' : h.total),
    el('td', {}, h.cheapest ? formatPrice(h.cheapest) : '—'), el('td', {}, h.median ? formatPrice(h.median) : '—')));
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
    box.append(el('div', { class: 'listing' },
      el('div', { class: 'top' },
        el('span', { class: 'price' }, formatPrice(l.price)),
        el('span', { class: 'meta' }, [
          l.ilvl ? `iLvl ${l.ilvl}` : null, l.corrupted ? tr('item.corrupted') : null,
          timeAgo(l.indexed), l.account,
        ].filter(Boolean).join(' · '))),
      el('div', { class: 'meta' }, l.name ? `${l.name} — ${l.typeLine}` : l.typeLine),
      el('ul', {}, l.mods.map((m) => el('li', { class: m.type }, m.text + (m.tier ? ` (${m.tier})` : ''))))));
  }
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

// Vuelve a pedir los anuncios en pantalla en el idioma nuevo.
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

// ---------- Ajustes ----------
async function loadSettings() {
  const cfg = await overlay.getConfig();
  lang = cfg.lang;
  hotkey = cfg.hotkey;
  $('lang').replaceChildren(...cfg.langs.map((l) => el('option', { value: l.id, selected: l.id === cfg.lang }, l.label)));
  $('league').replaceChildren(...cfg.leagues.map((l) => el('option', { value: l, selected: l === cfg.league }, l)));
  $('contact').value = cfg.contact || '';
  renderAll();
}

// ---------- Eventos ----------
overlay.onItem(loadItem);
overlay.onLoading((info) => setStatus({ message: info.message }));
overlay.onError((info) => setStatus({ message: info.message, isError: true }));

$('search').addEventListener('click', search);
$('more').addEventListener('click', more);
$('openWeb').addEventListener('click', () => lastResult && overlay.openUrl(lastResult.url));
$('clearCompare').addEventListener('click', () => { history = []; renderCompare(); });
document.querySelectorAll('[data-select]').forEach((b) => b.addEventListener('click', () => quickSelect(b.dataset.select)));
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
$('contact').addEventListener('change', (e) => overlay.setConfig({ contact: e.target.value.trim() }));
$('quit').addEventListener('click', () => overlay.quit());

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') overlay.hide();
  else if (e.key === 'Enter' && state && !e.target.matches('select')) search();
});

applyStaticTexts();
loadSettings();

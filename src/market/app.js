'use strict';
/* global market, combo, I18N, ICONS, POE, UI */
// Web de mercado: búsqueda completa de objetos (como la web oficial de trade), cambio de divisas
// y búsquedas recientes. Los objetos copiados en el juego con Ctrl+C llegan aquí solos.

const M = POE.market;
const $ = (id) => document.getElementById(id);
const { el, errorText, highlight, replay, picture, coin, tierClass, listingTierChip, avatar } = UI;
const icon = (name, size, cls) => ICONS.icon(name, size, cls);

const PAGE = 10;               // anuncios por petición
const MAX_RECENT = 40;
const RESTORE_MS = 30 * 60e3;  // al volver a abrir la página se recuperan los resultados recientes
const STATUSES = ['available', 'securable', 'onlineleague', 'online', 'any'];
const SORTS = ['price:asc', 'price:desc', 'indexed:desc', 'ilvl:desc', 'dps:desc', 'pdps:desc', 'edps:desc', 'ar:desc', 'ev:desc', 'es:desc'];
const EXPLICIT = ['explicit', 'desecrated', 'fractured', 'crafted'];

let lang = I18N.normalizeLang(navigator.language);
let data = null;               // filtros, objetos, atributos, divisas y ligas (market.data)
let itemIndex = [];
let statIndex = [];
let statTexts = new Map();     // id de atributo -> su entrada en statIndex (texto con «#»)
let currencyNames = {};
let currencyImages = {};
let baseCurrency = 'exalted';
let extraCurrencies = [];     // otras divisas en las que se ven también los precios
let league = '';
let version = null;

let view = 'search';
let form = M.emptyForm();
let copied = null;             // último objeto copiado, si el formulario viene de él
let result = null;             // última búsqueda: {queryId, hashes, total, listings, similar, used...}
let searching = null;          // null | 'exact' | 'similar'
let failure = null;            // mensaje del último error de búsqueda
let run = 0;                   // si empieza otra búsqueda, la anterior se descarta
let openGroups = new Set(['type_filters']);
let panelOpen = true;
let exchange = { want: [], have: [], minimum: '', result: null, busy: false, failure: null, ninja: null };
let recent = [];
let toastTimer = null;

const tr = (key, params) => I18N.t(lang, key, params);
const currencyName = (id) => currencyNames[id] || id;
const { fmtNum, moneyNode, moneyText, inMain, pricesIn, alsoNode, approxNode, timeAgo } = UI.format({
  lang: () => lang, currencyName, tr, currencies: () => [baseCurrency, ...extraCurrencies],
});
const many = (n) => (n >= 10000 ? '10000+' : fmtNum(n));

// ---------- Memoria del navegador ----------
const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(`market.${key}`)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(`market.${key}`, JSON.stringify(value)); } catch { /* sin sitio o sin permiso */ } },
};
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 300);
}
function saveNow() {
  clearTimeout(saveTimer);
  store.set('session', {
    time: Date.now(), view, form, copied, league, openGroups: [...openGroups], panelOpen,
    result: result && { ...result, listings: result.listings.slice(0, 30) },
    exchange: { want: exchange.want, have: exchange.have, minimum: exchange.minimum },
  });
}

// ---------- Avisos ----------
function toast(message, isError = false) {
  const box = $('toast');
  clearTimeout(toastTimer);
  box.classList.toggle('hidden', !message);
  if (!message) return;
  box.classList.toggle('error', isError);
  box.replaceChildren(icon(isError ? 'alert' : 'check', 16), el('span', {}, message));
  replay(box, 'pop');
  toastTimer = setTimeout(() => toast(null), isError ? 8000 : 3500);
}

let connection = null;
let bootFailed = false;
let paused = false;
function renderNotice() {
  const box = $('notice');
  const key = { on: 'market.connected', off: 'market.reconnecting', expired: 'market.expired' }[connection];
  $('link').className = `link-dot ${paused ? 'on' : connection || ''}`;
  $('link').title = key && !paused ? tr(key) : '';
  $('link').setAttribute('aria-label', $('link').title);
  const lost = connection === 'off' || connection === 'expired';
  box.classList.toggle('hidden', !paused && !lost);
  box.classList.toggle('bad', !paused && lost);
  if (paused) box.replaceChildren(icon('info', 15), el('span', {}, tr('market.paused')), el('button', { class: 'mini', onclick: () => market.resume() }, tr('market.resume')));
  else if (lost) box.replaceChildren(icon('alert', 15), el('span', {}, tr(key)));
}

async function copyText(text) {
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    // Sin https (por la red local) no hay portapapeles moderno: se usa el de antes.
    const area = el('textarea', { class: 'offscreen' });
    area.value = text;
    document.body.append(area);
    area.select();
    ok = document.execCommand('copy');
    area.remove();
  }
  toast(tr(ok ? 'market.copied' : 'market.copyFailed'), !ok);
}

// ---------- Textos ----------
function applyTexts() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-i18n]').forEach((n) => { n.textContent = tr(n.dataset.i18n); });
  document.querySelectorAll('[data-i18n-title]').forEach((n) => { n.title = tr(n.dataset.i18nTitle); });
  $('status').replaceChildren(...STATUSES.map((s) => el('option', { value: s }, tr(`market.status.${s}`))));
}

function showView(name) {
  view = name;
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  for (const [id, v] of [['viewSearch', 'search'], ['viewExchange', 'exchange'], ['viewRecent', 'recent']]) $(id).classList.toggle('hidden', v !== name);
  if (name === 'recent') renderRecent();
  renderTitle();
  save();
}

// ---------- Datos de GGG ----------
async function loadData() {
  data = await market.data();
  lang = data.lang;
  baseCurrency = data.baseCurrency;
  extraCurrencies = data.extraCurrencies || [];
  itemIndex = M.indexItems(data.items);
  statIndex = M.indexStats(data.stats);
  statTexts = new Map(statIndex.flatMap((s) => s.ids.map((id) => [id, s])));
  currencyNames = Object.fromEntries(data.statics.flatMap((g) => g.entries));
  currencyImages = Object.fromEntries(data.statics.flatMap((g) => g.entries.map(([id, , image]) => [id, image])));
  if (!data.leagues.includes(league)) league = data.league;
  applyTexts();
  ICONS.hydrate();
  $('league').replaceChildren(...data.leagues.map((l) => el('option', { value: l, selected: l === league }, l)));
  showBudget(data.budget);
}
const showBudget = (n) => UI.renderBudget($('budget'), n, tr('budget.short', { n }));

// ---------- Formulario: objeto ----------
const termText = (term) => (!term ? '' : term.free || [term.name, term.type].filter(Boolean).join(' '));

let itemCombo = null;
function renderFinder() {
  itemCombo = combo({
    placeholder: tr('market.itemPlaceholder'),
    text: termText(form.term),
    keep: true,
    empty: tr('market.noMatches'),
    find(text) {
      const labels = Object.fromEntries(data.items.map((g) => [g.id, g.label]));
      const found = M.find(itemIndex, text, { by: 'group' }).map((e) => ({
        value: { name: e.name, type: e.type, disc: e.disc, lang: data.lang },
        text: e.text,
        group: labels[e.group],
        nodes: e.unique ? [el('span', { class: 'rarity-unique' }, e.name), ' ', el('span', { class: 'hint' }, e.type), e.disc ? el('span', { class: 'chip' }, e.disc) : null]
          : [e.text, e.disc ? el('span', { class: 'chip' }, e.disc) : null],
      }));
      const free = text.trim();
      return [...found, { value: { free, lang: data.lang }, text: free, group: found.length ? ' ' : null, nodes: [icon('search', 13), tr('market.freeText', { text: free })] }];
    },
    onPick(term) {
      form.term = term;
      // El objeto elegido ya dice de qué tipo es: con otra categoría no saldría nada.
      if (!term.free && form.filters.type_filters) delete form.filters.type_filters.category;
      if (term.name && form.filters.type_filters) delete form.filters.type_filters.rarity;
      changed();
      renderFilters();
      renderQuick();
      renderSubject();
    },
    onClear() { form.term = null; changed(); renderQuick(); renderSubject(); },
  });
  $('itemSlot').replaceChildren(itemCombo.node);
  $('status').value = form.status;
}

// ---------- Formulario: filtros de GGG ----------
const groupsOfFilters = () => data.filters.filter((g) => g.id !== 'status_filters');
const optionText = (filter, id) => {
  const o = filter.option && filter.option.options.find((x) => (x.id ?? '') === (id ?? ''));
  return o ? o.text : id;
};

function filterValue(groupId, filterId) { return (form.filters[groupId] || {})[filterId] || {}; }
function setFilter(groupId, filterId, patch) {
  const group = form.filters[groupId] || (form.filters[groupId] = {});
  const next = { ...group[filterId], ...patch };
  if (M.cleanFilter(next)) group[filterId] = next; else delete group[filterId];
  changed();
  renderFilterSummaries();
}

// Filtros puestos de un grupo, en palabras: «Corrupto: No · Calidad ≥ 20».
function activeFilters(group) {
  return group.filters.flatMap((f) => {
    const v = M.cleanFilter(filterValue(group.id, f.id));
    if (!v) return [];
    const parts = [];
    if (v.option) parts.push(optionText(f, v.option));
    if (v.input) parts.push(v.input);
    if (v.min !== undefined && v.max !== undefined) parts.push(`${v.min}–${v.max}`);
    else if (v.min !== undefined) parts.push(`≥ ${v.min}`);
    else if (v.max !== undefined) parts.push(`≤ ${v.max}`);
    return [`${f.text}${v.option || v.input ? ':' : ''} ${parts.join(' ')}`];
  });
}

const numberInput = (value, placeholder, oninput, label) => el('input', {
  type: 'number', class: 'num', step: 'any', value, placeholder, 'aria-label': `${label} (${placeholder})`, oninput: (e) => oninput(e.target.value),
});

function filterField(group, f) {
  const value = filterValue(group.id, f.id);
  const set = (patch) => setFilter(group.id, f.id, patch);
  const controls = [];
  if (f.id === 'category') {
    const c = combo({
      placeholder: tr('market.anyCategory'),
      label: f.text,
      text: value.option ? optionText(f, value.option) : '',
      keep: true, strict: true, openEmpty: true,
      empty: tr('market.noMatches'),
      find: (text) => f.option.options.filter((o) => o.id && M.normalize(text).split(' ').every((w) => M.normalize(o.text).includes(w)))
        .map((o) => ({ value: o.id, text: o.text, nodes: [icon(ICONS.glyphFor(o.id), 14), o.text] })),
      onPick: (option) => { set({ option }); renderQuick(); renderSubject(); },
      onClear: () => { set({ option: '' }); renderQuick(); renderSubject(); },
    });
    controls.push(c.node);
  } else if (f.option) {
    controls.push(el('select', { 'aria-label': f.text, onchange: (e) => set({ option: e.target.value }) },
      f.option.options.map((o) => el('option', { value: o.id ?? '', selected: (o.id ?? '') === (value.option ?? '') }, o.text))));
  }
  if (f.input) {
    controls.push(el('input', { type: 'text', 'aria-label': f.text, placeholder: f.input.placeholder || '', value: value.input || '', oninput: (e) => set({ input: e.target.value }) }));
  }
  if (f.minMax) {
    controls.push(numberInput(value.min ?? '', tr('mods.min'), (min) => set({ min }), f.text), numberInput(value.max ?? '', tr('mods.max'), (max) => set({ max }), f.text));
  }
  return el('div', { class: `field ${f.fullSpan ? 'full' : ''}`, title: f.tip || '' },
    el('span', { class: 'field-label' }, f.text), el('div', { class: 'field-controls' }, controls));
}

function renderFilters() {
  $('filterCol').replaceChildren(...groupsOfFilters().map((group) => {
    const box = el('details', { class: 'filter-group', 'data-group': group.id, open: openGroups.has(group.id) },
      el('summary', {}, el('span', { class: 'fg-title' }, group.title), el('span', { class: 'fg-active hint' }),
        el('button', {
          type: 'button', class: 'icon fg-clear', title: tr('market.clearFilter'),
          onclick: (e) => { e.preventDefault(); delete form.filters[group.id]; changed(); renderFilters(); renderQuick(); renderSubject(); },
        }, icon('close', 13))),
      el('div', { class: 'fields' }, group.filters.map((f) => filterField(group, f))));
    box.addEventListener('toggle', () => {
      if (box.open) openGroups.add(group.id); else openGroups.delete(group.id);
      save();
    });
    return box;
  }));
  renderFilterSummaries();
}
function renderFilterSummaries() {
  for (const group of groupsOfFilters()) {
    const box = $('filterCol').querySelector(`[data-group="${group.id}"]`);
    const active = activeFilters(group);
    box.classList.toggle('used', active.length > 0);
    box.querySelector('.fg-active').textContent = active.join(' · ');
    box.querySelector('.fg-active').title = active.join('\n');
  }
}

// ---------- Formulario: atributos ----------
function boundInputs(row, onChange, label = row.text) {
  return ['min', 'max'].map((side) => el('label', { class: 'bound' }, el('span', {}, side === 'min' ? '≥' : '≤'),
    el('input', {
      type: 'number', class: 'num', step: 'any', value: row[side] ?? '', placeholder: tr(`mods.${side}`), 'aria-label': `${label} (${tr(`mods.${side}`)})`,
      oninput: (e) => { row[side] = e.target.value; onChange(); },
    })));
}

function statRow(group, row) {
  const badge = row.kind === 'explicit' && row.affix ? row.affix : row.kind;
  const node = el('div', { class: `mod ${badge} ${row.on ? 'on' : 'off'}` },
    el('input', { type: 'checkbox', checked: row.on, 'aria-label': row.text, onchange: (e) => { row.on = e.target.checked; changed(); renderStats(); } }),
    el('span', { class: 'badge', title: tr(`group.${badge}`) === `group.${badge}` ? '' : tr(`group.${badge}`) }, tr(`badge.${badge}`)),
    el('div', { class: 'text', onclick: () => { row.on = !row.on; changed(); renderStats(); } }, highlight(row.text),
      row.tier ? el('span', { class: `tier ${tierClass(row.tier)} ${row.tierAmbiguous ? 'maybe' : ''}`, title: row.tierRange || '' }, `T${row.tier}${row.tierMerged ? '+' : row.tierAmbiguous ? '?' : ''}`) : null),
    seenChip(row),
    boundInputs(row, changed),
    el('button', { type: 'button', class: 'icon', title: tr('market.remove'), onclick: () => { group.rows.splice(group.rows.indexOf(row), 1); changed(); renderStats(); } }, icon('close', 13)));
  return node;
}

// Con objetos parecidos: en cuántos de los anuncios mostrados aparece este atributo.
function seenChip(row) {
  if (!row.on || !isSimilar() || !result.listings.length) return el('span');
  const i = result.used.findIndex((u) => u.id === row.id);
  if (i < 0) return el('span');
  const all = result.listings.map((l) => POE.query.matchStats(l.mods, result.used)[i]);
  if (all[0] === null) return el('span');
  const n = all.filter((m) => m === 'yes').length;
  return el('span', { class: `seen ${n ? '' : 'none'}`, title: tr('similar.count', { n, of: all.length }) }, `${n}/${all.length}`);
}

function addStat(group, entry, min = '') {
  const there = group.rows.find((r) => M.rowIds(r).includes(entry.id));
  if (there) Object.assign(there, { on: true, ...(min !== '' ? { min } : {}) });
  else group.rows.push(M.newRow(entry, min));
  changed();
}

function statGroup(group, index) {
  const used = M.activeRows(group).length;
  const adder = combo({
    placeholder: tr('market.addStat'),
    empty: tr('market.noMatches'),
    find: (text) => M.find(statIndex, text, { by: 'kind', limit: 80 }).map((e) => ({ value: e, group: e.label, nodes: highlight(e.text) })),
    onPick(entry) {
      addStat(group, entry);
      renderStats();
      // El cursor pasa al mínimo del atributo recién añadido.
      const at = group.rows.findIndex((r) => M.rowIds(r).includes(entry.id));
      const input = $('statCol').children[index].querySelectorAll('.mod')[at].querySelector('.bound input');
      if (/#/.test(entry.text)) input.focus(); else $('statCol').children[index].querySelector('.combo-input').focus();
    },
  });
  const type = el('select', {
    class: 'group-type', 'aria-label': tr('market.stats'),
    onchange: (e) => { group.type = e.target.value; if (group.type === 'count' && group.min === '') group.min = 1; changed(); renderStats(); },
  }, M.GROUP_TYPES.map((t) => el('option', { value: t, selected: t === group.type }, tr(`market.type.${t}`))));
  const quick = index === 0 && copied && copied.kind === 'item' && group.rows.length > 0;
  return el('div', { class: `stat-group is-${group.type}` },
    el('div', { class: 'stat-head' }, type,
      group.type === 'count' ? el('span', { class: 'count-range', title: tr('market.countHint') }, boundInputs(group, changed, tr('market.countHint'))) : null,
      el('span', { class: 'count' }, group.rows.length ? `${used}/${group.rows.length}` : ''),
      quick ? el('div', { class: 'seg push' },
        el('button', { type: 'button', onclick: () => selectAll(group, true) }, tr('quick.all')),
        el('button', { type: 'button', onclick: () => selectAll(group, false) }, tr('quick.none'))) : null,
      quick ? el('div', { class: 'seg', title: tr('opt.minMode') }, ['pct', 'tier', 'exact'].map((mode) => el('button', {
        type: 'button', class: copied.minMode === mode ? 'active' : '', disabled: mode === 'tier' && !copied.mods.some((m) => m.tierMin != null),
        onclick: () => applyMinMode(group, mode),
      }, tr(`min.${mode}`)))) : null,
      form.groups.length > 1 ? el('button', {
        type: 'button', class: `icon ${quick ? '' : 'push'}`, title: tr('market.removeGroup'),
        onclick: () => { form.groups.splice(index, 1); changed(); renderStats(); },
      }, icon('trash', 14)) : null),
    el('div', { class: 'mods' }, group.rows.map((row) => statRow(group, row))),
    adder.node);
}

function selectAll(group, on) {
  for (const row of group.rows) row.on = on && EXPLICIT.includes(row.kind);
  changed();
  renderStats();
}
function applyMinMode(group, mode) {
  copied.minMode = mode;
  market.setMinMode(mode).catch(() => {});
  for (const row of group.rows) if (row.mins) row.min = row.mins[mode] ?? '';
  changed();
  renderStats();
}

function renderStats() {
  $('statCol').replaceChildren(...form.groups.map(statGroup), el('button', {
    type: 'button', class: 'ghost add-group', onclick: () => { form.groups.push(M.emptyGroup(form.groups.length ? 'count' : 'and')); changed(); renderStats(); },
  }, icon('plus', 14), tr('market.addGroup')));
  renderSort();
}

// Botones rápidos del objeto copiado: base exacta, nivel, calidad y engarces.
function renderQuick() {
  const box = $('quick');
  const on = Boolean(copied && copied.kind === 'item');
  box.classList.toggle('hidden', !on);
  if (!on) return;
  const { item } = copied;
  const chips = [];
  const toggle = (active, text, onclick) => chips.push(el('button', { type: 'button', class: `toggle ${active ? 'active' : ''}`, 'aria-pressed': String(active), onclick }, icon(active ? 'check' : 'plus', 13), text));
  const again = () => { changed(); renderFinder(); renderFilters(); renderQuick(); renderSubject(); };
  if (item.rarity !== 'unique' && item.baseType && item.category) {
    const exact = Boolean(form.term && form.term.type === item.baseType);
    toggle(exact, tr('opt.useBaseWith', { base: item.baseType }), () => { M.setExactBase(form, copied, !exact); again(); });
  }
  const minimum = (groupId, filterId, text, value) => {
    if (!value) return;
    const active = String(filterValue(groupId, filterId).min ?? '') === String(value);
    toggle(active, `${text} ${value}`, () => { setFilter(groupId, filterId, { min: active ? '' : value }); again(); });
  };
  minimum('type_filters', 'ilvl', tr('opt.ilvl'), item.itemLevel);
  minimum('type_filters', 'quality', tr('opt.quality'), item.quality);
  minimum('equipment_filters', 'rune_sockets', tr('opt.sockets'), item.sockets);
  box.replaceChildren(el('span', { class: 'hint' }, tr('market.quickItem')), ...chips);
}

function renderForm() {
  renderFinder();
  renderQuick();
  renderFilters();
  renderStats();
  renderPanel();
}
function renderPanel() {
  $('panel').classList.toggle('hidden', !panelOpen);
  $('togglePanel').querySelector('span').textContent = tr(panelOpen ? 'market.hideFilters' : 'market.showFilters');
}

// El formulario ha cambiado: se guarda y el botón Buscar avisa de que los resultados son de antes.
function changed() {
  $('search').classList.toggle('pending', Boolean(result) && JSON.stringify(M.toBody(form)) !== result.body);
  save();
}

function clearForm() {
  form = { ...M.emptyForm(), status: form.status };
  copied = null;
  result = null;
  failure = null;
  searching = null;
  run++;
  renderForm();
  renderAll();
  changed();
  itemCombo.input.focus();
}

// ---------- Búsqueda ----------
const isSimilar = () => Boolean(result && !searching && result.similar && result.similar.kind === 'partial');

async function search({ similar = Boolean(copied && copied.kind === 'item'), scroll = true } = {}) {
  const mine = ++run;
  const body = M.toBody(form);
  const used = form.groups.filter((g) => ['and', 'count'].includes(g.type)).flatMap(M.activeRows).map((r) => ({ id: r.id, ids: r.ids, min: r.min, max: r.max, text: r.text }));
  const snapshot = JSON.parse(JSON.stringify(form));
  searching = 'exact';
  failure = null;
  renderSummary();
  renderResults();
  if (scroll) showResults();
  try {
    const found = await market.search({
      body, league, lang: M.siteLang(form, data.lang), similar: similar && M.canRelax(form), itemId: copied ? copied.id : null,
    }, (phase) => { if (mine === run) { searching = phase; renderSummary(); renderResults(); } });
    if (mine !== run) return;
    result = { ...found, body: JSON.stringify(body), used, sort: form.sort, time: Date.now() };
    remember(snapshot);
  } catch (err) {
    if (mine !== run) return;
    failure = errorText(err);
    result = null;
  }
  searching = null;
  if (result) showBudget(result.budget);
  renderAll();
  renderStats();
  changed();
}

// Tras buscar, los resultados a la vista (si el formulario los tapa).
function showResults(box = document.querySelector('.right')) {
  if (box.closest('.side') && view === 'search') return;
  if (box.getBoundingClientRect().top > window.innerHeight * 0.6) box.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

async function more() {
  const mine = run;
  $('more').disabled = true;
  try {
    const at = result.listings.length;
    const { listings, rates } = await market.listings({ queryId: result.queryId, league: result.league, hashes: result.hashes.slice(at, at + PAGE) });
    if (mine !== run) return;
    result.listings = result.listings.concat(listings);
    result.rates = { ...result.rates, ...rates };
    // Alguno se puede haber vendido: que el botón no se quede pidiendo los mismos.
    result.hashes = [...result.listings.map((l) => l.id), ...result.hashes.slice(at + PAGE)];
    renderResults(at);
    if (isSimilar()) renderStats();
    save();
  } catch (err) {
    toast(errorText(err), true);
  } finally {
    $('more').disabled = false;
  }
}

// Los mismos anuncios en otro idioma: no gasta una búsqueda.
async function refetch() {
  if (!result || !result.listings.length) return;
  const mine = run;
  try {
    const all = [];
    let { rates } = result;
    for (let i = 0; i < Math.min(result.listings.length, 30); i += PAGE) {
      const ids = result.listings.slice(i, i + PAGE).map((l) => l.id);
      const got = await market.listings({ queryId: result.queryId, league: result.league, hashes: ids });
      all.push(...got.listings);
      rates = { ...rates, ...got.rates };
    }
    if (mine !== run) return;
    Object.assign(result, { listings: all, rates });
    renderAll();
  } catch (err) {
    toast(errorText(err), true);
  }
}

// ---------- Objeto y precio (barra fija) ----------
function subjectOf(f) {
  const category = ((f.filters.type_filters || {}).category || {}).option;
  const categories = data.filters.flatMap((g) => g.filters).find((x) => x.id === 'category');
  return { text: termText(f.term) || (category ? optionText(categories, category) : tr('market.anyItem')), category, unique: Boolean(f.term && f.term.name) };
}

const chip = (text, cls = '') => el('span', { class: `chip ${cls}` }, text);

function renderSubject() {
  const box = $('subject');
  if (copied && copied.kind === 'item') {
    const { item } = copied;
    const rarity = item.rarity || 'normal';
    const base = item.name ? item.baseType || item.typeLine : '';
    box.replaceChildren(
      el('div', { class: 'glyph', 'data-rarity': rarity }, picture(item.image, icon(ICONS.glyphFor(item.category), 22))),
      el('div', { class: 'subject-text' },
        el('div', { class: `subject-name rarity-${rarity}` }, item.name || item.typeLine || ''),
        el('div', { class: 'chips' }, base ? el('span', { class: 'hint' }, base) : null,
          item.itemLevel ? chip(`iLvl ${item.itemLevel}`) : null, item.quality ? chip(`Q ${item.quality}%`) : null,
          item.corrupted ? chip(tr('item.corrupted'), 'bad') : null, item.unidentified ? chip(tr('item.unidentified'), 'warn') : null)));
    return;
  }
  const s = subjectOf(form);
  box.replaceChildren(
    el('div', { class: 'glyph', 'data-rarity': s.unique ? 'unique' : 'normal' }, icon(s.category ? ICONS.glyphFor(s.category) : 'search', 22)),
    el('div', { class: 'subject-text' }, el('div', { class: `subject-name ${s.unique ? 'rarity-unique' : ''}` }, s.text)));
}

// rates: para verlo también en las demás divisas elegidas.
const bigPrice = (label, p, cls = '', rates = null) => el('div', { class: `stat ${cls}` }, el('div', { class: 'label' }, label),
  el('div', { class: 'value' }, p ? [el('span', { class: 'amount' }, fmtNum(p.value)), el('span', { class: 'cur' }, coin(p.currency), currencyName(p.currency))] : el('span', { class: 'amount' }, '—')),
  p ? alsoNode(pricesIn(p.value, p.currency, rates)) : null);

function renderSummary() {
  renderSubject();
  const box = $('prices');
  $('summary').classList.toggle('busy', Boolean(searching));
  const info = [];
  if (searching) info.push(el('div', {}, tr(searching === 'similar' ? 'similar.searching' : 'price.searching')));
  else if (result) {
    const level = result.total >= 40 ? 'high' : result.total >= 10 ? 'mid' : 'low';
    info.push(el('div', { class: `liq ${level}` }, el('i'), tr('price.listings', { n: many(result.total) })));
    if (result.fromCache) info.push(el('div', { class: 'hint', title: tr('status.cached') }, tr('price.cached')));
  }
  const s = result && result.summary;
  box.replaceChildren(...(result && s && s.median
    ? [bigPrice(tr('compare.cheapest'), inMain(s.cheapest, result.rates), 'first', result.rates), bigPrice(tr('price.median'), inMain(s.median, result.rates), '', result.rates)] : []),
  el('div', { class: 'price-info' }, info));
  $('openTrade').classList.toggle('hidden', !result);
  renderTitle();
}

function renderTitle() {
  const parts = [];
  if (view === 'search' && data) {
    if (result && result.summary && result.summary.median) parts.push(moneyText(inMain(result.summary.median, result.rates)));
    if (copied || result) parts.push(copied && copied.item ? copied.item.name || copied.item.typeLine : subjectOf(form).text);
  }
  document.title = [...parts, `${tr('market.title')} PoE2`].join(' · ');
}

function renderSort() {
  const category = ((form.filters.type_filters || {}).category || {}).option || '';
  const stats = new Map();
  for (const r of form.groups.filter((g) => g.type !== 'not').flatMap(M.activeRows)) {
    const entry = statTexts.get(r.id);
    if (!entry || r.kind === 'skill') continue;
    // Con varias variantes solo se ordena si se sabe cuál es la del objeto.
    let { id } = r;
    if (r.ids) id = !entry.local ? null : /^(weapon|armour)/.test(category) ? entry.local : r.ids.find((x) => x !== entry.local);
    if (id) stats.set(`stat.${id}:desc`, entry.text);
  }
  const known = SORTS.includes(form.sort) || stats.has(form.sort);
  if (!known) form.sort = 'price:asc';
  const option = (value, text) => el('option', { value, selected: value === form.sort }, text);
  $('sort').replaceChildren(...SORTS.map((s) => option(s, tr(`market.sort.${s}`))),
    ...(stats.size ? [el('optgroup', { label: tr('market.sortStats') }, [...stats].map(([value, text]) => option(value, text)))] : []));
}

// ---------- Resultados ----------
function renderSimilar() {
  const box = $('similar');
  const s = !searching && result && result.similar;
  box.classList.toggle('hidden', !s);
  if (s) box.replaceChildren(icon('info', 15), el('span', {}, `${tr(`similar.${s.kind}`, s)} ${s.kind === 'partial' ? tr('similar.tip') : ''}`));
}

// Propiedad del objeto. GGG indica cómo se escribe: 0 «nombre: valor», 1 «valor nombre», 3 «texto con {0}».
function propText({ name, values, mode }) {
  if (!values.length) return [name];
  if (mode === 3) return [name.replace(/\{(\d+)\}/g, (_, n) => values[n] ?? '')];
  const value = el('b', { class: 'v' }, values.join(', '));
  return mode === 1 ? [value, ' ', name] : [`${name}: `, value];
}

function listingCard(l, i) {
  const usedStats = new Set(result.used.flatMap(M.rowIds));
  const match = isSimilar() ? POE.query.matchStats(l.mods, result.used) : [];
  const known = match.filter((m) => m !== null);
  const mod = (m) => el('li', { class: `${m.type} ${usedStats.has(m.statId) ? 'wanted' : ''}` },
    m.tier ? listingTierChip(m.tier) : el('span', { class: 'tier-gap' }),
    el('span', { class: 'mod-text' }, highlight(m.text)),
    m.statId && statTexts.has(m.statId) ? el('button', {
      class: 'icon add', title: tr('market.addFilter'),
      onclick: () => {
        addStat(form.groups[0] || (form.groups[0] = M.emptyGroup()), { id: m.statId, text: statTexts.get(m.statId).text, kind: m.statId.split('.')[0] }, m.value > 0 ? m.value : '');
        renderStats();
        toast(tr('market.added', { text: m.text }));
      },
    }, icon('plus', 12)) : null);
  const missing = match.flatMap((m, k) => (m === 'no' || m === 'low'
    ? [el('li', { class: 'missing' }, el('span', { class: 'tier-gap' }), el('span', {}, `${tr(m === 'no' ? 'similar.missing' : 'similar.low')}: ${result.used[k].text}`))] : []));
  const flags = [
    l.corrupted ? chip(tr('item.corrupted'), 'bad') : null,
    l.unidentified ? chip(tr('item.unidentified'), 'warn') : null,
    ...l.flags.map((f) => chip(tr(`market.flag.${f}`))),
  ];
  const [kind, ...props] = l.props;
  const approx = l.price ? approxNode(pricesIn(l.price.amount, l.price.currency, result.rates)) : null;
  const online = l.online === 'afk' ? 'afk' : l.online ? 'online' : 'offlineSeller';
  const card = el('article', { class: 'card', 'data-rarity': l.rarity },
    el('div', { class: 'card-item' },
      el('div', { class: 'card-head' }, l.image ? el('div', { class: 'card-pic' }, picture(l.image)) : null,
        el('div', { class: 'card-title' },
          el('div', { class: `card-name rarity-${l.rarity}` }, l.name || l.typeLine),
          l.name ? el('div', { class: 'card-base' }, l.typeLine) : null,
          el('div', { class: 'chips' }, l.ilvl ? chip(`iLvl ${l.ilvl}`) : null, l.quantity ? chip(`×${l.quantity}`) : null,
            l.sockets ? chip(`${tr('opt.sockets').replace(/\s*≥\s*$/, '')} ${l.sockets}`) : null, flags))),
      el('ul', { class: 'props' }, (kind && kind.values.length ? l.props : props).map((p) => el('li', {}, propText(p)))),
      l.dps.total ? el('div', { class: 'chips dps' }, chip(tr('market.dps', { n: fmtNum(l.dps.total) }), 'strong'),
        l.dps.physical ? chip(tr('market.pdps', { n: fmtNum(l.dps.physical) })) : null, l.dps.elemental ? chip(tr('market.edps', { n: fmtNum(l.dps.elemental) })) : null) : null,
      l.requirements.length ? el('div', { class: 'hint' }, `${tr('market.requires')}: ${l.requirements.map((r) => propText({ ...r, mode: r.mode }).map((n) => (n.nodeType ? n.textContent : n)).join('').replace(': ', ' ')).join(', ')}`) : null),
    el('ul', { class: 'card-mods' }, l.skills.map((s) => el('li', { class: 'skill' }, el('span', { class: 'tier-gap' }), el('span', { class: 'mod-text' }, propText(s)))), l.mods.map(mod), missing),
    el('div', { class: 'card-trade' },
      el('div', { class: 'card-price' }, l.price ? moneyNode(l.price.amount, l.price.currency) : tr('listing.noPrice')),
      approx,
      known.length ? el('span', { class: 'match', title: tr('similar.match', { n: known.filter((m) => m === 'yes').length, of: known.length }) }, `${known.filter((m) => m === 'yes').length}/${known.length}`) : null,
      el('div', { class: `method ${l.instant ? 'instant' : ''}` }, icon(l.instant ? 'bolt' : 'user', 14),
        tr(l.instant ? 'market.instant' : 'market.inPerson'), l.fee ? el('span', { class: 'hint' }, tr('market.fee', { n: fmtNum(l.fee) })) : null),
      el('div', { class: 'card-seller' }, avatar(l.account), el('div', {}, el('div', { class: 'seller-name', title: l.character || '' }, l.account || ''),
        el('div', { class: 'hint' }, l.instant ? null : el('i', { class: `dot ${online}` }), [l.instant ? null : tr(`market.${online}`), timeAgo(l.indexed)].filter(Boolean).join(' · ')))),
      l.whisper ? el('button', { class: 'ghost', onclick: () => copyText(l.whisper) }, icon('copy', 14), tr('market.copyWhisper'))
        : l.instant ? el('button', { class: 'ghost', onclick: openTrade }, icon('external', 14), tr('market.buyOnTrade')) : null));
  card.style.animationDelay = `${(i % PAGE) * 25}ms`;
  return card;
}

const skeletons = (n) => Array.from({ length: n }, () => el('div', { class: 'card skeleton' }, el('i'), el('i'), el('i')));

// from: solo añade las tarjetas a partir de esa posición (al pedir más).
function renderResults(from = 0) {
  const box = $('results');
  renderSimilar();
  const left = Boolean(result && !searching && result.listings.length && result.listings.length < result.hashes.length);
  $('more').classList.toggle('hidden', !left);
  if (searching) { box.replaceChildren(...skeletons(4)); return; }
  if (failure) {
    box.replaceChildren(el('div', { class: 'blank bad' }, icon('alert', 26), el('p', {}, failure), el('button', { onclick: () => search() }, tr('market.retry'))));
    return;
  }
  if (!result) {
    box.replaceChildren(el('div', { class: 'blank' }, icon('search', 26), el('p', {}, tr('market.start')), el('p', { class: 'hint' }, tr('market.startHint'))));
    return;
  }
  if (!result.listings.length) {
    const relax = M.canRelax(form) && !(result.similar && result.similar.kind === 'partial');
    box.replaceChildren(el('div', { class: 'blank' }, icon('search', 26), el('p', {}, tr('market.none')),
      relax ? el('button', { onclick: () => search({ similar: true }) }, tr('market.findSimilar')) : null));
    return;
  }
  const cards = result.listings.slice(from).map((l, i) => listingCard(l, from + i));
  if (from) box.append(...cards); else box.replaceChildren(...cards);
}

function openTrade() {
  if (result && /^https:\/\/(www|es)\.pathofexile\.com\/trade2\//.test(result.url)) window.open(result.url, '_blank', 'noopener,noreferrer');
}

function renderAll() {
  renderSummary();
  renderResults();
}

// ---------- Objetos copiados ----------
function onItem(item) {
  if (!data) { pendingItem = item; return; }
  if (item.kind === 'stack') { onStack(item); return; }
  if (item.relocalize && !(copied && copied.id === item.id)) return; // ya se ha cambiado de búsqueda
  // Mismo objeto en otro idioma o divisa: se conserva lo que haya en el formulario.
  if (item.relocalize) {
    const texts = new Map([...item.mods, ...item.pseudo].map((m) => [m.statId, m.text]));
    for (const row of form.groups.flatMap((g) => g.rows)) if (row.mins && texts.has(row.id)) row.text = texts.get(row.id);
    copied = { ...item, minMode: copied.minMode };
    renderForm();
    renderSummary();
    save();
    return;
  }
  run++; // si había una búsqueda a medias, ya no interesa
  copied = item;
  form = { ...M.fromItem(item), status: form.status };
  result = null;
  failure = null;
  searching = null;
  showView('search');
  renderForm();
  renderAll();
  replay($('subject'), 'appear');
  $('main').scrollTop = 0;
  changed();
  if (item.autoSearch) search({ scroll: false });
}

let pendingItem = null;
// Al conectar llega el último objeto copiado: solo interesa si es nuevo y reciente.
let firstItem = true;
function receive(item) {
  const first = firstItem;
  firstItem = false;
  const seen = store.get('lastItem', null);
  if (first && !item.relocalize && (seen === item.id || Date.now() - item.time > RESTORE_MS)) return;
  store.set('lastItem', item.id);
  onItem(item);
}

// ---------- Cambio de divisas ----------
function onStack(stack) {
  const id = stack.item.staticId;
  if (stack.relocalize) {
    if (exchange.ninja && exchange.ninja.id === stack.id) { exchange.ninja = stack; renderExchange(); }
    return;
  }
  copied = null;
  exchange = { want: [id], have: data.currencies.filter((c) => c !== id), minimum: '', result: null, busy: false, failure: null, ninja: stack };
  showView('exchange');
  renderExchange();
  $('main').scrollTop = 0;
  if (stack.autoSearch) searchExchange();
}

let staticIndex = [];
function indexStatics() {
  staticIndex = data.statics.flatMap((g) => g.entries.map(([id, text]) => ({ id, text, group: g.label, key: M.normalize(text) })));
}

// Imagen de una divisa u objeto apilable; si no hay, la moneda dibujada.
const currencyPic = (id) => (currencyImages[id] ? el('span', { class: 'cur-pic' }, picture(currencyImages[id], coin(id))) : coin(id));

function exchangeSide(side) {
  const list = exchange[side];
  const update = () => { exchange.ninja = null; exchange.result = null; save(); renderExchange(); };
  const toggle = (id) => { const i = list.indexOf(id); if (i < 0) list.push(id); else list.splice(i, 1); update(); };
  const adder = combo({
    placeholder: tr('market.addCurrency'),
    empty: tr('market.noMatches'),
    find: (text) => M.find(staticIndex, text, { by: 'group' }).map((e) => ({ value: e.id, group: e.group, nodes: [currencyPic(e.id), e.text] })),
    onPick(id) { if (!list.includes(id)) list.push(id); update(); $(side).querySelector('.combo-input').focus(); },
  });
  const quick = [...new Set([...data.currencies, 'regal', 'vaal', 'annul'])].filter((id) => currencyNames[id] && !list.includes(id));
  $(side).replaceChildren(
    el('div', { class: 'side-title' }, tr(`market.${side}`)),
    el('div', { class: 'picked' }, list.map((id) => el('button', { type: 'button', class: 'toggle active', title: tr('market.remove'), onclick: () => toggle(id) }, currencyPic(id), currencyName(id), icon('close', 12)))),
    adder.node,
    el('div', { class: 'quick' }, quick.map((id) => el('button', { type: 'button', class: 'toggle', onclick: () => toggle(id) }, currencyPic(id), currencyName(id)))),
    el('div', { class: 'families' }, data.statics.map((g) => {
      const box = el('details', { class: 'filter-group', open: openGroups.has(`${side}.${g.id}`) }, el('summary', {}, el('span', { class: 'fg-title' }, g.label), el('span', { class: 'count' }, g.entries.length)));
      const fill = () => {
        if (box.open) openGroups.add(`${side}.${g.id}`); else openGroups.delete(`${side}.${g.id}`);
        if (box.open && box.children.length === 1) {
          box.append(el('div', { class: 'quick' }, g.entries.map(([id, text]) => el('button', { type: 'button', class: `toggle ${list.includes(id) ? 'active' : ''}`, onclick: () => toggle(id) }, currencyPic(id), text))));
        }
      };
      box.addEventListener('toggle', fill);
      if (box.open) fill();
      return box;
    })));
}

function renderExchange() {
  exchangeSide('want');
  exchangeSide('have');
  $('minimum').value = exchange.minimum;
  renderNinja();
  renderOffers();
}

// Precio de poe.ninja: del objeto copiado, o de lo que se busca.
function renderNinja() {
  const box = $('ninja');
  const stack = exchange.ninja;
  if (stack) {
    const { item, ninja } = stack;
    box.replaceChildren(
      el('div', { class: 'glyph', 'data-rarity': 'currency' }, picture(item.image, icon('currency', 22))),
      el('div', { class: 'subject-text' }, el('div', { class: 'subject-name rarity-currency' }, item.name), el('div', { class: 'chips' }, item.stackSize ? chip(`×${item.stackSize}`) : null)),
      ninja ? el('div', { class: 'prices' }, bigPrice(`${tr('market.ninja')} · ${tr('stack.unit')}`, { value: ninja.unit[baseCurrency], currency: baseCurrency }, 'first', ninja.rates),
        item.stackSize > 1 && ninja.total != null ? bigPrice(`×${item.stackSize}`, { value: ninja.total, currency: baseCurrency }, '', ninja.rates) : null)
        : el('div', { class: 'hint' }, tr('stack.noNinja')));
  } else if (exchange.result && exchange.result.ninja.length) {
    box.replaceChildren(el('span', { class: 'label' }, tr('market.ninja')), ...exchange.result.ninja.map((n) => {
      const { rates } = exchange.result;
      const p = inMain(n, rates);
      return el('span', { class: 'chip' }, currencyName(n.id), ' = ', moneyNode(p.value, p.currency), approxNode(pricesIn(p.value, p.currency, rates).filter((x) => x.currency !== n.id)));
    }));
  }
  box.classList.toggle('hidden', !stack && !(exchange.result && exchange.result.ninja.length));
}

function renderOffers() {
  const box = $('offers');
  const r = exchange.result;
  $('exchangeTrade').classList.toggle('hidden', !r);
  $('exchangeSearch').disabled = exchange.busy;
  if (exchange.busy) { box.replaceChildren(...skeletons(3)); return; }
  if (exchange.failure) { box.replaceChildren(el('div', { class: 'blank bad' }, icon('alert', 26), el('p', {}, exchange.failure))); return; }
  if (!r) { box.replaceChildren(el('div', { class: 'blank' }, icon('swap', 26), el('p', {}, tr('market.exchangeStart')))); return; }
  if (!r.offers.length) { box.replaceChildren(el('div', { class: 'blank' }, icon('swap', 26), el('p', {}, tr('stack.noOffers')))); return; }
  const severalWanted = exchange.want.length > 1;
  box.replaceChildren(el('div', { class: 'table-scroll' }, el('table', { class: 'table offers' },
    el('thead', {}, el('tr', {}, el('th', {}, tr('market.col.price')), el('th', {}, tr('market.col.trade')), el('th', { class: 'num' }, tr('market.col.stock')), el('th', {}, tr('market.col.seller')), el('th'))),
    el('tbody', {}, r.offers.map((o) => el('tr', {},
      el('td', {}, moneyNode(o.per, o.currency), el('div', {}, approxNode(pricesIn(o.per, o.currency, r.rates)))),
      el('td', {}, tr('market.trade', { pay: `${fmtNum(o.pay.amount)} ${currencyName(o.pay.id)}`, get: `${fmtNum(o.get.amount)} ${severalWanted || o.get.id !== exchange.want[0] ? currencyName(o.get.id) : currencyName(exchange.want[0])}` })),
      el('td', { class: 'num' }, fmtNum(o.stock)),
      el('td', {}, el('div', {}, o.account || ''), el('div', { class: 'hint' }, el('i', { class: `dot ${o.online === 'afk' ? 'afk' : o.online ? 'online' : 'offlineSeller'}` }), timeAgo(o.indexed))),
      el('td', { class: 'num' }, o.whisper ? el('button', { type: 'button', class: 'ghost', title: tr('market.copyWhisper'), onclick: () => copyText(o.whisper) }, icon('copy', 14), el('span', { class: 'wide-text' }, tr('market.copyWhisper'))) : null)))))));
}

let exchangeRun = 0;
async function searchExchange({ scroll = false } = {}) {
  const mine = ++exchangeRun;
  if (!exchange.want.length || !exchange.have.length) { toast(tr('market.exchangeEmpty'), true); return; }
  Object.assign(exchange, { busy: true, failure: null });
  const target = exchange;
  renderOffers();
  if (scroll) showResults($('offers'));
  try {
    const found = await market.exchange({ want: exchange.want, have: exchange.have, minimum: exchange.minimum, league });
    if (mine === exchangeRun) target.result = found;
  } catch (err) {
    if (mine === exchangeRun) target.failure = errorText(err);
  }
  if (mine !== exchangeRun) return;
  target.busy = false;
  renderNinja();
  renderOffers();
}

// ---------- Recientes ----------
function remember(snapshot) {
  const key = `${league}|${M.canonical({ ...M.toBody(snapshot), sort: null })}`;
  const subject = subjectOf(snapshot);
  const old = recent.find((r) => r.key === key);
  const rows = snapshot.groups.flatMap(M.activeRows);
  const entry = {
    key, league, form: snapshot, time: Date.now(), pinned: Boolean(old && old.pinned),
    name: copied && copied.item ? copied.item.name || copied.item.typeLine : subject.text,
    rarity: copied && copied.item ? copied.item.rarity : subject.unique ? 'unique' : 'normal',
    category: (copied && copied.item && copied.item.category) || subject.category || null,
    // Buscando un objeto concreto, todos los anuncios tienen la misma imagen.
    image: (copied && copied.item ? copied.item.image : snapshot.term && result.listings.length && result.listings[0].image) || null,
    detail: rows.slice(0, 4).map((r) => r.text),
    total: result.total, median: result.summary && result.summary.median, rates: result.rates, similar: Boolean(result.similar && result.similar.kind === 'partial'),
  };
  recent = [entry, ...recent.filter((r) => r !== old)];
  // Las fijadas no cuentan para el límite.
  recent = recent.filter((r, i) => r.pinned || recent.slice(0, i).filter((x) => !x.pinned).length < MAX_RECENT);
  store.set('recent', recent);
  renderRecentCount();
}
function renderRecentCount() { $('recentCount').textContent = recent.length || ''; }

function recentPrice(r) {
  const p = inMain(r.median, r.rates);
  return p ? [moneyNode(p.value, p.currency), alsoNode(pricesIn(p.value, p.currency, r.rates))] : null;
}

function renderRecent() {
  $('clearRecent').classList.toggle('hidden', !recent.length);
  const list = [...recent].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.time - a.time);
  $('recentList').replaceChildren(...(list.length ? list.map((r) => el('div', { class: 'hist', 'data-rarity': r.rarity },
    el('button', {
      class: `icon star ${r.pinned ? 'active' : ''}`, title: tr('market.pin'), 'aria-pressed': String(r.pinned),
      onclick: () => { r.pinned = !r.pinned; store.set('recent', recent); renderRecent(); },
    }, icon('star', 16)),
    el('button', { class: 'hist-open', onclick: () => reopen(r) },
      el('span', { class: 'glyph' }, picture(r.image, icon(r.category ? ICONS.glyphFor(r.category) : 'search', 18))),
      el('span', { class: 'hist-main' }, el('span', { class: `hist-name rarity-${r.rarity}` }, r.name),
        el('span', { class: 'hint' }, [timeAgo(r.time), r.league, tr('price.listings', { n: many(r.total) }), r.similar ? `≈ ${tr('similar.short')}` : null, ...r.detail].filter(Boolean).join(' · '))),
      el('span', { class: 'hist-price' }, recentPrice(r))),
    el('button', { class: 'icon', title: tr('market.remove'), onclick: () => { recent = recent.filter((x) => x !== r); store.set('recent', recent); renderRecent(); renderRecentCount(); } }, icon('close', 14))))
    : [el('div', { class: 'blank' }, icon('clock', 26), el('p', {}, tr('market.recentEmpty')))]));
}

function reopen(entry) {
  form = JSON.parse(JSON.stringify(entry.form));
  copied = null;
  if (data.leagues.includes(entry.league)) { league = entry.league; $('league').value = league; }
  showView('search');
  renderForm();
  $('main').scrollTop = 0;
  search({ scroll: false });
}

// ---------- Cambios en la app ----------
async function onConfig(next) {
  if (!data) return;
  const other = { lang: next.lang !== data.lang, league: next.league !== data.league, base: next.baseCurrency !== baseCurrency, extra: String(next.extraCurrencies || []) !== String(extraCurrencies) };
  data.league = next.league;
  if (other.league) { league = next.league; $('league').value = league; }
  ({ baseCurrency, extraCurrencies = [] } = next);
  if (other.lang) {
    await loadData();
    indexStatics();
    for (const row of form.groups.flatMap((g) => g.rows)) if (!row.mins && statTexts.has(row.id)) row.text = statTexts.get(row.id).text;
    renderNotice();
    renderForm();
  }
  if (other.lang || other.base || other.extra) {
    renderAll();
    renderExchange();
    if (view === 'recent') renderRecent();
  }
  if (other.lang) refetch();
}

// ---------- Eventos ----------
document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
$('league').addEventListener('change', (e) => { league = e.target.value; save(); if (result && view === 'search') search({ scroll: false }); });
$('status').addEventListener('change', (e) => { form.status = e.target.value; changed(); });
$('sort').addEventListener('change', (e) => { form.sort = e.target.value; changed(); if (result) search({ scroll: false }); });
$('form').addEventListener('submit', (e) => { e.preventDefault(); search(); });
$('clear').addEventListener('click', clearForm);
$('more').addEventListener('click', more);
$('openTrade').addEventListener('click', openTrade);
$('toast').addEventListener('click', () => toast(null));
$('togglePanel').addEventListener('click', () => { panelOpen = !panelOpen; renderPanel(); save(); });
$('toggleSide').addEventListener('click', () => setSide(!document.body.classList.contains('side')));
$('exchangeForm').addEventListener('submit', (e) => { e.preventDefault(); searchExchange({ scroll: true }); });
$('exchangeClear').addEventListener('click', () => { exchange = { want: [], have: [], minimum: '', result: null, busy: false, failure: null, ninja: null }; exchangeRun++; renderExchange(); save(); });
$('exchangeTrade').addEventListener('click', () => {
  const { url } = exchange.result || {};
  if (/^https:\/\/(www|es)\.pathofexile\.com\/trade2\//.test(url)) window.open(url, '_blank', 'noopener,noreferrer');
});
$('swap').addEventListener('click', () => { exchange = { ...exchange, want: exchange.have, have: exchange.want, result: null, failure: null, ninja: null }; renderExchange(); save(); });
$('minimum').addEventListener('input', (e) => { exchange.minimum = e.target.value; save(); });
$('clearRecent').addEventListener('click', () => { recent = recent.filter((r) => r.pinned); store.set('recent', recent); renderRecent(); renderRecentCount(); });
document.addEventListener('keydown', (e) => {
  // «/» lleva al buscador de objetos, como en muchas webs.
  if (e.key === '/' && view === 'search' && itemCombo && !e.target.matches('input, select, textarea')) { e.preventDefault(); itemCombo.input.focus(); }
});
window.addEventListener('pagehide', () => { if (data) saveNow(); });

function setSide(on) {
  document.body.classList.toggle('side', on);
  $('toggleSide').classList.toggle('active', on);
  store.set('side', on);
}

// ---------- Arranque ----------
function restore() {
  const s = store.get('session', null);
  recent = store.get('recent', []);
  setSide(store.get('side', false));
  if (!s) return;
  form = { ...M.emptyForm(), ...s.form };
  copied = s.copied;
  openGroups = new Set(s.openGroups);
  panelOpen = s.panelOpen;
  if (Date.now() - s.time < RESTORE_MS) { league = s.league; result = s.result; view = s.view; }
  Object.assign(exchange, s.exchange);
}

async function boot() {
  bootFailed = false;
  applyTexts();
  ICONS.hydrate();
  $('results').replaceChildren(el('div', { class: 'blank' }, el('p', {}, tr('market.loading'))));
  restore();
  try {
    await loadData();
  } catch (err) {
    bootFailed = true;
    $('results').replaceChildren(el('div', { class: 'blank bad' }, icon('alert', 26), el('p', {}, errorText(err)), el('button', { onclick: boot }, tr('market.retry'))));
    return;
  }
  indexStatics();
  if (!exchange.have.length && !exchange.want.length) exchange.have = [...data.currencies];
  document.body.classList.add('ready');
  renderForm();
  renderAll();
  renderExchange();
  renderRecentCount();
  renderNotice();
  showView(view);
  changed();
  if (pendingItem) { onItem(pendingItem); pendingItem = null; }
}

market.on('item', receive);
market.on('image', ({ id, image }) => {
  if (!copied || copied.id !== id || !copied.item) return;
  copied.item.image = image;
  renderSubject();
});
market.on('error', (info) => toast(info.message, true));
market.on('config', onConfig);
market.on('state', async (state) => {
  connection = state;
  renderNotice();
  if (state !== 'on') return;
  // Al reconectar: si la app se ha actualizado, la página también; y se leen idioma, liga y divisa.
  try {
    const cfg = await market.config();
    if (version && cfg.version !== version) { saveNow(); location.reload(); return; }
    version = cfg.version;
    if (data) onConfig(cfg); else if (bootFailed) boot();
  } catch { /* ya se verá al buscar */ }
});
market.onPause((value) => { paused = value; renderNotice(); });

boot();
market.start();

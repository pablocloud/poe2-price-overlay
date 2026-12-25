'use strict';
// Piezas de interfaz que comparten la ventana (app.js) y la web de mercado (src/market/app.js).
// Los textos con idioma o divisa se piden con UI.format({lang, currencyName, tr}).
(function () {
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

  const errorText = (err) => String(err.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

  // Resalta los números dentro del texto de un afijo.
  const highlight = (text) => String(text).split(/([+-]?\d+(?:[.,]\d+)?%?)/).map((part, i) => (i % 2 ? el('b', { class: 'v' }, part) : part));

  // Vuelve a lanzar una animación CSS sobre un elemento.
  function replay(node, cls) {
    node.classList.remove(cls);
    void node.offsetWidth;
    node.classList.add(cls);
  }

  // Imagen de un objeto (web.poecdn.com). Mientras no la haya, o si no carga, se ve `fallback`.
  // Sin referrer: la dirección de la página lleva el código secreto de la segunda pantalla.
  function picture(url, fallback = null) {
    if (!url) return fallback;
    const img = el('img', {
      class: 'pic', alt: '', draggable: 'false', decoding: 'async', loading: 'lazy', referrerpolicy: 'no-referrer',
      onerror: () => (fallback ? img.replaceWith(fallback) : img.remove()), src: url,
    });
    return img;
  }

  // Moneda de color para las divisas base (dibujada con CSS, sin imágenes del juego).
  const COINS = ['exalted', 'divine', 'chaos'];
  const coin = (currency) => (COINS.includes(currency) ? el('i', { class: `coin ${currency}` }) : null);

  function tierClass(tier) {
    if (!tier) return '';
    return tier <= 1 ? 't1' : tier === 2 ? 't2' : tier === 3 ? 't3' : 'tn';
  }

  // Tier de un afijo de un anuncio ("P2", "S1", o "P7+S2" si la línea suma dos).
  function listingTierChip(tier) {
    const parts = String(tier).split('+');
    const n = Number(parts[0].replace(/\D/g, ''));
    return el('span', { class: `tier ${parts.length > 1 ? 'tn' : tierClass(n)}` }, tier);
  }

  function avatar(name) {
    const hue = [...String(name || '?')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
    const a = el('span', { class: 'avatar' }, String(name || '?').charAt(0).toUpperCase());
    a.style.background = `hsl(${hue} 35% 32%)`;
    return a;
  }

  // Búsquedas disponibles: puntos + número. La regla corta de GGG permite 5 cada 10 s.
  const BUDGET_DOTS = 5;
  function renderBudget(box, n, text) {
    box.classList.toggle('hidden', n == null);
    if (n == null) { box.replaceChildren(); return; }
    const dots = el('span', { class: 'dots' });
    for (let i = 0; i < BUDGET_DOTS; i++) dots.append(el('i', { class: i < n ? 'on' : '' }));
    box.replaceChildren(dots, el('span', {}, text));
    box.classList.toggle('low', n <= 1);
  }

  const { convertWith } = window.POE.prices;

  // lang(): idioma actual; currencyName(id): nombre de una divisa; tr(clave, parámetros): texto;
  // currencies(): divisas elegidas en Ajustes, la principal primero.
  function format({ lang, currencyName, tr, currencies }) {
    function fmtNum(value) {
      if (value == null || !Number.isFinite(Number(value))) return '—';
      const v = Number(value);
      const abs = Math.abs(v);
      const digits = abs >= 1 ? { maximumFractionDigits: abs >= 100 ? 0 : abs >= 10 ? 1 : 2 } : { maximumSignificantDigits: 2 };
      return new Intl.NumberFormat(lang(), digits).format(v);
    }
    // Precio en línea: moneda, cantidad en negrita y divisa.
    function moneyNode(value, currency) {
      if (value == null) return el('span', { class: 'money' }, '—');
      return el('span', { class: 'money' }, coin(currency), el('b', {}, fmtNum(value)), ' ', el('span', { class: 'cur' }, currencyName(currency)));
    }
    const moneyText = (p) => `${fmtNum(p.value)} ${currencyName(p.currency)}`;

    // rates: los valores de poe.ninja que acompañan a cada precio (PriceBook.rates).
    // Un precio {value, currency} en la divisa principal, o tal cual si no se puede convertir.
    function inMain(price, rates) {
      const [main] = currencies();
      const value = price ? convertWith(rates, price.value, price.currency, main) : null;
      return value == null ? price : { value, currency: main };
    }
    // El mismo precio en las demás divisas elegidas.
    function pricesIn(value, currency, rates) {
      return currencies().filter((c) => c !== currency)
        .map((c) => ({ value: convertWith(rates, value, currency, c), currency: c })).filter((p) => p.value != null);
    }
    // Debajo de un precio grande: una divisa por línea, o solo las monedas donde no caben los nombres.
    function alsoNode(list) {
      if (!list.length) return null;
      return el('div', { class: `also ${list.length > 1 ? 'several' : ''}`, title: list.map((p) => `≈ ${moneyText(p)}`).join('\n') },
        list.map((p) => moneyNode(p.value, p.currency)));
    }
    // Junto al precio de un anuncio: «≈ 57 Orbe exaltado», o «≈ 57 · 4,5» con sus monedas si son varias.
    function approxNode(list) {
      if (!list.length) return null;
      if (list.length === 1) return el('span', { class: 'approx' }, tr('listing.approx', { value: fmtNum(list[0].value), currency: currencyName(list[0].currency) }));
      return el('span', { class: 'approx several', title: list.map((p) => `≈ ${moneyText(p)}`).join('\n') }, '≈', list.map((p) => moneyNode(p.value, p.currency)));
    }
    function timeAgo(iso) {
      const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
      if (mins < 1) return tr('time.now');
      if (mins < 60) return tr('time.min', { n: mins });
      const hours = Math.round(mins / 60);
      if (hours < 48) return tr('time.h', { n: hours });
      return tr('time.d', { n: Math.round(hours / 24) });
    }
    return { fmtNum, moneyNode, moneyText, inMain, pricesIn, alsoNode, approxNode, timeAgo };
  }

  window.UI = { el, errorText, highlight, replay, picture, coin, tierClass, listingTierChip, avatar, renderBudget, format };
}());

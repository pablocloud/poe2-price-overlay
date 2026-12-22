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

  // lang(): idioma actual; currencyName(id): nombre de una divisa; tr(clave, parámetros): texto.
  function format({ lang, currencyName, tr }) {
    function fmtNum(value) {
      if (value == null || !Number.isFinite(Number(value))) return '—';
      const v = Number(value);
      const digits = Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : Math.abs(v) >= 1 ? 2 : 4;
      return new Intl.NumberFormat(lang(), { maximumFractionDigits: digits }).format(v);
    }
    // Precio en línea: moneda, cantidad en negrita y divisa.
    function moneyNode(value, currency) {
      if (value == null) return el('span', { class: 'money' }, '—');
      return el('span', { class: 'money' }, coin(currency), el('b', {}, fmtNum(value)), ' ', el('span', { class: 'cur' }, currencyName(currency)));
    }
    function timeAgo(iso) {
      const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
      if (mins < 1) return tr('time.now');
      if (mins < 60) return tr('time.min', { n: mins });
      const hours = Math.round(mins / 60);
      if (hours < 48) return tr('time.h', { n: hours });
      return tr('time.d', { n: Math.round(hours / 24) });
    }
    return { fmtNum, moneyNode, timeAgo };
  }

  window.UI = { el, errorText, highlight, replay, picture, coin, tierClass, listingTierChip, avatar, renderBudget, format };
}());

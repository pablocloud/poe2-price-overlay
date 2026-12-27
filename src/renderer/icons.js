'use strict';
// Iconos de línea propios (24x24, trazo). window.ICONS.icon('ring') devuelve un <svg>.
// glyphFor(categoría de trade) elige el icono de un tipo de objeto.
(function () {
  const P = {
    // Interfaz
    tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="7.5" r="1.4"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
    external: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    download: '<path d="M12 4v11"/><path d="M7 10l5 5 5-5"/><path d="M5 20h14"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/>',
    sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
    list: '<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
    alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6"/><path d="M12 16.5v.5"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><path d="M12 7.5v.5"/>',
    chevron: '<path d="M6 9l6 6 6-6"/>',
    mouse: '<rect x="7" y="3" width="10" height="18" rx="5"/><path d="M12 7v3"/>',
    keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17.5 10h.01M7 14h10"/>',
    spark: '<path d="M12 3l1.8 5.4L19 10l-5.2 1.6L12 17l-1.8-5.4L5 10l5.2-1.6z"/><path d="M19 17l.6 1.6L21 19l-1.4.4L19 21l-.6-1.6L17 19l1.4-.4z"/>',
    layout: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M10 9v11"/>',
    columns: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M11 4v16"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z"/>',
    heart: '<path d="M12 20s-8-4.9-8-10.6A4.4 4.4 0 0 1 12 6.8a4.4 4.4 0 0 1 8 2.6C20 15.1 12 20 12 20z"/>',
    chat: '<path d="M20 5H4v11h4v4l4.5-4H20z"/><path d="M8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01"/>',
    swap: '<path d="M4 8h15M15 4l4 4-4 4"/><path d="M20 16H5M9 12l-4 4 4 4"/>',
    bolt: '<path d="M13 3L5 13.5h6L10.5 21 19 10.5h-6z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c.8-4 3.7-6 7.5-6s6.7 2 7.5 6"/>',
    // Tipos de objeto
    ring: '<circle cx="12" cy="14.5" r="6"/><path d="M9.6 8.9L12 4.5l2.4 4.4"/><path d="M10.2 6.6h3.6"/>',
    amulet: '<path d="M5 3c0 5.5 3 8.5 7 8.5s7-3 7-8.5"/><path d="M12 11.5v2"/><path d="M12 13.5l3 3.2-3 4.3-3-4.3z"/>',
    belt: '<rect x="2" y="9" width="20" height="6" rx="1.5"/><rect x="9" y="7.5" width="6" height="9" rx="1.5"/><path d="M12 10.5v3"/>',
    helmet: '<path d="M5 14a7 7 0 0 1 14 0v5h-4.5v-4h-5v4H5z"/><path d="M12 7v4"/>',
    chest: '<path d="M8 3L4 6v6l2 1v8h12v-8l2-1V6l-4-3"/><path d="M8 3c1 2 2.4 3 4 3s3-1 4-3"/><path d="M9 13h6"/>',
    gloves: '<path d="M8 21v-5.5L5 12l1.4-1.4L9 12.8V5.2a1.2 1.2 0 0 1 2.4 0V10"/><path d="M11.4 10V4.2a1.2 1.2 0 0 1 2.4 0V10"/><path d="M13.8 10V5.2a1.2 1.2 0 0 1 2.4 0V10"/><path d="M16.2 10.5V7.4a1.2 1.2 0 0 1 2.4 0V14c0 4-2.2 7-5.2 7H8"/>',
    boots: '<path d="M7 3h6v9l5.5 2.6A1.8 1.8 0 0 1 19.5 16v2a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-4l2-2z"/><path d="M5 16.5h14.5"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M12 7v10M8 11h8"/>',
    quiver: '<path d="M8 9h8l-1.2 12H9.2z"/><path d="M10 9V3.5M12 9V2.5M14 9V3.5"/><path d="M9 4.5l1-1.5 1 1.5M13 4.5l1-1.5 1 1.5"/>',
    bow: '<path d="M6 3c8.5 3 8.5 15 0 18"/><path d="M6 3v18"/><path d="M3.5 12H19"/><path d="M16 9l3 3-3 3"/>',
    sword: '<path d="M20 4l-1.2 4.2L9.5 17.5l-3-3L15.8 5.2z"/><path d="M5 13l6 6"/><path d="M7 17l-3.5 3.5"/>',
    mace: '<circle cx="16" cy="8" r="4"/><path d="M13.2 10.8L4 20"/><path d="M16 2v2M22 8h-2M20.3 3.7l-1.4 1.4M12 8h0"/>',
    staff: '<path d="M5 21L16.5 9.5"/><circle cx="18.5" cy="5.5" r="2.6"/><path d="M14 3.5l1 1M21.5 10l-1-1"/>',
    flask: '<path d="M9 3h6M10 3v5l-4.2 7.2A4 4 0 0 0 9.3 21h5.4a4 4 0 0 0 3.5-5.8L14 8V3"/><path d="M7.4 14.5h9.2"/>',
    map: '<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',
    relic: '<path d="M12 2.5l2.9 5.9 6.1.9-4.5 4.3 1.1 6.1L12 16.8l-5.6 2.9 1.1-6.1L3 9.3l6.1-.9z"/>',
    gem: '<path d="M6 3.5h12l3 5.5-9 11.5L3 9z"/><path d="M3 9h18M9 3.5L12 9l3-5.5M12 9v11.5"/>',
    currency: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6"/><path d="M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/>',
  };

  const NS = 'http://www.w3.org/2000/svg';
  function icon(name, size = 16, cls = '') {
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', size);
    svg.setAttribute('height', size);
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', `ico ${cls}`.trim());
    svg.innerHTML = P[name] || P.gem;
    return svg;
  }

  const BY_CATEGORY = [
    [/^accessory\.ring/, 'ring'], [/^accessory\.amulet/, 'amulet'], [/^accessory\.belt/, 'belt'],
    [/^armour\.helmet/, 'helmet'], [/^armour\.chest/, 'chest'], [/^armour\.gloves/, 'gloves'], [/^armour\.boots/, 'boots'],
    [/^armour\.(shield|buckler|focus)/, 'shield'], [/^armour\.quiver/, 'quiver'],
    [/^weapon\.(bow|crossbow)/, 'bow'], [/^weapon\.(onemace|twomace|flail|sceptre)/, 'mace'],
    [/^weapon\.(staff|warstaff|wand|talisman)/, 'staff'], [/^weapon\./, 'sword'],
    [/^flask\./, 'flask'], [/^map\./, 'map'], [/^sanctum\./, 'relic'], [/^currency/, 'currency'],
  ];
  function glyphFor(category) {
    for (const [re, name] of BY_CATEGORY) if (category && re.test(category)) return name;
    return 'gem';
  }

  // Todos los nombres, para que la interfaz los use en el HTML con data-icon="nombre".
  function hydrate(root = document) {
    root.querySelectorAll('[data-icon]').forEach((n) => {
      if (!n.querySelector(':scope > svg.ico')) n.prepend(icon(n.dataset.icon, Number(n.dataset.iconSize || 16)));
    });
  }

  window.ICONS = { icon, glyphFor, hydrate, names: Object.keys(P) };
}());

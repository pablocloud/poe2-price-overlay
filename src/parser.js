// Módulo compartido: se carga con require() en Node (pruebas) y con <script>
// en la ventana de Tauri (queda en window.POE.parser).
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && Boolean(module.exports);
  // Lee el texto que POE2 copia al portapapeles (Ctrl+C o Ctrl+Alt+C) y lo
  // convierte en un objeto estructurado. No sabe nada de la API de trade:
  // solo separa cabecera, propiedades y líneas de modificadores.

  const SEPARATOR = /^-{8,}$/;

  const LABEL = {
    itemClass: /^(?:Item Class|Clase de objeto):\s*(.+)$/i,
    rarity: /^(?:Rarity|Rareza):\s*(.+)$/i,
    itemLevel: /^(?:Item Level|Nivel de objeto):\s*(\d+)/i,
    quality: /^(?:Quality|Calidad)[^:]*:\s*\+?(\d+)%/i,
    sockets: /^(?:Sockets|Engarces|Ranuras):\s*(.+)$/i,
    stackSize: /^(?:Stack Size|Tamaño de la pila):\s*([\d.,]+)\s*\//i,
    requires: /^(?:Requires|Requirements|Requisitos|Requiere)\b/i,
  };

  const RARITY = {
    normal: 'normal',
    magic: 'magic', 'mágico': 'magic', magico: 'magic',
    rare: 'rare', raro: 'rare',
    unique: 'unique', 'único': 'unique', unico: 'unique',
    currency: 'currency', moneda: 'currency',
    gem: 'gem', gema: 'gem',
  };

  // Etiquetas al final de línea que indican el tipo de modificador.
  const TAG_TO_TYPE = {
    implicit: 'implicit', 'implícito': 'implicit', implicito: 'implicit',
    rune: 'rune', augment: 'rune', runa: 'rune',
    enchant: 'enchant', encantamiento: 'enchant',
    crafted: 'crafted', fabricado: 'crafted',
    fractured: 'fractured', fracturado: 'fractured',
    desecrated: 'desecrated', profanado: 'desecrated',
  };

  const FLAGS = {
    corrupted: /^(?:Corrupted|Corrompido)$/i,
    unidentified: /^(?:Unidentified|Sin identificar|No identificado)$/i,
    mirrored: /^(?:Mirrored|Reflejado)$/i,
  };

  // Cabecera de Ctrl+Alt+C, p. ej.: { Prefix Modifier "Robust" (Tier: 5) — Life }
  const ADVANCED_HEADER = /^\{\s*(.+?)\s*\}$/;

  function cleanMarkup(text) {
    // [ItemRarity|Rarity of Items] -> Rarity of Items ; [Strength] -> Strength
    return text.replace(/\[([^\]|]+\|)?([^\]]+)\]/g, '$2');
  }

  function parseAdvancedHeader(inner) {
    const lower = inner.toLowerCase();
    let affix = null;
    if (/\bprefix\b|\bprefijo\b/.test(lower)) affix = 'prefix';
    else if (/\bsuffix\b|\bsufijo\b/.test(lower)) affix = 'suffix';
    let type = 'explicit';
    if (/\bimplicit\b|\bimpl[ií]cito\b/.test(lower)) type = 'implicit';
    else if (/\bunique\b|\b[uú]nico\b/.test(lower)) type = 'explicit';
    else if (/\bcrafted\b/.test(lower)) type = 'crafted';
    else if (/\bdesecrated\b/.test(lower)) type = 'desecrated';
    const nameMatch = inner.match(/"([^"]+)"/);
    const tierMatch = inner.match(/(?:Tier|Rank|Nivel):\s*(\d+)/i);
    return {
      affix,
      type,
      modName: nameMatch ? nameMatch[1] : null,
      tier: tierMatch ? Number(tierMatch[1]) : null,
    };
  }

  const NUM_WITH_RANGE = /([+-]?\d+(?:\.\d+)?)(?:\(([+-]?\d+(?:\.\d+)?)-([+-]?\d+(?:\.\d+)?)\))?/g;

  // Quita los rangos que añade Ctrl+Alt+C: "+83(80-99) to" -> "+83 to"
  function stripRanges(line) {
    return line.replace(/(\d)\((?:[+-]?\d+(?:\.\d+)?)-(?:[+-]?\d+(?:\.\d+)?)\)/g, '$1');
  }

  // Rango del tier de cada número: "+83(80-99)" -> [{min: 80, max: 99}]; sin rango -> null.
  function extractRanges(line) {
    const out = [];
    for (const m of line.matchAll(NUM_WITH_RANGE)) {
      out.push(m[2] !== undefined ? { min: Number(m[2]), max: Number(m[3]) } : null);
    }
    return out;
  }

  function parseModLine(raw) {
    const ranges = extractRanges(raw.trim());
    let text = cleanMarkup(stripRanges(raw.trim()));
    let type = 'explicit';
    const tag = text.match(/\s*\(([^()]+)\)$/);
    if (tag) {
      const key = tag[1].trim().toLowerCase();
      if (TAG_TO_TYPE[key]) {
        type = TAG_TO_TYPE[key];
        text = text.slice(0, tag.index).trim();
      }
    }
    return { text, type, ranges: ranges.some(Boolean) ? ranges : null };
  }

  function isPropertyLine(line) {
    // "Armour: 245 (augmented)", "Quality: +20%" ... (etiqueta sin dígitos y dos puntos)
    return /^[^:\d{]{2,40}:\s/.test(line) && !LABEL.requires.test(line);
  }

  function looksLikeItem(text) {
    if (typeof text !== 'string' || text.length > 20000) return false;
    const first = text.trimStart().split(/\r?\n/, 2);
    return LABEL.itemClass.test(first[0] || '') || LABEL.rarity.test(first[0] || '');
  }

  function parseItem(text) {
    if (!looksLikeItem(text)) return null;
    const lines = text.split(/\r?\n/).map((l) => l.trim());
    const sections = [[]];
    for (const line of lines) {
      if (SEPARATOR.test(line)) sections.push([]);
      else if (line) sections[sections.length - 1].push(line);
    }

    const item = {
      lang: /^(?:Clase de objeto|Rareza):/i.test(lines.find(Boolean) || '') ? 'es' : 'en',
      itemClass: null,
      rarity: null,
      name: null,
      baseType: null,
      typeLine: null,
      itemLevel: null,
      quality: null,
      sockets: null,
      stackSize: null,
      corrupted: false,
      unidentified: false,
      mirrored: false,
      modSections: [],
      raw: text,
    };

    const header = sections.shift() || [];
    const nameLines = [];
    for (const line of header) {
      let m;
      if ((m = line.match(LABEL.itemClass))) item.itemClass = m[1].trim();
      else if ((m = line.match(LABEL.rarity))) {
        const key = m[1].trim().toLowerCase();
        item.rarity = RARITY[key] || key;
      } else nameLines.push(line);
    }
    if (nameLines.length >= 2) {
      item.name = nameLines[0];
      item.baseType = nameLines[nameLines.length - 1];
      item.typeLine = item.baseType;
    } else if (nameLines.length === 1) {
      item.typeLine = nameLines[0];
      // En normales el typeLine es la base; en mágicos lleva afijos (se resuelve luego).
      if (item.rarity !== 'magic') item.baseType = nameLines[0];
    }

    for (const section of sections) {
      let hasMeta = false;
      for (const line of section) {
        let m;
        if ((m = line.match(LABEL.itemLevel))) { item.itemLevel = Number(m[1]); hasMeta = true; }
        else if ((m = line.match(LABEL.quality))) { item.quality = Number(m[1]); }
        else if ((m = line.match(LABEL.sockets))) { item.sockets = m[1].trim().split(/[\s-]+/).filter(Boolean).length; }
        else if ((m = line.match(LABEL.stackSize))) { item.stackSize = Number(m[1].replace(/[.,]/g, '')); hasMeta = true; }
        for (const [flag, re] of Object.entries(FLAGS)) {
          if (re.test(line)) { item[flag] = true; hasMeta = true; }
        }
      }
      if (hasMeta) continue;
      if (LABEL.requires.test(section[0])) continue;
      const propertyLines = section.filter(isPropertyLine).length;
      if (propertyLines > 0 && propertyLines >= section.length / 2) continue;

      // Posible sección de modificadores. El emparejado con la API decide luego
      // si de verdad lo es (el texto de ambientación de los únicos no empareja).
      const mods = [];
      let pending = null; // cabecera de Ctrl+Alt+C que aplica a las líneas siguientes
      for (const line of section) {
        const adv = line.match(ADVANCED_HEADER);
        if (adv) { pending = parseAdvancedHeader(adv[1]); continue; }
        const mod = parseModLine(line);
        if (pending) {
          if (mod.type === 'explicit' && pending.type !== 'explicit') mod.type = pending.type;
          mod.affix = pending.affix;
          mod.modName = pending.modName;
          mod.tier = pending.tier;
        }
        mod.advanced = Boolean(pending);
        mods.push(mod);
      }
      if (mods.length) item.modSections.push(mods);
    }

    return item;
  }


  const api = { parseItem, looksLikeItem, cleanMarkup, parseModLine, stripRanges };
  if (isNode) module.exports = api;
  else (root.POE = root.POE || {}).parser = api;
})(typeof window !== 'undefined' ? window : globalThis);

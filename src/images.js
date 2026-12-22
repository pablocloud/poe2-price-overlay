// Módulo compartido: se carga con require() en Node (pruebas) y con <script>
// en la ventana de Tauri (queda en window.POE.images).
// Imágenes de los objetos. Son las de la web de trade (web.poecdn.com): el texto copiado no las
// trae, así que la de cada base o único se aprende de los anuncios que la llevan.
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && Boolean(module.exports);

  const CDN = 'https://web.poecdn.com';
  const MAX_IMAGES = 4000;

  // Dirección completa de una imagen de GGG (los datos de la API traen solo la ruta), o null.
  function imageUrl(path) {
    if (typeof path !== 'string') return null;
    if (path.startsWith('/gen/image/')) return CDN + path;
    return path.startsWith(`${CDN}/`) ? path : null;
  }

  // Los únicos tienen dibujo propio; los demás, el de su base. Los nombres van en el idioma del juego.
  function imageKey(lang, { rarity, name, baseType }) {
    if (String(rarity).toLowerCase() === 'unique' && name) return `${lang}|unique|${name}`;
    return baseType ? `${lang}|base|${baseType}` : null;
  }

  // storage = { read(): Promise<string|null>, write(text): Promise<void> }, como el historial.
  class ImageBook {
    constructor(storage) {
      this.storage = storage;
      this.images = new Map();
    }

    async load() {
      try {
        const saved = Object.entries(JSON.parse((await this.storage.read()) || '{}'));
        this.images = new Map(saved.filter(([, url]) => imageUrl(url)));
      } catch { /* dañado: se vuelve a aprender */ }
      return this;
    }

    get(lang, item) {
      return this.images.get(imageKey(lang, item)) || null;
    }

    // items: objetos de la API de trade, en el idioma `lang`. Guarda solo si hay algo nuevo.
    async learn(lang, items) {
      let changed = false;
      for (const item of items) {
        const url = imageUrl(item.icon);
        // Un único sin identificar enseña el dibujo del único, no el de la base.
        const hidden = String(item.rarity).toLowerCase() === 'unique' && !item.name;
        const key = hidden ? null : imageKey(lang, item);
        if (!url || !key || this.images.get(key) === url) continue;
        this.images.set(key, url);
        changed = true;
      }
      if (!changed) return;
      for (const key of this.images.keys()) {
        if (this.images.size <= MAX_IMAGES) break;
        this.images.delete(key); // la más antigua
      }
      await this.storage.write(JSON.stringify(Object.fromEntries(this.images)));
    }
  }

  const api = { imageUrl, imageKey, ImageBook, MAX_IMAGES };
  if (isNode) module.exports = api;
  else (root.POE = root.POE || {}).images = api;
})(typeof window !== 'undefined' ? window : globalThis);

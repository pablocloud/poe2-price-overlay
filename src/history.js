// Módulo compartido: se carga con require() en Node (pruebas) y con <script>
// en la ventana de Tauri (queda en window.POE.history).
// Historial de objetos consultados. El almacenamiento es intercambiable:
// storage = { read(): Promise<string|null>, write(text): Promise<void> }.
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && Boolean(module.exports);

  const MAX_ENTRIES = 500;

  class History {
    constructor(storage) {
      this.storage = storage;
      this.entries = [];
    }

    async load() {
      try {
        const parsed = JSON.parse((await this.storage.read()) || '[]');
        this.entries = Array.isArray(parsed) ? parsed : [];
      } catch {
        this.entries = [];
      }
      return this;
    }

    save() {
      return this.storage.write(JSON.stringify(this.entries));
    }

    // Crea o actualiza la entrada `id` (la más reciente va primero).
    async upsert(id, data) {
      const i = this.entries.findIndex((e) => e.id === id);
      const entry = { ...(i >= 0 ? this.entries[i] : { id }), ...data };
      if (i >= 0) this.entries.splice(i, 1);
      this.entries.unshift(entry);
      this.entries.length = Math.min(this.entries.length, MAX_ENTRIES);
      await this.save();
      return entry;
    }

    async clear() {
      this.entries = [];
      await this.save();
    }

    list() {
      return this.entries;
    }
  }

  function csvCell(value) {
    if (value == null) return '';
    const s = String(value);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  // columns: [{key, label}]
  function toCSV(entries, columns) {
    const lines = [columns.map((c) => csvCell(c.label)).join(',')];
    for (const e of entries) lines.push(columns.map((c) => csvCell(e[c.key])).join(','));
    return `\uFEFF${lines.join('\r\n')}\r\n`; // BOM para que Excel lea bien los acentos
  }

  const api = { History, toCSV, MAX_ENTRIES };
  if (isNode) module.exports = api;
  else (root.POE = root.POE || {}).history = api;
})(typeof window !== 'undefined' ? window : globalThis);

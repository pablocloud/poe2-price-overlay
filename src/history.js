'use strict';
// Historial de objetos consultados, guardado en un JSON en la carpeta de datos.

const fs = require('node:fs');
const path = require('node:path');

const MAX_ENTRIES = 500;

class History {
  constructor(file) {
    this.file = file;
    this.entries = [];
    try { this.entries = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* vacío */ }
    if (!Array.isArray(this.entries)) this.entries = [];
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.entries));
  }

  // Crea o actualiza la entrada `id` (la más reciente va primero).
  upsert(id, data) {
    const i = this.entries.findIndex((e) => e.id === id);
    const entry = { ...(i >= 0 ? this.entries[i] : { id }), ...data };
    if (i >= 0) this.entries.splice(i, 1);
    this.entries.unshift(entry);
    this.entries.length = Math.min(this.entries.length, MAX_ENTRIES);
    this.save();
    return entry;
  }

  clear() {
    this.entries = [];
    this.save();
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
  return `﻿${lines.join('\r\n')}\r\n`; // BOM para que Excel lea bien los acentos
}

module.exports = { History, toCSV, MAX_ENTRIES };

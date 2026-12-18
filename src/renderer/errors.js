'use strict';
// Errores de JavaScript: en la prueba de extremo a extremo se imprimen por la
// terminal (comando smoke_log); en uso normal Rust los ignora.
(function () {
  const send = (msg) => {
    try { window.__TAURI__.core.invoke('smoke_log', { msg: String(msg) }); } catch { /* sin Tauri */ }
  };
  window.addEventListener('error', (e) => send(`${e.message} @ ${e.filename}:${e.lineno}`));
  window.addEventListener('unhandledrejection', (e) => send(`promesa rechazada: ${(e.reason && e.reason.stack) || e.reason}`));
  if (!window.__TAURI__) send('window.__TAURI__ no existe');
}());

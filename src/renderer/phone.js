'use strict';
/* global POE, I18N */
// Segunda pantalla: en el navegador del móvil no hay Tauri, así que en lugar de backend.js
// window.overlay lo pone este archivo, que habla con la app del PC por la red local.

(function () {
  if (window.__TAURI__) return;

  const base = new URL('../', location.href).href; // http://<PC>:<puerto>/<código>/
  const client = new POE.remote.RemoteClient({ base });
  const nothing = async () => null;

  // Los fallos de red dicen «Load failed» o «Failed to fetch»: mejor un mensaje propio.
  let lang = I18N.normalizeLang(navigator.language);
  const ask = async (fn) => {
    try { return await fn(); } catch (err) {
      if (err instanceof TypeError || /^HTTP \d+$/.test(err.message)) throw new Error(I18N.t(lang, 'phone.offline'));
      throw err;
    }
  };
  client.on('item', (data) => { lang = data.lang || lang; });

  window.overlay = {
    ready: Promise.resolve(),
    onItem: (cb) => client.on('item', cb),
    onLoading: (cb) => client.on('loading', cb),
    onError: (cb) => client.on('error', cb),
    onImage: (cb) => client.on('image', cb),
    onState: (cb) => client.on('state', cb),
    onUpdate: () => {},
    search: (spec, onProgress) => ask(() => client.search(spec, onProgress)),
    listings: (args) => ask(() => client.call('listings', args)),
    exchange: () => ask(() => client.call('exchange')),
    getHistory: () => ask(() => client.call('getHistory')),
    getConfig: () => ask(async () => {
      const config = await client.call('getConfig');
      lang = config.lang;
      return config;
    }),
    setConfig: (patch) => ask(() => client.call('setConfig', patch)),
    openUrl: (url) => {
      if (/^https:\/\/(www|es)\.pathofexile\.com\/trade2\//.test(url)) window.open(url, '_blank', 'noopener,noreferrer');
    },
    // Esto solo se hace desde el PC (y sus botones no se ven en el móvil).
    clearHistory: nothing, exportHistory: nothing, checkUpdate: nothing, installUpdate: nothing,
    openReleases: nothing, openDonate: nothing, copyText: nothing, openMarket: nothing, hide: nothing, pin: nothing, quit: nothing,
    remoteInfo: nothing, newRemoteCode: nothing,
    _info: () => ({ phone: true }),
  };

  // app.js se carga después y registra sus funciones; entonces se empieza a escuchar.
  const leave = () => {
    client.stop();
    navigator.sendBeacon(`${base}api/bye?c=${client.id}`); // el PC sabe al momento que ya no miras
  };
  const update = () => { if (document.visibilityState === 'visible') client.start(); else leave(); };
  window.addEventListener('load', () => {
    update();
    document.addEventListener('visibilitychange', update);
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', update);
  });
}());

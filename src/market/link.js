'use strict';
/* global POE, I18N */
// Web de mercado: habla con la app por su servidor local (src/remote.js y src-tauri/src/remote.rs).
// Las búsquedas las hace siempre la app; aquí solo se piden y se reciben los objetos copiados.
(function () {
  const base = new URL('../', location.href).href; // http://127.0.0.1:<puerto>/<código>/
  const client = new POE.remote.RemoteClient({ base, web: true });
  let lang = I18N.normalizeLang(navigator.language);

  // Los fallos de red dicen «Load failed» o «Failed to fetch»: mejor un mensaje propio.
  const ask = async (fn) => {
    try { return await fn(); } catch (err) {
      if (err instanceof TypeError || /^HTTP \d+$/.test(err.message)) throw new Error(I18N.t(lang, 'market.offline'));
      throw err;
    }
  };

  // Solo una pestaña recibe los objetos copiados: la última que se abre o la que se elija.
  const tabs = 'BroadcastChannel' in window ? new BroadcastChannel('poe2-market') : null;
  // La app abre la página con #app: así se sabe que no la ha duplicado el usuario.
  const fromApp = location.hash === '#app';
  if (fromApp) history.replaceState(null, '', location.pathname);
  const pauseHandlers = [];
  let paused = false;

  // La pestaña activa tiene un cerrojo y las que están en pausa hacen cola: si se cierra (aunque el
  // navegador la mate sin avisar), la siguiente de la cola la releva.
  const locks = navigator.locks || null; // no existe si se abre por HTTP desde otro equipo
  const LOCK = 'poe2-market';
  const forever = () => new Promise(() => {});
  let queue = null;
  function takeLock() {
    if (queue) { queue.abort(); queue = null; }
    if (locks) locks.request(LOCK, { steal: true }, forever).catch(() => {}); // falla cuando otra se lo queda
  }
  function waitForLock() {
    if (!locks || queue) return;
    const mine = new AbortController();
    queue = mine;
    locks.request(LOCK, { signal: mine.signal }, () => {
      if (queue !== mine) return undefined; // ya se ha elegido esta pestaña a mano
      queue = null;
      activate();
      return forever();
    }).catch(() => {});
  }

  const leave = () => {
    client.stop();
    navigator.sendBeacon(`${base}api/bye?c=${client.id}`); // la app sabe al momento que ya no está abierta
  };
  function setPaused(value) {
    paused = value;
    for (const cb of pauseHandlers) cb(value);
  }
  function activate() {
    if (paused) setPaused(false);
    client.start();
  }
  function claim(closeOthers = false) {
    if (tabs) tabs.postMessage({ id: client.id, closeOthers });
    takeLock();
    activate();
  }
  if (tabs) {
    tabs.onmessage = ({ data }) => {
      if (!data || data.id === client.id) return;
      if (!paused) { leave(); setPaused(true); }
      waitForLock();
      // Abierta otra vez desde la app: esta sobra. El navegador solo deja cerrarla si no se ha navegado en ella.
      if (data.closeOthers) window.close();
    };
  }

  window.market = {
    on: (kind, cb) => client.on(kind, cb),
    onPause: (cb) => pauseHandlers.push(cb),
    resume: () => claim(),
    async data() {
      const data = await ask(() => client.call('marketData'));
      lang = data.lang;
      return data;
    },
    config: () => ask(() => client.call('getConfig')),
    // El mínimo por defecto se recuerda en la app: vale también para la ventana.
    setMinMode: (minMode) => ask(() => client.call('setConfig', { minMode })),
    search: (request, onProgress) => ask(() => client.callWithProgress('marketSearch', request, onProgress)),
    listings: (request) => ask(() => client.call('marketListings', request)),
    exchange: (request) => ask(() => client.call('marketExchange', request)),
    start() {
      claim(fromApp);
      window.addEventListener('pagehide', () => { if (!paused) leave(); });
      window.addEventListener('pageshow', (e) => { if (e.persisted && !paused) client.start(); });
    },
  };
}());

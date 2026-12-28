// Módulo compartido: se carga con require() en Node (pruebas) y con <script>
// en la ventana de Tauri y en el navegador del móvil (queda en window.POE.remote).
// Segunda pantalla y web de mercado: qué pueden pedir al PC (answer) y cómo lo piden (RemoteClient).
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && Boolean(module.exports);

  const DEFAULT_PORT = 41780;
  const POLL_TIMEOUT = 30 * 1000; // el PC contesta como mucho a los 20 s
  const RETRY_MS = 2000;
  const MIN_MODES = ['pct', 'tier', 'exact'];
  const TRADE_TYPES = ['any', 'instant'];

  // Código secreto de la dirección: 16 caracteres sin los que se confunden (i, l, o, 0, 1).
  const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
  function newCode(randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n))) {
    let code = '';
    // Se descartan los bytes que harían unas letras más probables que otras.
    const limit = 256 - (256 % ALPHABET.length);
    while (code.length < 16) for (const b of randomBytes(32)) if (b < limit && code.length < 16) code += ALPHABET[b % ALPHABET.length];
    return code;
  }

  const phoneUrl = (address, port, code) => `http://${address}:${port}/${code}/`;

  // ---------- Lado del PC ----------
  // Lo único de la configuración que ve el móvil: ni el contacto, ni el código, ni las carpetas.
  function publicConfig(cfg) {
    const { version, lang, league, baseCurrency, extraCurrencies, currencies, autoSearch, minMode, budget } = cfg;
    return { version, lang, league, baseCurrency, extraCurrencies, currencies, autoSearch, minMode, budget, hotkey: '', langs: [], leagues: [] };
  }

  // Atiende una petición del móvil. Lo que no está aquí (ajustes, borrar, actualizar…) no se puede pedir.
  async function answer(overlay, method, args, push) {
    const [first] = Array.isArray(args) ? args : [];
    switch (method) {
      case 'search': {
        const { spec, call } = first || {};
        return overlay.search(spec, (phase) => push('progress', { call, phase }));
      }
      case 'listings': return overlay.listings(first);
      case 'exchange': return overlay.exchange();
      case 'getHistory': return overlay.getHistory();
      case 'getConfig': return publicConfig(await overlay.getConfig());
      case 'setConfig':
        if (first && MIN_MODES.includes(first.minMode)) await overlay.setConfig({ minMode: first.minMode });
        if (first && TRADE_TYPES.includes(first.tradeType)) await overlay.setConfig({ tradeType: first.tradeType });
        return null;
      // Web de mercado (src/market)
      case 'marketData': return overlay.marketData();
      case 'marketSearch': {
        const { call, ...request } = first || {};
        return overlay.marketSearch(request, (phase) => push('progress', { call, phase }));
      }
      case 'marketListings': return overlay.marketListings(first || {});
      case 'marketExchange': return overlay.marketExchange(first || {});
      default: throw new Error('Unknown method');
    }
  }

  // ---------- Lado del móvil ----------
  // Pregunta por novedades sin parar (el PC retiene la respuesta hasta que hay algo) y avisa
  // del estado de la conexión: 'on', 'off' (se sigue intentando) o 'expired' (código cambiado).
  class RemoteClient {
    // web: true en la web de mercado; el PC la cuenta aparte de los móviles.
    constructor({ base, fetchImpl, sleep, id, web }) {
      this.base = base;
      this.web = Boolean(web);
      this.fetchImpl = fetchImpl || ((...args) => fetch(...args));
      this.sleep = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
      this.id = id || newCode();
      this.since = 0;
      this.state = null;
      this.running = false;
      this.run = 0;
      this.item = null;      // último objeto entregado: {id, signature}
      this.calls = new Map(); // búsquedas en curso -> onProgress
      this.handlers = { item: [], loading: [], error: [], image: [], state: [], config: [] };
    }

    on(kind, cb) { this.handlers[kind].push(cb); }
    emit(kind, data) { for (const cb of this.handlers[kind]) cb(data); }
    setState(state) {
      if (state === this.state) return;
      this.state = state;
      this.emit('state', state);
    }

    // Al bloquear el móvil o cambiar de pestaña se deja de preguntar; al volver, se retoma.
    stop() {
      this.running = false;
      this.run++;
      if (this.abort) this.abort.abort();
    }

    async start() {
      if (this.running || this.state === 'expired') return;
      this.running = true;
      const run = ++this.run;
      while (this.running && run === this.run) {
        const abort = new AbortController();
        this.abort = abort;
        const timer = setTimeout(() => abort.abort(), POLL_TIMEOUT);
        let events = null;
        try {
          const res = await this.fetchImpl(`${this.base}api/poll?since=${this.since}&c=${this.id}${this.web ? '&k=web' : ''}`, { cache: 'no-store', signal: abort.signal });
          if (res.status === 404) {
            this.running = false;
            this.setState('expired');
            return;
          }
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const body = await res.json();
          if (run !== this.run) return;
          this.since = body.seq;
          events = body.events;
        } catch {
          if (run !== this.run) return;
        } finally {
          clearTimeout(timer);
        }
        this.setState(events ? 'on' : 'off');
        if (events) for (const e of events) this.deliver(e);
        else await this.sleep(RETRY_MS);
      }
    }

    deliver({ kind, data }) {
      if (kind === 'progress') {
        const onProgress = this.calls.get(data.call);
        if (onProgress) onProgress(data.phase);
      } else if (kind === 'item') {
        // Tras reconectar llega otra vez el objeto que ya se ve: no se pierde lo que has marcado.
        const signature = JSON.stringify({ ...data, relocalize: false });
        const same = this.item && this.item.id === data.id;
        if (same && this.item.signature === signature) return;
        this.item = { id: data.id, signature };
        this.emit('item', { ...data, relocalize: Boolean(same) });
      } else if (this.handlers[kind]) this.emit(kind, data);
    }

    async call(method, ...args) {
      const res = await this.fetchImpl(`${this.base}api/call`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, args }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { ok, data } = await res.json();
      if (!ok) throw new Error(data);
      return data;
    }

    // Petición larga que va contando por dónde va: onProgress(fase).
    async callWithProgress(method, request, onProgress = () => {}) {
      const call = newCode();
      this.calls.set(call, onProgress);
      try { return await this.call(method, { ...request, call }); } finally { this.calls.delete(call); }
    }
    search(spec, onProgress) { return this.callWithProgress('search', { spec }, onProgress); }
  }

  const api = { DEFAULT_PORT, newCode, phoneUrl, publicConfig, answer, RemoteClient };
  if (isNode) module.exports = api;
  else (root.POE = root.POE || {}).remote = api;
})(typeof window !== 'undefined' ? window : globalThis);

// Módulo compartido: se carga con require() en Node (pruebas) y con <script>
// en la ventana de Tauri (queda en window.POE.trade).
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && Boolean(module.exports);
  // Cliente de la API pública de trade de POE2, respetando los límites que el
  // servidor anuncia en las cabeceras X-Rate-Limit-*.

  const SITES = {
    en: 'https://www.pathofexile.com',
    es: 'https://es.pathofexile.com',
  };

  const MAX_WAIT_MS = 4000; // más que esto: no esperamos en silencio, avisamos

  // Los mensajes se traducen en main.js a partir de code + params.
  class TradeError extends Error {
    constructor(code, params) {
      super(`${code} ${JSON.stringify(params)}`);
      this.code = code;
      this.params = params;
    }
  }
  class RateLimitError extends TradeError {
    constructor(seconds) {
      super('error.rateLimit', { seconds });
      this.retryAfter = seconds;
    }
  }

  class RateLimiter {
    constructor() {
      // nombre -> {rules:[{max, period}], log:[ms], server:{period:{hits, at}}, blockedUntil}
      this.policies = new Map();
    }

    policy(name) {
      if (!this.policies.has(name)) this.policies.set(name, { rules: [], log: [], server: {}, blockedUntil: 0 });
      return this.policies.get(name);
    }

    // Peticiones en la ventana de una regla. El servidor cuenta todas las de tu IP
    // (también la web de trade u otras herramientas): su último recuento vale como
    // mínimo, más lo que hayamos hecho después, hasta que esa ventana caduque.
    usage(p, rule, now) {
      const start = now - rule.period * 1000;
      const local = p.log.filter((t) => t > start);
      const s = p.server[rule.period];
      if (!s || s.at <= start) return { count: local.length, expires: local };
      const after = local.filter((t) => t > s.at);
      const count = Math.max(local.length, s.hits + after.length);
      // Si manda el recuento del servidor, no sabemos cuándo caduca cada petición:
      // se supone que todas al final de la ventana del recuento (lo más prudente).
      const expires = count > local.length
        ? [...Array(count - after.length).fill(s.at), ...after]
        : local;
      return { count, expires };
    }

    // Milisegundos que hay que esperar antes de la próxima petición.
    waitFor(name, now = Date.now()) {
      const p = this.policy(name);
      let wait = Math.max(0, p.blockedUntil - now);
      for (const rule of p.rules) {
        const { count, expires } = this.usage(p, rule, now);
        // Margen de 1 petición para no rozar el límite.
        const allowed = Math.max(1, rule.max - 1);
        if (count >= allowed) {
          const oldest = expires[count - allowed];
          wait = Math.max(wait, oldest + rule.period * 1000 - now + 50);
        }
      }
      return wait;
    }

    // Peticiones que aún se pueden hacer sin esperar (null si aún no conocemos los límites).
    budget(name, now = Date.now()) {
      const p = this.policy(name);
      if (!p.rules.length) return null;
      if (p.blockedUntil > now) return 0;
      return Math.max(0, Math.min(...p.rules.map((rule) => Math.max(1, rule.max - 1) - this.usage(p, rule, now).count)));
    }

    record(name, now = Date.now()) {
      const p = this.policy(name);
      p.log.push(now);
      const longest = Math.max(60, ...p.rules.map((r) => r.period));
      p.log = p.log.filter((t) => t > now - longest * 1000);
    }

    update(name, headers, now = Date.now()) {
      const p = this.policy(name);
      const rules = headers.get('x-rate-limit-ip');
      if (rules) {
        p.rules = rules.split(',').map((r) => {
          const [max, period] = r.split(':').map(Number);
          return { max, period };
        });
      }
      const state = headers.get('x-rate-limit-ip-state');
      if (state) {
        for (const r of state.split(',')) {
          const [hits, period, restricted] = r.split(':').map(Number);
          if (restricted > 0) p.blockedUntil = Math.max(p.blockedUntil, now + restricted * 1000);
          // El recuento del servidor ya incluye la petición que acabamos de hacer.
          p.server[period] = { hits, at: now };
        }
      }
      const retry = Number(headers.get('retry-after'));
      if (retry > 0) p.blockedUntil = Math.max(p.blockedUntil, now + retry * 1000);
    }
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Un solo cliente para todas las webs (www/es): comparten IP y por tanto límites.
  class TradeClient {
    // fetchImpl: en Tauri, el fetch del plugin http (sin CORS y con User-Agent propio).
    constructor({ userAgent, fetchImpl }) {
      this.userAgent = userAgent;
      this.fetchImpl = fetchImpl || ((...args) => fetch(...args));
      this.limiter = new RateLimiter();
    }

    site(lang) { return SITES[lang] || SITES.en; }

    async request(policy, lang, path, { maxWait = MAX_WAIT_MS, ...options } = {}) {
      const wait = this.limiter.waitFor(policy);
      if (wait > maxWait) throw new RateLimitError(Math.ceil(wait / 1000));
      if (wait > 0) await sleep(wait);
      this.limiter.record(policy);

      const res = await this.fetchImpl(this.site(lang) + path, {
        ...options,
        headers: {
          'User-Agent': this.userAgent,
          Accept: 'application/json',
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        },
      });
      this.limiter.update(policy, res.headers);
      if (res.status === 429) {
        throw new RateLimitError(Number(res.headers.get('retry-after')) || 60);
      }
      const body = await res.json().catch(() => null);
      if (!res.ok || (body && body.error)) {
        const msg = body && body.error ? body.error.message : `HTTP ${res.status}`;
        throw new TradeError('error.api', { message: msg });
      }
      return body;
    }

    leagues() { return this.request('data', 'en', '/api/trade2/data/leagues').then((b) => b.result); }
    stats(lang) { return this.request('data', lang, '/api/trade2/data/stats').then((b) => b.result); }
    items(lang) { return this.request('data', lang, '/api/trade2/data/items').then((b) => b.result); }
    static(lang) { return this.request('data', lang, '/api/trade2/data/static').then((b) => b.result); }
    filters(lang) { return this.request('data', lang, '/api/trade2/data/filters').then((b) => b.result); }

    // Se busca en la web del idioma del juego (los nombres de base van en ese idioma)...
    search(lang, league, body, { maxWait } = {}) {
      return this.request('search', lang, `/api/trade2/search/poe2/${encodeURIComponent(league)}`, {
        maxWait,
        method: 'POST',
        body: JSON.stringify(body),
      });
    }

    // Mercado de cambio a granel (divisas, runas, esencias...).
    exchange(lang, league, body) {
      return this.request('exchange', lang, `/api/trade2/exchange/poe2/${encodeURIComponent(league)}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    }

    // ...y los anuncios se piden en el idioma de la interfaz: el ID de búsqueda vale en ambas.
    // La API admite hasta 10 resultados por llamada.
    fetchListings(lang, hashes, queryId) {
      const ids = hashes.slice(0, 10).join(',');
      return this.request('fetch', lang, `/api/trade2/fetch/${ids}?query=${encodeURIComponent(queryId)}`)
        .then((b) => b.result.filter(Boolean));
    }

    webUrl(lang, league, queryId) {
      return `${this.site(lang)}/trade2/search/poe2/${encodeURIComponent(league)}/${queryId}`;
    }
  }


  const api = { TradeClient, RateLimiter, RateLimitError, TradeError, SITES };
  if (isNode) module.exports = api;
  else (root.POE = root.POE || {}).trade = api;
})(typeof window !== 'undefined' ? window : globalThis);

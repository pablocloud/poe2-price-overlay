// Datos de ejemplo para la vista previa (npm run preview) y las capturas del README.
// ?view=empty|item|similar|compare|stack|history|update|news  &lang=en|es  &settings=1|phone  &phone=1  &progress=0.42
// &base=divine (divisa principal)  &also=divine,chaos (en qué otras se ven los precios)
(function () {
  const q = new URLSearchParams(location.search);
  const view = q.get('view') || 'item';
  const L = q.get('lang') === 'en' ? 'en' : 'es';
  const T = (es, en) => (L === 'en' ? en : es);
  // Imágenes de GGG (sin red se ve la silueta).
  const RING_IMAGE = 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvUmluZ3MvQmFzZXR5cGVzL1J1YnlSaW5nIiwidyI6MSwiaCI6MSwic2NhbGUiOjEsInJlYWxtIjoicG9lMiJ9XQ/4f0e6f99c1/RubyRing.png';
  const BOOTS_IMAGE = 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQXJtb3Vycy9Cb290cy9CYXNldHlwZXMvQm9vdHNJbnQwMyIsInciOjIsImgiOjIsInNjYWxlIjoxLCJyZWFsbSI6InBvZTIifV0/793e2fcccc/BootsInt03.png';
  const ALCH_IMAGE = 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQ3VycmVuY3lVcGdyYWRlVG9SYXJlIiwic2NhbGUiOjEsInJlYWxtIjoicG9lMiJ9XQ/9b80b44821/CurrencyUpgradeToRare.png';
  const names = { exalted: T('Orbe exaltado', 'Exalted Orb'), divine: T('Orbe divino', 'Divine Orb'), chaos: T('Orbe de caos', 'Chaos Orb') };
  const money = { baseCurrency: q.get('base') || 'exalted', extraCurrencies: (q.get('also') ?? 'divine').split(',').filter(Boolean) };
  const RATES = { divine: 1, exalted: 1 / 46, chaos: 0.33 };
  // Anillo copiado con Ctrl+C normal: tiers, prefijo/sufijo y rangos los calcula la app (src/tiers.js).
  const mods = window.POE.tiers.assignTiers([
    ['implicit', 'implicit.stat_3372524247', T('+25% a la resistencia al fuego', '+25% to Fire Resistance'), '+25% to Fire Resistance'],
    ['explicit', 'explicit.stat_3299347043', T('+112 a la vida máxima', '+112 to maximum Life'), '+112 to maximum Life'],
    ['explicit', 'explicit.stat_3917489142', T('16% más de rareza de los objetos encontrados', '16% increased Rarity of Items found'), '16% increased Rarity of Items found'],
    ['explicit', 'explicit.stat_3372524247', T('+42% a la resistencia al fuego', '+42% to Fire Resistance'), '+42% to Fire Resistance'],
    ['explicit', 'explicit.stat_4220027924', T('+36% a la resistencia al frío', '+36% to Cold Resistance'), '+36% to Cold Resistance'],
    ['explicit', 'explicit.stat_3261801346', T('+22 a la destreza', '+22 to Dexterity'), '+22 to Dexterity'],
  ].map(([type, id, label, en]) => ({ type, stat: { id }, text: en, label })), 'accessory.ring').map((m, i) => {
    const value = Number(m.text.match(/\d+/)[0]);
    return {
      key: `m${i}`, text: m.label, type: m.type, affix: m.affix || null, tier: m.tier || null, modName: '', value,
      tierMin: m.tierMin ?? null, statId: m.stat.id, tierCount: m.tierCount || null, tierRange: m.tierRange || null,
      tierCalculated: Boolean(m.tierCalculated), tierAmbiguous: Boolean(m.tierAmbiguous), tierMerged: Boolean(m.tierMerged),
      tierOptions: m.tierOptions || null, modLevel: m.modLevel || null, hybrid: Boolean(m.hybrid),
      mins: { pct: Math.floor(value * 0.9), tier: m.tierMin ?? Math.floor(value * 0.9), exact: value },
    };
  });
  const pseudo = [
    { key: 'p0', statId: 'pseudo.res', text: T('+103% de resistencia elemental total', '+103% total Elemental Resistance'), value: 103, mins: { pct: 92, tier: 92, exact: 103 } },
  ];
  const item = {
    kind: 'item', id: 'x', lang: L, gameLang: 'en', currencyNames: names, ...money, minMode: 'pct', tradeType: q.get('trade') || 'any', autoSearch: true,
    item: { itemClass: 'Rings', categoryLabel: T('Anillo', 'Ring'), rarity: 'rare', name: 'Viper Spiral', typeLine: 'Ruby Ring', baseType: 'Ruby Ring', category: 'accessory.ring', itemLevel: 81, quality: 0, sockets: 0, image: RING_IMAGE },
    mods, pseudo,
  };
  const people = ['Kaelthar', 'MirrorTier', 'AshenVault', 'Ruby_Merchant', 'Lysande', 'Oskarr', 'TwilightTrader', 'Vexmora', 'Goldenhand', 'Senna_Q'];
  const prices = [[38, 'exalted'], [42, 'exalted'], [45, 'exalted'], [1, 'divine'], [50, 'exalted'], [55, 'exalted'], [58, 'exalted'], [60, 'exalted'], [2, 'divine'], [75, 'exalted']];
  const listing = (i, k) => {
    const [amount, currency] = prices[i];
    const base = currency === 'divine' ? amount * 46 : amount;
    const f = 1 - (6 - k) * 0.08;
    const a = currency === 'divine' ? amount : Math.round(amount * f);
    const mod = (type, id, es, en, value, tier) => ({ type, statId: `${type}.stat_${id}`, value, text: T(es, en), ...(tier ? { tier } : {}) });
    return {
      id: `h${i}`, price: { amount: a, currency }, priceBase: currency === 'divine' ? base : a,
      indexed: new Date(Date.now() - (i * 47 + 5) * 60e3).toISOString(), account: people[i], name: ['Doom Loop', 'Storm Knot', 'Grim Band', 'Rune Circle'][i % 4], typeLine: 'Ruby Ring', image: RING_IMAGE, ilvl: 75 + (i % 7), corrupted: i === 6,
      mods: [
        mod('implicit', 3372524247, '+27% a la resistencia al fuego', '+27% to Fire Resistance', 27),
        mod('explicit', 3299347043, '+128 a la vida máxima', '+128 to maximum Life', 128, 'P1'),
        mod('explicit', 3372524247, '+39% a la resistencia al fuego', '+39% to Fire Resistance', 39, 'S1'),
        i % 3 ? mod('explicit', 4220027924, '+33% a la resistencia al frío', '+33% to Cold Resistance', 33, 'S3') : mod('explicit', 4220027924, '+18% a la resistencia al frío', '+18% to Cold Resistance', 18, 'S5'),
        mod('explicit', 3917489142, '21% más de rareza de los objetos encontrados', '21% increased Rarity of Items found', 21, 'P2+S3'),
      ],
    };
  };
  const ago = (m) => new Date(Date.now() - m * 60e3).toISOString();
  const HISTORY = [
    { time: ago(2), name: 'Viper Spiral', base: 'Ruby Ring', category: T('Anillo', 'Ring'), rarity: 'rare', cat: 'accessory.ring', image: RING_IMAGE, listings: 129, cheapest: 38, median: 50, currency: 'exalted' },
    { time: ago(9), name: T('Orbe de alquimia', 'Orb of Alchemy'), base: '', category: T('Objetos monetarios apilables', 'Stackable Currency'), rarity: 'currency', cat: 'currency', image: ALCH_IMAGE, listings: null, cheapest: 1.32, median: 1.32, currency: 'exalted', source: 'poe.ninja' },
    { time: ago(26), name: 'Morior Invictus', base: 'Torment Jacket', category: T('Armadura de cuerpo', 'Body Armour'), rarity: 'unique', cat: 'armour.chest', listings: 14, cheapest: 3, median: 4.5, currency: 'divine' },
    { time: ago(48), name: 'Gale Stride', base: 'Lattice Sandals', category: T('Botas', 'Boots'), rarity: 'rare', cat: 'armour.boots', image: BOOTS_IMAGE, listings: 342, cheapest: 12, median: 19, currency: 'exalted' },
    { time: ago(95), name: 'Expert Shortbow', base: '', category: T('Arco', 'Bow'), rarity: 'magic', cat: 'weapon.bow', listings: 57, cheapest: 2, median: 4, currency: 'exalted' },
    { time: ago(180), name: 'Ultimate Life Flask', base: '', category: T('Frasco de vida', 'Life Flask'), rarity: 'normal', cat: 'flask.life', listings: 1200, cheapest: 1, median: 1, currency: 'exalted' },
  ];
  // Código QR de http://192.168.1.50:41780/muestra2345678ab/ (en la app lo genera Rust).
  const QR = { size: 33, cells: BigInt('0x3fc31997f82a4baa0dd024e976ebb8b8bb751e855d827573a0ff55555fc022a0000bde2d4da057cdbce7585c5b757088ce48dd1d964375047f9447103c223b193cfbb5756227819e570ebd57d3cf3ef4baed7e848da60bd927599c59b0f6c1ea58a436fa74427f200de2c8a7f2c3fd5a0b990a2d75cfd7f3ba891f02dd2f58cde0ad665bffccd3520').toString(2).slice(1) };
  let remote = q.get('settings') === 'phone';
  let n = 0;
  const handlers = [];
  const updateHandlers = [];
  const UPDATE = { version: '1.1.0', current: '1.0.0', notes: [
    T('Actualizaciones automáticas con aviso', 'Automatic updates with a notice'),
    T('Tier de todos los afijos con Ctrl+C normal', 'Tiers for every affix with a plain Ctrl+C'),
    T('Precio de la pila entera en divisas', 'Whole-stack price for currency'),
  ].map((l) => `- ${l}`).join('\n') };
  window.overlay = {
    _info: () => ({ phone: q.get('phone') === '1' }),
    onState: (cb) => setTimeout(() => cb(q.get('state') || 'on'), 50),
    async remoteInfo() {
      return remote ? { on: true, phones: 1, links: [{ address: '192.168.1.50', url: 'http://192.168.1.50:41780/muestra2345678ab/', qr: QR }] } : { on: false };
    },
    async newRemoteCode() {},
    onItem: (cb) => handlers.push(cb), onLoading() {}, onError() {}, onImage() {},
    onUpdate: (cb) => updateHandlers.push(cb),
    async checkUpdate() { await new Promise((r) => setTimeout(r, 300)); return UPDATE; },
    async installUpdate(onProgress) {
      const stop = Number(q.get('progress') || 1);
      for (let p = 0; p <= stop; p += 0.07) { onProgress(Math.min(p, stop)); await new Promise((r) => setTimeout(r, 120)); }
      if (stop >= 1) { onProgress('installing'); await new Promise(() => {}); }
      await new Promise(() => {});
    },
    openReleases() {}, openDonate() {}, async copyText() {},
    async whatsNew() { return { version: '1.4.3', from: q.get('from') || '1.4.2', pending: view === 'news' }; }, async show() {},
    async search(spec, onProgress = () => {}) {
      await new Promise((r) => setTimeout(r, 250)); n++;
      // Con ?view=similar solo hay anuncios iguales si se quita la destreza.
      const DEX = 'explicit.stat_3261801346';
      const similar = view === 'similar' && spec.stats.some((s) => s.id === DEX) && { kind: 'partial', need: spec.stats.length - 2, of: spec.stats.length };
      if (similar) { onProgress('similar'); await new Promise((r) => setTimeout(r, 400)); }
      const k = spec.stats.length;
      const listings = Array.from({ length: 10 }, (_, i) => listing(i, k));
      const med = Math.round(listings[4].priceBase);
      return { queryId: 'q', total: 18 + (6 - k) * 37, hashes: Array.from({ length: 40 }, (_, i) => `h${i}`), listings, similar: similar || null, fromCache: false, budget: 5 - n,
        summary: { cheapest: { value: listings[0].priceBase, currency: 'exalted' }, median: { value: med, currency: 'exalted' } }, rates: RATES, url: '#' };
    },
    async listings({ hashes }) { return { listings: hashes.map((h) => listing(Number(h.slice(1)) % 10, 5)), rates: RATES, url: '#' }; },
    async exchange() {
      return { total: 6, url: '#', rates: RATES, offers: [[0.08, 'chaos', 1.21, 812], [0.09, 'chaos', 1.36, 300], [1.25, 'exalted', 1.25, 120], [0.1, 'chaos', 1.51, 2400]].map(([per, currency, perBase, stock], i) => ({ per, currency, perBase, stock, account: people[i], indexed: new Date(Date.now() - i * 900e3).toISOString() })) };
    },
    async getHistory() { return HISTORY.map((e) => ({ ...e, rates: RATES })); }, async clearHistory() { return []; }, async exportHistory() { return null; },
    async getConfig() { return { version: '1.4.3', lang: L, league: 'Conquerors of Wraeclast', leagues: ['Conquerors of Wraeclast', 'HC Conquerors of Wraeclast', 'Standard', 'Hardcore'], ...money, position: 'cursor', autoSearch: true, focusOnShow: false, restoreClipboard: true, autoUpdate: true, remote, phoneOnly: false, contact: '', hotkey: 'Alt+Shift+P', marketHotkey: 'Alt+Shift+Y', langs: [{ id: 'en', label: 'English' }, { id: 'es', label: 'Español' }], currencies: Object.entries(names).map(([id, label]) => ({ id, label })), budget: 5 }; },
    async setConfig(p) {
      if ('remote' in p) remote = p.remote;
      if (p.baseCurrency && money.extraCurrencies.includes(p.baseCurrency)) money.extraCurrencies = [...money.extraCurrencies, money.baseCurrency];
      for (const k of Object.keys(money)) if (p[k]) money[k] = p[k];
      money.extraCurrencies = Object.keys(names).filter((c) => c !== money.baseCurrency && money.extraCurrencies.includes(c));
      if (p.baseCurrency || p.extraCurrencies) handlers.forEach((h) => h({ ...item, ...money, relocalize: true }));
      return { ...p, ...money };
    }, hide() {}, pin() {}, quit() {}, openUrl() {}, async openMarket() {},
  };
  const stack = { kind: 'stack', id: 's', lang: L, gameLang: 'en', currencyNames: names, ...money,
    item: { staticId: 'alch', name: T('Orbe de alquimia', 'Orb of Alchemy'), categoryLabel: T('Objetos monetarios apilables', 'Stackable Currency'), stackSize: 20, image: ALCH_IMAGE }, ninja: { unit: { exalted: 1.32, divine: 0.029, chaos: 0.087 }, total: 26.4, rates: RATES } };
  window.__mockItem = () => handlers.forEach((h) => h(item));
  window.__mockStack = () => handlers.forEach((h) => h(stack));
  setTimeout(async () => {
    if (q.get('settings')) document.getElementById('settingsBtn').click();
    if (q.get('settings') === 'phone') setTimeout(() => document.getElementById('remotePanel').scrollIntoView({ block: 'center' }), 100);
    if (view === 'update') {
      window.__mockItem();
      updateHandlers.forEach((h) => h(UPDATE));
      if (q.get('progress')) setTimeout(() => document.getElementById('updateInstall').click(), 50);
      return;
    }
    if (view === 'empty' || view === 'news') return;
    if (view === 'history') { document.getElementById('tabHistory').click(); return; }
    if (view === 'stack') { window.__mockStack(); setTimeout(() => document.getElementById('exchangeBtn').click(), 50); return; }
    window.__mockItem();
    if (view === 'similar' && q.get('step')) {
      await new Promise((r) => setTimeout(r, 900));
      [...document.querySelectorAll('.mod')].find((r) => /destreza|Dexterity/.test(r.textContent)).querySelector('input[type=checkbox]').click();
      document.getElementById('search').click();
    }
    if (view === 'compare') {
      await new Promise((r) => setTimeout(r, 400));
      const rows = [...document.querySelectorAll('.mod')];
      rows.find((r) => /rareza|Rarity/.test(r.textContent)).querySelector('input[type=checkbox]').click();
      document.getElementById('search').click();
      await new Promise((r) => setTimeout(r, 400));
      document.querySelectorAll('.listing')[1].click();
    }
  }, 300);
}());

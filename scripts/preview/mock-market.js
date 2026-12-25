// Datos de ejemplo para la web de mercado (npm run preview, /market/index.html) y las capturas.
// ?view=empty|item|search|similar|exchange|recent|none|offline|paused  &lang=en|es  &side=1  &group=1
(function () {
  const q = new URLSearchParams(location.search);
  const view = q.get('view') || 'item';
  const L = q.get('lang') === 'en' ? 'en' : 'es';
  const T = (es, en) => (L === 'en' ? en : es);
  localStorage.clear();
  localStorage.setItem('market.side', JSON.stringify(q.get('side') === '1'));

  const STATS = [
    ['explicit.stat_3299347043', '# a la vida máxima', '# to maximum Life'],
    ['explicit.stat_1050105434', '# al maná máximo', '# to maximum Mana'],
    ['explicit.stat_3372524247', '#% a la resistencia al fuego', '#% to Fire Resistance'],
    ['explicit.stat_4220027924', '#% a la resistencia al frío', '#% to Cold Resistance'],
    ['explicit.stat_1671376347', '#% a la resistencia al rayo', '#% to Lightning Resistance'],
    ['explicit.stat_2923486259', '#% a la resistencia al caos', '#% to Chaos Resistance'],
    ['explicit.stat_3261801346', '# a la destreza', '# to Dexterity'],
    ['explicit.stat_3917489142', '#% más de rareza de los objetos encontrados', '#% increased Rarity of Items found'],
    ['explicit.stat_1509134228', 'Daño físico aumentado un #%', '#% increased Physical Damage'],
    ['explicit.stat_1940865751', 'Agrega de # a # de daño físico', 'Adds # to # Physical Damage'],
    ['explicit.stat_210067635', 'Velocidad de ataque aumentada un #%', '#% increased Attack Speed'],
  ];
  const text = (id) => { const s = STATS.find((x) => x[0] === id); return s && T(s[1], s[2]); };
  const stats = [
    { id: 'pseudo', label: 'Pseudo', entries: [['pseudo.pseudo_total_elemental_resistance', T('+#% total a las resistencias elementales', '+#% total Elemental Resistance')], ['pseudo.pseudo_total_life', T('+# total a la vida máxima', '+# total maximum Life')]] },
    { id: 'explicit', label: T('Explícito', 'Explicit'), entries: STATS.map(([id]) => [id, text(id)]) },
    { id: 'implicit', label: T('Implícito', 'Implicit'), entries: STATS.slice(2, 5).map(([id]) => [id.replace('explicit', 'implicit'), text(id)]) },
    { id: 'fractured', label: T('Fracturado', 'Fractured'), entries: STATS.slice(0, 5).map(([id]) => [id.replace('explicit', 'fractured'), text(id)]) },
  ];
  const items = [
    { id: 'accessory', label: T('Accesorios', 'Accessories'), entries: [[T('Anillo de rubí', 'Ruby Ring')], [T('Anillo de zafiro', 'Sapphire Ring')], [T('Amuleto azur', 'Azure Amulet')]].map(([type]) => ({ type })) },
    { id: 'armour', label: T('Armadura', 'Armour'), entries: [{ type: T('Chaqueta del tormento', 'Torment Jacket') }, { name: 'Morior Invictus', type: T('Chaqueta del tormento', 'Torment Jacket'), text: 'Morior Invictus', flags: { unique: true } }] },
    { id: 'weapon', label: T('Armas', 'Weapons'), entries: [{ type: T('Lanza voladora', 'Flying Spear') }, { type: T('Arco corto experto', 'Expert Shortbow') }] },
  ];
  const CUR = [['exalted', 'Orbe exaltado', 'Exalted Orb'], ['divine', 'Orbe divino', 'Divine Orb'], ['chaos', 'Orbe de caos', 'Chaos Orb'], ['annul', 'Orbe de anulación', 'Orb of Annulment'], ['vaal', 'Orbe vaal', 'Vaal Orb'], ['regal', 'Orbe regio', 'Regal Orb'], ['alch', 'Orbe de alquimia', 'Orb of Alchemy']];
  // Imágenes de GGG (sin red se ven las siluetas).
  const RING_IMAGE = 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvUmluZ3MvQmFzZXR5cGVzL1J1YnlSaW5nIiwidyI6MSwiaCI6MSwic2NhbGUiOjEsInJlYWxtIjoicG9lMiJ9XQ/4f0e6f99c1/RubyRing.png';
  const SPEAR_IMAGE = 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvV2VhcG9ucy9PbmVIYW5kV2VhcG9ucy9PbmVIYW5kU3BlYXJzLzFIU3BlYXIwNSIsInciOjEsImgiOjQsInNjYWxlIjoxLCJyZWFsbSI6InBvZTIifV0/b176f54004/1HSpear05.png';
  const CUR_IMAGES = {
    exalted: 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQ3VycmVuY3lBZGRNb2RUb1JhcmUiLCJzY2FsZSI6MSwicmVhbG0iOiJwb2UyIn1d/ad7c366789/CurrencyAddModToRare.png',
    divine: 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQ3VycmVuY3lNb2RWYWx1ZXMiLCJzY2FsZSI6MSwicmVhbG0iOiJwb2UyIn1d/2986e220b3/CurrencyModValues.png',
    chaos: 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQ3VycmVuY3lSZXJvbGxSYXJlIiwic2NhbGUiOjEsInJlYWxtIjoicG9lMiJ9XQ/c0ca392a78/CurrencyRerollRare.png',
    annul: 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQW5udWxsT3JiIiwic2NhbGUiOjEsInJlYWxtIjoicG9lMiJ9XQ/2daba8ccca/AnnullOrb.png',
    vaal: 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQ3VycmVuY3lWYWFsIiwic2NhbGUiOjEsInJlYWxtIjoicG9lMiJ9XQ/72bc84396c/CurrencyVaal.png',
    regal: 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQ3VycmVuY3lVcGdyYWRlTWFnaWNUb1JhcmUiLCJzY2FsZSI6MSwicmVhbG0iOiJwb2UyIn1d/e8fb148e80/CurrencyUpgradeMagicToRare.png',
    alch: 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQ3VycmVuY3lVcGdyYWRlVG9SYXJlIiwic2NhbGUiOjEsInJlYWxtIjoicG9lMiJ9XQ/9b80b44821/CurrencyUpgradeToRare.png',
  };
  const statics = [
    { id: 'Currency', label: T('Objetos monetarios', 'Currency'), entries: CUR.map(([id, es, en]) => [id, T(es, en), CUR_IMAGES[id]]) },
    { id: 'Runes', label: T('Runas', 'Runes'), entries: [['lesser-iron-rune', T('Runa de hierro inferior', 'Lesser Iron Rune')], ['iron-rune', T('Runa de hierro', 'Iron Rune')]] },
    { id: 'Essences', label: T('Esencias', 'Essences'), entries: [['lesser-essence-of-the-body', T('Esencia inferior del cuerpo', 'Lesser Essence of the Body')]] },
  ];
  const names = Object.fromEntries(statics.flatMap((g) => g.entries));

  const people = ['Kaelthar', 'MirrorTier', 'AshenVault', 'Ruby_Merchant', 'Lysande', 'Oskarr', 'TwilightTrader', 'Vexmora', 'Goldenhand', 'Senna_Q'];
  const prices = [[38, 'exalted'], [42, 'exalted'], [45, 'exalted'], [1, 'divine'], [50, 'exalted'], [55, 'exalted'], [58, 'exalted'], [60, 'exalted'], [2, 'divine'], [75, 'exalted']];
  const listing = (i, spear) => {
    const [amount, currency] = prices[i % 10];
    const mod = (type, id, es, en, value, tier) => ({ type, statId: `${type}.stat_${id}`, value, text: T(es, en), tier: tier || null });
    const prop = (es, en, v) => ({ name: T(es, en), values: v ? [v] : [], mode: 0 });
    const base = {
      id: `${i}`.padStart(64, '0'), price: { amount, currency }, priceBase: currency === 'divine' ? amount * 46 : amount,
      indexed: new Date(Date.now() - (i * 47 + 5) * 60e3).toISOString(), account: `${people[i % 10]}#${1200 + i * 37}`, character: people[i % 10],
      ilvl: 75 + (i % 7), corrupted: i === 6, rarity: 'rare', quantity: null, unidentified: false, flags: i === 2 ? ['fractured'] : [],
      instant: i % 3 !== 2, fee: i % 3 !== 2 ? 1200 + i * 350 : null, online: i === 5 ? 'afk' : 'online', whisper: i % 3 === 2 ? '@x hi' : null,
    };
    if (spear) {
      return { ...base, name: ['Doom Thirst', 'Grim Song', 'Storm Goad', 'Rune Spike'][i % 4], typeLine: T('Lanza voladora', 'Flying Spear'), image: SPEAR_IMAGE, baseType: 'x', sockets: 2,
        props: [prop('Lanza', 'Spear'), prop('Calidad', 'Quality', '+20%'), prop('Daño físico', 'Physical Damage', '212-394'), prop('Probabilidad de impacto crítico', 'Critical Hit Chance', '9.2%'), prop('Ataques por segundo', 'Attacks per Second', '1.88')],
        requirements: [prop('Nivel', 'Level', '78'), { name: T('Fue', 'Str'), values: ['50'], mode: 1 }, { name: T('Des', 'Dex'), values: ['127'], mode: 1 }],
        skills: [prop('Otorga la habilidad', 'Grants Skill', T('Lanzamiento de lanza', 'Spear Throw'))], dps: { total: 570 - i * 9, physical: 570 - i * 9, elemental: null },
        mods: [mod('rune', 1509134228, 'Daño físico aumentado un 40%', '40% increased Physical Damage', 40), mod('explicit', 1509134228, 'Daño físico aumentado un 162%', '162% increased Physical Damage', 162, 'P2'), mod('explicit', 1940865751, 'Agrega de 38 a 62 de daño físico', 'Adds 38 to 62 Physical Damage', 50, 'P1'), mod('explicit', 210067635, 'Velocidad de ataque aumentada un 24%', '24% increased Attack Speed', 24, 'S2')] };
    }
    return { ...base, name: ['Doom Loop', 'Storm Knot', 'Grim Band', 'Rune Circle'][i % 4], typeLine: T('Anillo de rubí', 'Ruby Ring'), image: RING_IMAGE, baseType: 'x', sockets: 0,
      props: [prop('Anillo', 'Ring')], requirements: [prop('Nivel', 'Level', '65')], skills: [], dps: { total: null },
      mods: [
        mod('implicit', 3372524247, '+27% a la resistencia al fuego', '+27% to Fire Resistance', 27),
        mod(i === 2 ? 'fractured' : 'explicit', 3299347043, '+128 a la vida máxima', '+128 to maximum Life', 128, 'P1'),
        mod('explicit', 3917489142, '21% más de rareza de los objetos encontrados', '21% increased Rarity of Items found', 21, 'P2+S3'),
        mod('explicit', 3372524247, '+39% a la resistencia al fuego', '+39% to Fire Resistance', 39, 'S1'),
        mod('explicit', 4220027924, `+${i % 3 ? 33 : 18}% a la resistencia al frío`, `+${i % 3 ? 33 : 18}% to Cold Resistance`, i % 3 ? 33 : 18, i % 3 ? 'S3' : 'S5'),
      ] };
  };

  const money = { baseCurrency: 'exalted', extraCurrencies: (q.get('also') ?? 'divine').split(',').filter(Boolean) };
  const RATES = { divine: 1, exalted: 1 / 46, chaos: 0.33 };
  const pct = (v, tierMin) => ({ pct: Math.floor(v * 0.9), tier: tierMin ?? Math.floor(v * 0.9), exact: v });
  const mod = (type, id, es, en, value, tier, affix, range) => ({ key: id, type, statId: `${type}.stat_${id}`, text: T(es, en), value, tier, affix, tierRange: range, tierMin: range ? parseInt(range, 10) : null, mins: pct(value, range ? parseInt(range, 10) : null) });
  const ring = {
    kind: 'item', id: 'x', lang: L, gameLang: L, currencyNames: names, ...money, minMode: 'pct', autoSearch: true, time: Date.now(),
    item: { rarity: 'rare', name: 'Viper Spiral', typeLine: T('Anillo de rubí', 'Ruby Ring'), baseType: T('Anillo de rubí', 'Ruby Ring'), category: 'accessory.ring', image: RING_IMAGE, itemLevel: 81 },
    mods: [
      mod('implicit', 3372524247, '+25% a la resistencia al fuego', '+25% to Fire Resistance', 25),
      mod('explicit', 3299347043, '+112 a la vida máxima', '+112 to maximum Life', 112, 2, 'prefix', '100–119'),
      mod('explicit', 3917489142, '16% más de rareza de los objetos encontrados', '16% increased Rarity of Items found', 16, 3, 'prefix', '15–18'),
      mod('explicit', 3372524247, '+42% a la resistencia al fuego', '+42% to Fire Resistance', 42, 1, 'suffix', '41–45'),
      mod('explicit', 4220027924, '+36% a la resistencia al frío', '+36% to Cold Resistance', 36, 2, 'suffix', '36–40'),
      mod('explicit', 3261801346, '+22 a la destreza', '+22 to Dexterity', 22, 5, 'suffix', '21–24'),
    ],
    pseudo: [{ key: 'p0', statId: 'pseudo.pseudo_total_elemental_resistance', text: T('+103% total a las resistencias elementales', '+103% total Elemental Resistance'), value: 103, mins: pct(103) }],
  };
  const stack = { kind: 'stack', id: 's', lang: L, currencyNames: names, ...money, autoSearch: true, time: Date.now(),
    item: { staticId: 'annul', name: names.annul, stackSize: 4, image: CUR_IMAGES.annul }, ninja: { unit: { exalted: 148, divine: 3.2, chaos: 9.7 }, total: 592, rates: RATES } };

  const handlers = { item: [], image: [], error: [], config: [], state: [] };
  const emit = (kind, data) => handlers[kind].forEach((cb) => cb(data));
  const pause = [];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  window.market = {
    on: (kind, cb) => handlers[kind].push(cb),
    onPause: (cb) => pause.push(cb),
    resume: () => pause.forEach((cb) => cb(false)),
    async data() {
      const filters = (await (await fetch('/filters.json')).json())[L];
      return { lang: L, league: 'Conquerors of Wraeclast', leagues: ['Conquerors of Wraeclast', 'HC Conquerors of Wraeclast', 'Standard', 'Hardcore'], ...money, currencies: ['exalted', 'divine', 'chaos'], filters, items, stats, statics, budget: 5 };
    },
    async setMinMode() {},
    async config() { return { version: '1', lang: L, league: 'Conquerors of Wraeclast', ...money }; },
    async search({ body, similar }, onProgress) {
      window.lastBody = body; // para mirar la consulta desde las pruebas
      await wait(q.get('slow') ? 60000 : 250);
      if (view === 'none') return { queryId: 'q', total: 0, hashes: [], listings: [], summary: { cheapest: null, median: null }, similar: null, budget: 3, url: '#' };
      const partial = view === 'similar' && similar;
      if (partial) { onProgress('similar'); await wait(300); }
      const spear = JSON.stringify(body).includes('weapon.spear');
      const listings = Array.from({ length: 10 }, (_, i) => listing(i, spear));
      const byPrice = body.sort.price === 'asc';
      return { queryId: 'q', total: spear ? 2140 : 129, hashes: Array.from({ length: 40 }, (_, i) => `${i}`.padStart(64, '0')), listings, similar: partial ? { kind: 'partial', need: 3, of: 5 } : null, fromCache: false, budget: 4, url: '#', rates: RATES, league: 'Conquerors of Wraeclast',
        summary: byPrice ? { cheapest: { value: 38, currency: 'exalted' }, median: { value: 50, currency: 'exalted' } } : { cheapest: null, median: null } };
    },
    async listings({ hashes }) { await wait(200); return { listings: hashes.map((h) => listing(Number(h))), rates: RATES }; },
    async exchange({ want, have }) {
      await wait(200);
      const rows = [[3, 1, 'divine', 138, 12], [148, 1, 'exalted', 148, 40], [10, 1, 'chaos', 151, 7], [450, 3, 'exalted', 150, 96], [7, 2, 'divine', 161, 210]];
      return { total: 5, url: '#', rates: RATES, ninja: want.map((id) => ({ id, value: 148, currency: 'exalted' })), offers: rows.filter((r) => have.includes(r[2])).map(([pay, get, currency, perBase, stock], i) => ({ per: pay / get, currency, perBase, stock, account: `${people[i]}#${2000 + i}`, indexed: new Date(Date.now() - i * 900e3).toISOString(), get: { id: want[0], amount: get }, pay: { id: currency, amount: pay }, online: i === 3 ? 'afk' : 'online', whisper: '@x hi' })) };
    },
    start() {
      setTimeout(() => emit('state', view === 'offline' ? 'off' : 'on'), 50);
      const later = async () => {
        await wait(400);
        const $ = (s) => document.querySelector(s);
        if (view === 'item' || view === 'similar' || view === 'none') emit('item', ring);
        if (view === 'paused') { emit('item', ring); pause.forEach((cb) => cb(true)); }
        if (view === 'exchange') emit('item', stack);
        if (view === 'search') {
          window.market.demo();
        }
        if (view === 'recent') {
          emit('item', ring);
          await wait(600);
          window.market.demo();
          await wait(600);
          $('.tab[data-view=recent]').click();
        }
      };
      later();
    },
  };
  // Búsqueda a mano: lanzas con 400 de DPS o más, por DPS.
  window.market.demo = () => {
    /* global form:writable, copied:writable, openGroups, renderForm, search, POE */
    form = POE.market.emptyForm();
    copied = null;
    form.filters = { type_filters: { category: { option: 'weapon.spear' }, rarity: { option: 'rare' } }, equipment_filters: { dps: { min: '400' }, aps: { min: '1.8' } } };
    form.groups[0].rows = [
      { id: 'explicit.stat_1509134228', text: text('explicit.stat_1509134228'), kind: 'explicit', on: true, min: '150', max: '' },
      { id: 'explicit.stat_210067635', text: text('explicit.stat_210067635'), kind: 'explicit', on: true, min: '', max: '' },
    ];
    if (q.get('group')) {
      form.groups.push({ type: 'count', min: 1, max: '', rows: [
        { id: 'explicit.stat_1940865751', text: text('explicit.stat_1940865751'), kind: 'explicit', on: true, min: '30', max: '' },
        { id: 'explicit.stat_3261801346', text: text('explicit.stat_3261801346'), kind: 'explicit', on: true, min: '', max: '' }] });
    }
    openGroups.add('equipment_filters');
    form.sort = 'dps:desc';
    renderForm();
    search({ scroll: false });
  };
}());

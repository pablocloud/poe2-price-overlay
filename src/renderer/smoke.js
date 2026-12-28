'use strict';
/* global overlay */
// Prueba de extremo a extremo, dentro de la propia ventana. Solo se ejecuta con
// POE2_OVERLAY_SMOKE=1 (npm run smoke). Usa la API real de trade y poe.ninja y
// gasta unas 5 búsquedas del límite de GGG. No toca el portapapeles ni tus datos.

(async function () {
  await overlay.ready;
  if (!overlay._info().smokeScript) return;

  const RING = [
    'Item Class: Rings', 'Rarity: Rare', 'Grim Loop', 'Ruby Ring', '--------',
    'Requires: Level 40', '--------', 'Item Level: 80', '--------',
    '{ Implicit Modifier — Elemental, Fire, Resistance }',
    '+25(20-30)% to Fire Resistance (implicit)', '--------',
    '{ Prefix Modifier "Robust" (Tier: 5) — Life }', '+63(60-69) to maximum Life',
    '{ Suffix Modifier "of the Augur" (Tier: 6) — Attribute }', '+20(17-20) to Intelligence',
    '{ Suffix Modifier "of the Kiln" (Tier: 4) — Elemental, Fire, Resistance }', '+31(26-30)% to Fire Resistance',
    '{ Suffix Modifier "of Haast" (Tier: 6) — Elemental, Cold, Resistance }', '+12(11-15)% to Cold Resistance',
  ].join('\n');
  // El mismo anillo copiado con Ctrl+C normal: sin tiers ni prefijo/sufijo del juego.
  const RING_PLAIN = [
    'Item Class: Rings', 'Rarity: Rare', 'Grim Loop', 'Ruby Ring', '--------',
    'Requires: Level 40', '--------', 'Item Level: 80', '--------',
    '+25% to Fire Resistance (implicit)', '--------',
    '+63 to maximum Life', '+20 to Intelligence', '+31% to Fire Resistance', '+12% to Cold Resistance',
  ].join('\n');
  // Anillo casi perfecto: no hay ninguno igual a la venta y se buscan parecidos.
  const RING_TOP = [
    'Item Class: Rings', 'Rarity: Rare', 'Doom Spiral', 'Ruby Ring', '--------',
    'Requires: Level 80', '--------', 'Item Level: 82', '--------',
    '+119 to maximum Life', '18% increased Rarity of Items found', '+45% to Fire Resistance',
    '+45% to Cold Resistance', '+45% to Lightning Resistance', '+33 to Dexterity',
  ].join('\n');
  const ALCHEMY = [
    'Item Class: Stackable Currency', 'Rarity: Currency', 'Orb of Alchemy', '--------',
    'Stack Size: 15/20', '--------', 'Upgrades a normal item to a rare item',
  ].join('\n');

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => [...document.querySelectorAll(sel)];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 30000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (fn()) return true; await wait(250); }
    return false;
  };
  const lines = [];
  let failures = 0;
  const check = (name, ok, detail = '') => {
    lines.push(`${ok ? '✔' : '✖'} ${name}${detail ? ` — ${detail}` : ''}`);
    window.__TAURI__.core.invoke('smoke_log', { msg: lines[lines.length - 1] });
    if (!ok) failures++;
  };
  // Imágenes de web.poecdn.com ya descargadas (la CSP de la ventana las permite).
  const loaded = (sel) => $$(sel).filter((n) => n.complete && n.naturalWidth > 0).length;
  const change = (sel, value) => { $(sel).value = value; $(sel).dispatchEvent(new Event('change')); };
  const statusText = () => $('#status').textContent;
  const finish = async () => {
    lines.push(failures ? `\n${failures} comprobaciones fallidas` : '\nTodo correcto');
    await window.__TAURI__.core.invoke('smoke_done', { report: lines[lines.length - 1].trim(), ok: failures === 0 });
  };

  // Prueba de actualización (POE2_OVERLAY_SMOKE=update, la lanza scripts/test-update.sh):
  // «Buscar ahora» en Ajustes. Si hay versión nueva, la instala desde el aviso y la app se
  // reinicia (y vuelve a pasar por aquí); si no la hay, informa de la versión instalada y termina.
  if (overlay._info().smokeMode === 'update') {
    try {
      const { version } = await overlay.getConfig();
      const hidden = (sel) => $(sel).classList.contains('hidden');
      // Recién actualizada: se abre sola con el resumen de novedades, y al cerrarlo no vuelve a salir.
      const { pending, from } = await overlay.whatsNew();
      if (pending) {
        await until(() => !hidden('#newsSheet'), 10000);
        await wait(500);
        check(`versión ${version}: resumen de novedades`, $$('#newsList li').length > 0 && $('#newsVersion').textContent.includes(from)
          && await window.__TAURI__.window.getCurrentWindow().isVisible(),
        `${$('#newsVersion').textContent} | ${$$('#newsList b').map((n) => n.textContent).join(' / ')}`);
        $('#newsOk').click();
        await wait(500);
        check('las novedades ya leídas no vuelven a salir', hidden('#newsSheet') && !(await overlay.whatsNew()).pending);
      }
      $('#checkUpdate').click();
      await until(() => !hidden('#updateSheet') || !$('#checkUpdate').disabled, 30000);
      if (hidden('#updateSheet')) {
        const ok = $('#updateStatus').textContent === I18N.t('es', 'update.upToDate');
        const why = ok ? '' : await overlay.checkUpdate().then(() => '', (err) => ` (${(err && err.message) || err})`);
        check(`versión ${version}: sin versiones nuevas`, ok, $('#updateStatus').textContent + why);
      } else {
        check(`versión ${version}: aviso de versión nueva`, true,
          `${$('#updateVersions').textContent} | ${$$('#updateNotes li').map((li) => li.textContent).join(' / ')}`);
        $('#updateInstall').click();
        // Si todo va bien, la app se reinicia antes de que esto termine.
        await until(() => !hidden('#updateError'), 120000);
        check('instalación de la actualización', false, hidden('#updateError') ? 'sin reinicio en 2 minutos' : $('#updateError').textContent);
      }
    } catch (err) {
      check('sin excepciones', false, String((err && err.stack) || err));
    }
    await finish();
    return;
  }

  // Segunda pantalla (POE2_OVERLAY_SMOKE=phone, la lanza scripts/smoke-phone.js): enciende el
  // servidor, oculta la ventana y «copia» objetos cuando hay un móvil conectado.
  if (overlay._info().smokeMode.startsWith('phone')) {
    const manual = overlay._info().smokeMode === 'phone-manual'; // con un móvil de verdad: más tiempo
    const { invoke } = window.__TAURI__.core;
    const visible = () => window.__TAURI__.window.getCurrentWindow().isVisible();
    const phones = async () => (await overlay.remoteInfo()).phones;
    const waitPhones = async (yes, ms) => {
      const end = Date.now() + ms;
      while (Date.now() < end) { if ((await phones() > 0) === yes) return true; await wait(300); }
      return false;
    };
    try {
      $('#settingsBtn').click();
      $('#remote').click();
      await until(() => $('#remoteQr svg'), 10000);
      check('código QR en Ajustes', Boolean($('#remoteQr svg path')) && /^http:\/\/[\d.]+:\d+\/[a-z0-9]{16}\/$/.test($('#remoteUrl').textContent),
        $('#remoteStatus').textContent);
      await overlay.setConfig({ phoneOnly: true });
      $('#settingsBtn').click();
      await overlay.hide();
      check('ventana del PC oculta', !(await visible()));
      await invoke('smoke_log', { msg: `MOVIL ${$('#remoteUrl').textContent}` });

      check('móvil conectado', await waitPhones(true, 600000));
      await wait(1500);
      await invoke('smoke_copy', { text: RING_PLAIN });
      await wait(1000);
      check('con el móvil conectado, la ventana sigue oculta', !(await visible()));
      await until(() => /Grim Loop/.test($('#itemName').textContent) && !$('#search').disabled, 45000);
      await wait(manual ? 120000 : 12000); // tiempo para tocar algo en el móvil
      if (!manual) check('el PC y el móvil comparten la búsqueda', overlay._sentSearches() === 1, `${overlay._sentSearches()} enviadas`);
      await invoke('smoke_copy', { text: ALCHEMY });

      check('móvil desconectado', await waitPhones(false, 600000));
      await invoke('smoke_copy', { text: ALCHEMY });
      await wait(1000);
      check('sin móvil, la ventana vuelve a salir', await visible());
    } catch (err) {
      check('sin excepciones', false, String((err && err.stack) || err));
    }
    await finish();
    return;
  }

  // Web de mercado (POE2_OVERLAY_SMOKE=market, la lanza scripts/smoke-market.js): la abre como el
  // botón, y «copia» objetos cuando hay una pestaña conectada.
  if (overlay._info().smokeMode.startsWith('market')) {
    const manual = overlay._info().smokeMode === 'market-manual'; // con un navegador de verdad
    const { invoke } = window.__TAURI__.core;
    const visible = () => window.__TAURI__.window.getCurrentWindow().isVisible();
    const webs = async (yes, ms) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (((await invoke('remote_info')).webs > 0) === yes) return true;
        await wait(300);
      }
      return false;
    };
    try {
      check('sin usarla, no hay ningún puerto abierto', (await invoke('remote_info')).port === 0);
      const shortcut = await invoke('smoke_market');
      let started = false;
      for (let i = 0; i < 40 && !started; i++) { await wait(250); started = (await invoke('remote_info')).port > 0; }
      check('Alt+Shift+Y está registrado y enciende la web', shortcut && started);
      const url = await overlay.openMarket();
      const info = await invoke('remote_info');
      check('se abre solo para este equipo', /^http:\/\/127\.0\.0\.1:\d+\/[a-z0-9]{16}\/market\/index\.html#app$/.test(url) && info.port > 0 && info.addresses.length === 0);
      check('la segunda pantalla sigue apagada', (await overlay.remoteInfo()).on === false);
      await overlay.hide();
      await invoke('smoke_log', { msg: `WEB ${url}` });
      check('web conectada', await webs(true, 600000));
      await wait(manual ? 15000 : 1500);
      await invoke('smoke_copy', { text: RING_PLAIN });
      await wait(2500);
      check('con la web abierta, la ventana sigue oculta', !(await visible()));
      if (!manual) {
        await until(() => /Grim Loop/.test($('#itemName').textContent), 20000);
        check('la ventana no repite la búsqueda', !$('#results .listing') && $('#priceCard').classList.contains('idle'), $('#priceInfo').textContent);
        await overlay.setConfig({ marketOnly: false, autoSearch: false });
        await invoke('smoke_copy', { text: RING_PLAIN });
        await wait(1500);
        check('si se pide en Ajustes, sale también con la web abierta', await visible());
        await overlay.setConfig({ marketOnly: true, autoSearch: true });
        await overlay.hide();
      }
      // La web avisa de que ha acabado de buscar poniendo el mínimo en «exacto»: toca cambiar el idioma.
      let asked = false;
      for (let i = 0; i < 1800 && !asked && await webs(true, 1); i++) { await wait(500); asked = (await overlay.getConfig()).minMode === 'exact'; }
      if (!manual || asked) check('la web recuerda el mínimo elegido', asked);
      if (asked) await overlay.setConfig({ lang: 'en' });
      check('web cerrada', await webs(false, 900000));
      await invoke('smoke_copy', { text: ALCHEMY });
      await wait(1500);
      check('sin la web, la ventana vuelve a salir', await visible());
    } catch (err) {
      check('sin excepciones', false, String((err && err.stack) || err));
    }
    await finish();
    return;
  }

  try {
    // 1. Anillo raro copiado de un juego en inglés, interfaz en español.
    overlay._handleItemText(RING);
    const listed = await until(() => $$('#results .listing:not(.skeleton)').length > 0 || $('#status.error'));
    check('la búsqueda devuelve anuncios', listed && !$('#status.error'), $('#status.error') ? statusText() : '');
    check('modificadores traducidos', $('#mods').innerText.includes('a la vida máxima'));
    check('prefijos y sufijos separados', $$('.mod.prefix').length === 1 && $$('.mod.suffix').length === 3);
    check('precio destacado en la tarjeta', /\d/.test($('#priceMin').textContent) && /\d/.test($('#priceMed').textContent),
      `${$('#priceMin').textContent} / ${$('#priceMed').textContent}`);
    check('huecos libres de prefijo', $$('.mod .text').some((n) => /prefij/i.test(n.textContent)));
    check('fila de comparación', $$('#compare tbody tr').length === 1);
    check('búsquedas disponibles visibles', /\d/.test($('#budget').textContent), $('#budget').textContent);
    check('precio convertido a la divisa base', $$('#compare tbody td').some((td) => /exaltado/i.test(td.textContent)));

    await until(() => loaded('#itemGlyph img') && loaded('#results img') > 3, 20000);
    check('imagen del objeto copiado y de los anuncios', loaded('#itemGlyph img') === 1 && loaded('#results img') > 3,
      `${($('#itemGlyph img') || {}).src || 'silueta'} · ${loaded('#results img')} anuncios`);

    // 2. Mínimo por suelo del tier.
    change('#minMode', 'tier');
    check('mínimo = suelo del tier', $$('.mod').some((r) => r.innerText.includes('vida') && r.querySelectorAll('input.num')[0].value === '60'));

    // 3. Misma búsqueda otra vez: sale de la caché.
    change('#minMode', 'pct');
    $('#search').click();
    await until(() => $$('#compare tbody tr').length === 2);
    check('búsqueda repetida desde caché', $('#priceInfo').textContent.includes('caché'), $('#priceInfo').textContent);

    // 4. Cambio de idioma con el objeto abierto.
    change('#lang', 'en');
    await until(() => $('#mods').innerText.includes('to maximum Life'), 15000);
    check('cambio a inglés en caliente', $('#mods').innerText.includes('to maximum Life') && $$('#compare tbody tr').length === 2);

    // 4a. Otra divisa además de la principal: sale en la tarjeta y en los anuncios, sin volver a buscar.
    await until(() => /Divine Orb/.test($('[data-currency=divine]').textContent), 10000);
    check('monedas de Ajustes en el idioma nuevo', $('#baseCurrency').selectedOptions[0].textContent === 'Exalted Orb' && $('[data-currency=divine]').textContent === 'Divine Orb');
    // En las pruebas no se escribe en el portapapeles: se comprueba que el botón llega a la parte en Rust.
    $('#settings [data-support=discord]').click();
    await until(() => /mundosvt/.test($('#status').textContent), 5000);
    check('botón para avisar por Discord', /copied/.test($('#status').textContent), $('#status').textContent);
    const sent = overlay._sentSearches();
    $('[data-currency=divine]').click();
    await until(() => $('#priceMed .also .coin.divine') && $$('#results .listing .approx').length > 0, 10000);
    const also = $('#priceMed .also');
    check('precio también en la segunda divisa', also && /\d.*Divine Orb/.test(also.textContent) && $$('#results .listing .approx').length > 0
      && overlay._sentSearches() === sent, `${$('#priceMed').textContent} | ${($('#results .listing .price') || {}).textContent}`);

    // 4a-2. Solo compra inmediata: busca otra vez, sin anuncios en persona, y se recuerda.
    const both = lastResult.total;
    change('#tradeType', 'instant');
    await until(() => $$('#compare tbody tr').length === 3 || $('#status.error'));
    const { listings } = await overlay.marketListings({ queryId: lastResult.queryId, hashes: lastResult.hashes.slice(0, 10) });
    check('solo compra inmediata', listings.length > 0 && listings.every((l) => l.instant) && lastResult.total <= both
      && (await overlay.getConfig()).tradeType === 'instant', `${both} anuncios de cualquier tipo, ${lastResult.total} de compra inmediata ${$('#status.error') ? statusText() : ''}`);
    change('#tradeType', 'any');
    await until(() => $$('#compare tbody tr').length === 4);
    check('al volver a «cualquiera» no gasta otra búsqueda', lastResult.fromCache === true && lastResult.total === both);

    // 4b. Ctrl+C normal: la app calcula tier y prefijo/sufijo (sin buscar, para no gastar peticiones).
    await overlay.setConfig({ autoSearch: false });
    overlay._handleItemText(RING_PLAIN);
    const calculated = () => $$('.mod .tier').some((t) => /60–79/.test(t.title));
    await until(calculated, 15000);
    const tiers = $$('.mod .tier').map((t) => t.textContent);
    check('tiers calculados con Ctrl+C normal', tiers.join(' ') === 'T4 T5 T3 T7'
      && $$('.mod.prefix').length === 1 && $$('.mod.suffix').length === 3, tiers.join(' '));
    check('rango del tier al pasar el ratón', calculated(), ($('.mod.prefix .tier') || {}).title);
    await overlay.setConfig({ autoSearch: true });

    // 4c. Sin anuncios iguales: busca parecidos y dice qué afijos tiene cada uno.
    overlay._handleItemText(RING_TOP);
    await until(() => /Doom Spiral/.test($('#itemName').textContent)
      && ($$('#results .listing:not(.skeleton)').length > 0 || $('#status.error')), 45000);
    const texts = (sel) => $$(sel).map((n) => n.textContent).join(' ');
    check('sin anuncios iguales, muestra parecidos', !$('#similar').classList.contains('hidden') && $$('.listing .match').length > 0,
      `${$('#similar').textContent} | anuncios ${texts('.listing .match')} | afijos ${texts('.mod .seen')} ${statusText()}`);
    // «These have at least 5 of 6»: el recuento de cada anuncio tiene que cumplirlo.
    const need = Number(($('#similar').textContent.match(/at least (\d+) of/) || [])[1]);
    if (need) {
      check('cada parecido tiene los afijos que promete el aviso',
        $$('.listing .match').every((n) => parseInt(n.textContent, 10) >= need), `mínimo ${need}`);
    }

    // 5. Objeto apilable: precio de poe.ninja + mercado de cambio.
    overlay._handleItemText(ALCHEMY);
    await until(() => !$('#stackView').classList.contains('hidden') && $('#ninja').innerText.trim());
    check('precio de poe.ninja', /\d/.test($('#ninja').innerText), $('#ninja').innerText.replace(/\n/g, ' | '));
    await until(() => loaded('#stackGlyph img'), 10000);
    check('imagen de la divisa', loaded('#stackGlyph img') === 1);
    $('#exchangeBtn').click();
    await until(() => $$('#offers .listing:not(.skeleton)').length > 0 || $('#status.error'));
    check('ofertas del mercado de cambio', $$('#offers .listing:not(.skeleton)').length > 0, $('#status.error') ? statusText() : '');

    // 6. Historial.
    $('#tabHistory').click();
    await until(() => $$('#historyList .hist').length >= 4, 5000);
    check('historial con los cuatro objetos', $$('#historyList .hist').length === 4, `${$$('#historyList .hist').length}`);
    await until(() => loaded('#historyList img') === 4, 10000);
    check('historial con imágenes', loaded('#historyList img') === 4, `${loaded('#historyList img')} de 4`);

    // 7. Si la ventana se queda fuera de las pantallas (se ha quitado un monitor), vuelve al copiar.
    const { invoke } = window.__TAURI__.core;
    await invoke('smoke_in_view', { lose: true });
    await wait(500);
    const lost = !(await invoke('smoke_in_view', { lose: false }));
    await invoke('smoke_copy', { text: ALCHEMY });
    await wait(1000);
    check('fuera de la pantalla, la ventana vuelve al copiar', lost && await invoke('smoke_in_view', { lose: false }), lost ? '' : 'no se ha podido sacar');
  } catch (err) {
    check('sin excepciones', false, String((err && err.stack) || err));
  }

  await finish();
}());

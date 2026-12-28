// Módulo compartido: se carga con require() en Node (pruebas) y con <script>
// en la ventana de Tauri (queda en window.POE.changelog).
// Lo más importante de cada versión. La app lo enseña una vez al reabrirse tras actualizarse
// (y en Ajustes › Actualizaciones › Novedades). `npm version` no deja publicar una versión sin su
// entrada: ponla la primera, con pocos puntos y pensando en quien usa la app, no en el código.
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && Boolean(module.exports);

  const MAX_NEWS = 6; // si se salta de versión, lo más reciente

  // icon: uno de src/renderer/icons.js. en / es: [título, explicación].
  const CHANGES = [
    {
      version: '1.4.3',
      news: [
        {
          icon: 'swap',
          en: ['Choose the trade type', 'At the top of every search: any, or only instant buyout, without in-person trades. Your choice is remembered.'],
          es: ['Elige el tipo de comercio', 'Arriba del todo en cada búsqueda: cualquiera, o solo compra inmediata, sin trato en persona. Se recuerda lo que elijas.'],
        },
      ],
    },
    {
      version: '1.4.2',
      news: [
        {
          icon: 'layout',
          en: ['The window no longer gets lost', 'If something covered it, or it was left off screen, it comes back to the front when you copy an item.'],
          es: ['La ventana ya no se queda escondida', 'Si algo la tapaba o se había quedado fuera de la pantalla, vuelve al frente al copiar un objeto.'],
        },
        {
          icon: 'columns',
          en: ['The window and the market, together', 'With the market open in the browser, the window stays closed. You can now change that in Settings.'],
          es: ['La ventana y el mercado, a la vez', 'Con el mercado abierto en el navegador, la ventana no sale. Ahora puedes cambiarlo en Ajustes.'],
        },
      ],
    },
    {
      version: '1.4.1',
      news: [
        {
          icon: 'chat',
          en: ['Tell me what fails or is missing', 'In Settings, under “Help and support”, you can copy my Discord name to send me a message.'],
          es: ['Cuéntame qué falla o qué falta', 'En Ajustes, en «Ayuda y apoyo», puedes copiar mi nombre de Discord para escribirme.'],
        },
        {
          icon: 'heart',
          en: ['Support the app', 'It is still free. If you find it useful, you can now donate with PayPal.'],
          es: ['Apoya la app', 'Sigue siendo gratis. Si te resulta útil, ahora puedes donar con PayPal.'],
        },
      ],
    },
    {
      version: '1.4.0',
      news: [
        {
          icon: 'currency',
          en: ['Prices in several currencies at once', 'In Settings, under “And also in”, choose where else you want to see every price: Exalted, Divine or Chaos Orbs.'],
          es: ['Precios en varias monedas a la vez', 'En Ajustes, en «Y también en», elige en qué más quieres ver cada precio: orbes exaltados, divinos o de caos.'],
        },
        {
          icon: 'layers',
          en: ['Ready for patch 1.0.1', 'Tiers use the new values, and items that dropped before the patch are recognised too.'],
          es: ['Al día con el parche 1.0.1', 'Los tiers usan los valores nuevos y también se reconocen los objetos de antes del parche.'],
        },
        {
          icon: 'tag',
          en: ['More things with a price', 'Forgemarks, Bloodmarks and Verisium now show their poe.ninja price.'],
          es: ['Más cosas con precio', 'Las marcas de forja, las marcas de sangre y el verisium ya muestran su precio de poe.ninja.'],
        },
        {
          icon: 'spark',
          en: ['What’s new, after every update', 'This summary opens once when the app updates. You can read it again in Settings.'],
          es: ['Las novedades, tras cada actualización', 'Este resumen sale una vez al actualizarse la app. Puedes volver a leerlo en Ajustes.'],
        },
      ],
    },
  ];

  // <0 si a es anterior a b, 0 si es la misma, >0 si es posterior.
  function compareVersions(a, b) {
    const [x, y] = [a, b].map((v) => String(v).split('.').map(Number));
    for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
    return 0;
  }

  // Lo nuevo de `current` para quien viene de la versión `from`: también lo de las versiones que se
  // ha saltado. Sin `from`, solo lo de la última.
  function newsFor(current, from = null, changes = CHANGES) {
    const upTo = changes.filter((c) => compareVersions(c.version, current) <= 0).sort((a, b) => compareVersions(b.version, a.version));
    const since = from && compareVersions(from, current) < 0 ? upTo.filter((c) => compareVersions(c.version, from) > 0) : upTo.slice(0, 1);
    return since.flatMap((c) => c.news).slice(0, MAX_NEWS);
  }

  // ¿Toca enseñarlas? seen: última versión de la que ya se han visto (null si se actualiza desde la
  // 1.3.0 o anterior, que no lo guardaban).
  const isPending = (current, seen, changes = CHANGES) => (!seen || compareVersions(seen, current) < 0) && newsFor(current, seen, changes).length > 0;

  const api = { CHANGES, MAX_NEWS, compareVersions, newsFor, isPending };
  if (isNode) module.exports = api;
  else (root.POE = root.POE || {}).changelog = api;
})(typeof window !== 'undefined' ? window : globalThis);

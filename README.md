# POE2 Price Overlay

Ventana superpuesta para Path of Exile 2 (macOS, Windows y Linux). Pasas el ratón por un objeto, pulsas **Ctrl+C** (Cmd+C en Mac) y aparece una ventana con el precio.

## Qué hace

**Equipo (anillos, armas, armaduras…)**
- Lista los modificadores del objeto, cada uno con su casilla y sus valores mínimo y máximo editables. Con **Ctrl+Alt+C** separa prefijos y sufijos y muestra su tier.
- Busca en la web oficial de trade con los modificadores marcados y enseña los anuncios.
- Mínimo por defecto a elegir: valor −10 %, suelo del tier (con Ctrl+Alt+C) o valor exacto.
- Ofrece totales para filtrar: resistencias (elementales, de caos y totales), atributos, vida, y prefijos o sufijos libres.
- Filtros de base exacta, iLvl, calidad, engarces, corrompido y vendedores online.
- **Comparación**: cada búsqueda queda guardada con los afijos que usó (en verde los añadidos y tachados los quitados respecto a la anterior), el número de anuncios, el más barato y la mediana. Pulsa una fila para recuperar esa selección.

**Objetos apilables (divisas, runas, esencias, núcleos de alma…)**
- Precio de poe.ninja por unidad y de la pila entera.
- Botón para ver las ofertas del mercado de cambio de GGG.

**Precios en una sola divisa**
- Los precios en otras divisas se convierten a la divisa elegida (exaltados, divinos o caos) con los tipos de cambio de poe.ninja. La mediana y el más barato también se dan en esa divisa.

**Historial**
- Pestaña con cada objeto consultado: fecha, anuncios, precio más barato y mediana. Se exporta a CSV, que se abre bien en Excel.

## Uso

Hace falta [Node.js](https://nodejs.org) y [Rust](https://rustup.rs). En Linux, además, las dependencias de sistema de Tauri (WebKitGTK, etc.; ver [requisitos de Tauri](https://v2.tauri.app/start/prerequisites/)).

```bash
npm install
npm start      # compila y abre la app en modo desarrollo
```

- `Alt+Shift+P` muestra u oculta la ventana. `Enter` busca, `Esc` la oculta y 📌 la fija para que no se oculte al volver al juego.
- El juego tiene que estar en **pantalla completa en ventana** (windowed fullscreen) para que la superposición se vea encima.

### Ajustes (⚙)

| Ajuste | Por defecto | Qué hace |
|---|---|---|
| Idioma | el del sistema | Inglés o español. Todo se traduce, también modificadores y anuncios |
| Liga | la actual | Liga en la que se busca |
| Mostrar precios en | Exaltados | Divisa a la que se convierten los precios |
| Posición de la ventana | Junto al cursor | O «donde la dejé la última vez». El tamaño se recuerda siempre |
| Buscar nada más copiar | Sí | Si lo desactivas, solo se busca al pulsar Buscar |
| Quitar el foco al juego | No | La ventana aparece sin quitar el foco al juego y lo toma cuando haces clic en ella |
| Devolver el portapapeles | Sí | Tras leer el objeto, el portapapeles vuelve a tener lo que había antes. Así copiar el mismo objeto dos veces se detecta las dos veces. Desactívalo si quieres pegar el texto del objeto en otro sitio |

## Límites de GGG

GGG limita las búsquedas por IP: 5 cada 10 s, 15 por minuto y 30 cada 5 min. Si se superan, el bloqueo puede durar hasta 30 minutos.
- La app sigue el recuento real del servidor, que incluye lo que hagas en la web de trade. Bajo el botón Buscar indica cuántas búsquedas te quedan.
- Si te acercas al límite, avisa en lugar de buscar.
- Una búsqueda idéntica en los últimos 3 minutos se sirve desde caché, sin gastar búsquedas.
- Los anuncios ya descargados no se vuelven a pedir.

## Cumplimiento de las normas de GGG

- Solo lee el portapapeles que el propio juego rellena al pulsar Ctrl+C. No lee memoria, no inyecta código y no toca el cliente.
- No envía pulsaciones ni acciones al juego.
- En ⚙ puedes añadir un contacto al User-Agent, como pide GGG a las herramientas de terceros.

## Idiomas

- El idioma del juego se detecta solo por la cabecera del texto copiado. Puedes jugar en inglés y ver la app en español, o al revés.
- Los modificadores se traducen con los textos oficiales de la API de trade de cada idioma. La búsqueda se lanza en la web del idioma del juego y los anuncios se piden en la del idioma de la app.
- El nombre y la base del objeto copiado se muestran tal como los da el juego, porque las listas de bases no coinciden entre idiomas.
- Para añadir un idioma: nueva entrada en `src/i18n.js` y su web de trade en `SITES` (`src/trade.js`). La prueba `test/i18n.test.js` avisa si falta algún texto.

## Instaladores

```bash
npm run build
```

Genera el instalador del sistema en el que se ejecuta (Tauri no compila para otros sistemas desde un Mac): `.app` y `.dmg` en macOS, `.msi` y `.exe` en Windows, `.deb`, `.rpm` y AppImage en Linux. Salen en `src-tauri/target/release/bundle/`.

La app usa el navegador web del propio sistema (WebKit en macOS y Linux, WebView2 en Windows) en vez de llevar uno dentro como Electron:

| | Electron (v0.2) | Tauri (v0.3) |
|---|---|---|
| `.dmg` (macOS, Apple Silicon) | 110 MB | 3,2 MB |

Instalada, la app de Tauri ocupa 6,6 MB.

Hay que tener en cuenta:
- **macOS**: la app no está firmada por un desarrollador de Apple. La primera vez hay que abrirla con clic derecho → Abrir. Para distribuirla sin ese aviso hace falta una cuenta de Apple Developer y configurar la firma y la notarización.
- **Windows**: sin certificado de firma, SmartScreen mostrará un aviso la primera vez. Windows 10 y 11 ya traen WebView2; si faltara, el instalador lo descarga.
- **Actualizaciones automáticas**: de momento no hay. Tauri las admite con su plugin `updater`, pero necesita una clave para firmar cada versión y un sitio donde publicarlas (por ejemplo, las releases de GitHub).

## Pruebas

```bash
npm test        # pruebas unitarias (sin red)
npm run smoke   # prueba de extremo a extremo con la app real
```

`npm run smoke` compila la app y la arranca en modo prueba, con una carpeta de datos aparte y sin tocar tu portapapeles. Dentro de la propia ventana procesa un anillo y un orbe y comprueba 13 cosas: búsqueda, traducción, afijos, caché, cambio de idioma, conversión de divisas, poe.ninja, mercado de cambio e historial. Necesita conexión y gasta 2 o 3 búsquedas del límite de GGG.

## Estructura

| Archivo | Qué hace |
|---|---|
| `src-tauri/src/lib.rs` | Parte nativa (Rust): ventana superpuesta, portapapeles, atajo, bandeja y posición |
| `src-tauri/capabilities/` | Qué puede hacer la ventana: solo las webs de trade y poe.ninja y su carpeta de datos |
| `src/renderer/backend.js` | Búsquedas, caché, precios, historial y ajustes |
| `src/parser.js` | Convierte el texto copiado en un objeto (cabecera, propiedades, modificadores y rangos de tier) |
| `src/stats.js` | Empareja cada línea con su ID de stat de trade y calcula totales y afijos libres |
| `src/query.js` | Construye las consultas de búsqueda y del mercado de cambio |
| `src/trade.js` | Cliente de la API de trade con limitador sincronizado con el servidor |
| `src/prices.js` | Tipos de cambio de poe.ninja y conversión entre divisas |
| `src/history.js` | Historial en disco y exportación CSV |
| `src/i18n.js` | Textos de la app en cada idioma |
| `src/renderer/app.js` | Interfaz |
| `src/renderer/smoke.js`, `scripts/smoke.js` | Prueba de extremo a extremo |

## Limitaciones conocidas

- La mediana se calcula sobre los 10 primeros anuncios (los más baratos).
- poe.ninja no tiene precio de todo (por ejemplo, de las gemas de linaje). En ese caso se muestra el precio en la divisa original, sin conversión.
- Con el cliente en español, algunos nombres de clase de objeto pueden no reconocerse. En ese caso se busca por la base exacta. Los textos de la cabecera en español (`Clase de objeto`, `Rareza`…) no se han probado todavía con el juego real.
- En Linux con Wayland, la ventana siempre encima depende del compositor. Con XWayland suele funcionar.
- Las líneas que no se encuentran en la API aparecen en gris y no se pueden marcar.

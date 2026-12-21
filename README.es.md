<p align="center">
  <img src="docs/banner.png" alt="POE2 Price Overlay — tasa objetos de Path of Exile 2 con Ctrl+C" width="100%">
</p>

<p align="center">
  <a href="../../releases/latest"><img alt="Descargar" src="https://img.shields.io/badge/descargar-última%20versión-e5b357?style=for-the-badge&labelColor=1a1612"></a>
  <img alt="macOS · Windows · Linux" src="https://img.shields.io/badge/macOS%20·%20Windows%20·%20Linux-1a1612?style=for-the-badge">
  <img alt="Licencia MIT" src="https://img.shields.io/badge/licencia-MIT-1a1612?style=for-the-badge">
</p>

<p align="center"><a href="README.md">English</a> · <b>Español</b></p>

Un tasador pequeño y rápido para **Path of Exile 2**. Pasas el ratón por un objeto en el juego, pulsas **Ctrl+C** y junto al cursor aparece una ventana con el precio más barato y la mediana de la web oficial de trade. Quita un afijo y verás cuánto vale de verdad.

- 🪶 **Ligera**: el instalador ocupa 4 MB. Está hecha con [Tauri](https://tauri.app), que usa el navegador del sistema en vez de llevar uno dentro.
- 🧭 **No estorba**: siempre encima, no le quita el foco al juego y te devuelve el portapapeles después de leer el objeto.
- 🌍 **En español e inglés**: toda la interfaz, los afijos y los anuncios. El idioma del juego se detecta solo.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/item-es.png" alt="Precio de un anillo"></td>
<td width="50%"><img src="docs/screenshots/currency-es.png" alt="Precio de una divisa en poe.ninja"></td>
</tr>
</table>

## Descargar

Descarga la última versión desde la **[página de Releases](../../releases/latest)**:

| Sistema | Archivo |
|---|---|
| macOS, Apple Silicon (M1 o posterior) | `…_aarch64.dmg` |
| macOS, Intel | `…_x64.dmg` |
| Windows 10 / 11 | `…_x64-setup.exe` (o `.msi`) |
| Linux | `.AppImage`, `.deb` o `.rpm` |

<details>
<summary><b>macOS dice que la app «no se puede abrir» o que «Apple no ha podido verificarla»</b></summary>

La app es gratuita y no está firmada con un certificado de desarrollador de Apple (es de pago), así que macOS pide confirmación la primera vez:

1. Arrastra **POE2 Price Overlay** a **Aplicaciones** y ábrela una vez. Cierra el aviso.
2. Ve a **Ajustes del Sistema › Privacidad y seguridad**, baja hasta el final y pulsa **Abrir igualmente**.

Si prefieres la Terminal, esto quita la marca de descarga:

```bash
xattr -dr com.apple.quarantine "/Applications/POE2 Price Overlay.app"
```
</details>

<details>
<summary><b>Windows muestra «Windows protegió su PC»</b></summary>

Pulsa **Más información › Ejecutar de todas formas**. SmartScreen avisa con cualquier app que no tenga un certificado de firma de pago. Windows 10 y 11 ya traen WebView2; si faltara, el instalador lo descarga.
</details>

<details>
<summary><b>Linux</b></summary>

AppImage: `chmod +x POE2*.AppImage` y ejecútala. La ventana siempre encima funciona en X11. En Wayland depende del compositor; con XWayland suele funcionar.
</details>

## Cómo se usa

1. Juega en **pantalla completa en ventana** (windowed fullscreen) para que la ventana se vea encima del juego.
2. Pasa el ratón por un objeto y pulsa **Ctrl+C**. La app calcula el tier de cada afijo y si es prefijo o sufijo. Con **Ctrl+Alt+C** el juego los da exactos.
3. El precio aparece al momento. Marca o desmarca afijos, cambia los mínimos y pulsa **Buscar** (o Enter) para comparar.

| Atajo | Qué hace |
|---|---|
| `Ctrl+C` en el juego | Tasa el objeto bajo el cursor |
| `Alt+Shift+P` | Muestra u oculta la ventana |
| `Enter` / `Esc` | Buscar / ocultar |

## Qué hace

**El precio, a la vista.** Una tarjeta grande muestra el anuncio más barato y la mediana de los 10 más baratos, un indicador de liquidez (cuántos anuncios hay) y una franja con el reparto de esos 10 precios, para que un anuncio tirado de precio no te engañe.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/history-es.png" alt="Historial de objetos consultados"></td>
<td width="50%"><img src="docs/screenshots/settings-es.png" alt="Ajustes"></td>
</tr>
</table>

**Equipo (anillos, armas, armaduras…)**
- Cada afijo tiene su casilla y un mínimo editable. El mínimo por defecto puede ser el valor −10 %, el suelo del tier o el valor exacto.
- **Tier de todos los afijos**, también con Ctrl+C normal: la app lo calcula por los valores con las tablas de modificadores de PoE2, distingue prefijos y sufijos y enseña el rango del tier al pasar el ratón. Si un valor admite varias lecturas (un afijo doble como evasión + vida, o la rareza como prefijo o sufijo), el tier lleva «?» y se listan todas. En los anuncios se ve el tier que da GGG para cada afijo.
- Totales para filtrar: resistencias (elementales, de caos y totales), atributos, vida, y prefijos o sufijos libres.
- Filtros de base exacta, iLvl, calidad, engarces, corrompido y vendedores online.
- **Comparación**: cada búsqueda queda guardada con lo que cambió (afijos añadidos en verde y quitados en rojo), el número de anuncios, el más barato y la mediana. Pulsa una fila para recuperar esa selección.

**Divisas y objetos apilables (orbes, runas, esencias, núcleos de alma…)**
- Precio de poe.ninja por unidad y de la pila entera.
- Con un clic, las ofertas del mercado de cambio de GGG.

**Todo en una divisa.** Los precios en otras divisas se convierten a exaltados, divinos o caos con los tipos de cambio de poe.ninja.

**Historial.** Cada objeto consultado se guarda con sus precios y se puede exportar a CSV (se abre bien en Excel).

### Ajustes (⚙)

| Ajuste | Por defecto | Qué hace |
|---|---|---|
| Idioma | el del sistema | Inglés o español |
| Liga | la actual | Liga en la que se busca |
| Mostrar precios en | Orbe exaltado | Divisa en la que se muestran todos los precios |
| Posición de la ventana | Junto al cursor | O «donde la dejé». El tamaño se recuerda siempre |
| Buscar nada más copiar | Sí | Si lo desactivas, solo busca al pulsar Buscar |
| Quitar el foco al juego | No | La ventana aparece sin quitar el foco y lo toma cuando haces clic en ella |
| Devolver el portapapeles | Sí | Tras leer el objeto, el portapapeles vuelve a tener lo que había antes |

## ¿Está permitido?

Sí. Funciona como los tasadores que GGG ya tolera:
- Solo lee el texto que el propio juego copia al pulsar Ctrl+C. No lee la memoria del juego, no inyecta código y no modifica el cliente.
- No envía pulsaciones ni acciones al juego.
- Usa la API pública de trade y **respeta los límites de GGG**. Sigue el recuento real del servidor, muestra cuántas búsquedas te quedan, avisa en lugar de buscar si estás cerca del límite y sirve las búsquedas idénticas desde una caché de 3 minutos.
- En ⚙ puedes añadir un contacto al User-Agent, como pide GGG a las herramientas de terceros.

## Compilar desde el código

Hace falta [Node.js](https://nodejs.org) 20 o superior y [Rust](https://rustup.rs). En Linux, además, las [dependencias de sistema de Tauri](https://v2.tauri.app/start/prerequisites/).

```bash
npm install
npm start          # modo desarrollo
npm run build      # instalador del sistema actual, en src-tauri/target/release/bundle/
npm test           # pruebas unitarias (sin red)
npm run smoke      # prueba de extremo a extremo con la app y la API reales (gasta 2-3 búsquedas)
npm run preview    # interfaz con datos de ejemplo en el navegador, sin Tauri ni red
npm run assets     # regenera iconos, fondo del instalador, capturas y portada (macOS + Chrome)
npm run tiers      # actualiza la tabla de tiers (src/tiers-data.js) tras un parche del juego
npm run check-tiers # compara los tiers calculados con los de GGG en anuncios reales (pocas peticiones a la API)
```

**Publicar una versión:** sube una etiqueta como `v0.4.0`. El [workflow de Release](.github/workflows/release.yml) compila los instaladores de macOS (Apple Silicon e Intel), Windows y Linux y crea un borrador de release con todos. Revísalo y pulsa Publish.

| Ruta | Qué hace |
|---|---|
| `src-tauri/src/lib.rs` | Parte nativa (Rust): ventana superpuesta, portapapeles, atajo, bandeja y posición |
| `src-tauri/capabilities/` | Qué puede hacer la ventana: solo las webs de trade, poe.ninja y su carpeta de datos |
| `src/renderer/` | Interfaz (`app.js`), lógica de la app (`backend.js`) y estilos |
| `src/parser.js` | Convierte el texto copiado en un objeto (cabecera, propiedades, afijos y rangos de tier) |
| `src/stats.js` | Empareja cada línea con su ID de stat de trade y calcula totales y afijos libres |
| `src/query.js`, `src/trade.js` | Consultas de búsqueda y cliente de la API de trade con su limitador |
| `src/prices.js` | Tipos de cambio de poe.ninja y conversión entre divisas |
| `src/tiers.js`, `src/tiers-data.js` | Tier de cada afijo calculado por su valor (tabla generada con `npm run tiers` a partir de [repoe-fork](https://repoe-fork.github.io/poe2/)) |
| `src/i18n.js` | Todos los textos de la interfaz en cada idioma |

**Añadir un idioma:** nueva entrada en `src/i18n.js` y su web de trade en `SITES` (`src/trade.js`). La prueba `test/i18n.test.js` avisa si falta algún texto.

## Limitaciones conocidas

- La mediana se calcula sobre los 10 anuncios más baratos.
- poe.ninja no tiene precio de todo (por ejemplo, de las gemas de linaje). En ese caso el precio queda en su divisa original.
- Todavía no hay actualizaciones automáticas. Las versiones nuevas están en la página de Releases.
- Los textos de cabecera en español (`Clase de objeto`, `Rareza`…) aún no se han probado con el juego real.

## Licencia

[MIT](LICENSE). Este producto no está afiliado ni respaldado por Grinding Gear Games.

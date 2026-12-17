# POE2 Price Overlay

Ventana superpuesta para Path of Exile 2 (macOS, Windows y Linux). Pasas el ratón por un objeto, pulsas **Ctrl+C** (Cmd+C en Mac) y aparece una ventana con:

- Los modificadores del objeto, cada uno con su casilla y sus valores mínimo y máximo editables.
- Una búsqueda en la web oficial de trade con los modificadores marcados.
- Una tabla de **comparación**: cada búsqueda queda guardada con los afijos que usó (en verde los añadidos y tachados los quitados respecto a la anterior), el número de anuncios, el más barato y la mediana. Pulsa una fila para recuperar esa selección.

Con **Ctrl+Alt+C** el juego indica qué afijos son prefijos y cuáles sufijos, con su tier. Así funcionan los botones «Solo prefijos» y «Solo sufijos».

## Uso

```bash
npm install
npm start
```

- `Alt+Shift+P` muestra u oculta la ventana. También aparece un icono en la bandeja o barra de menú con la opción de salir.
- `Enter` busca y `Esc` oculta la ventana. 📌 la fija para que no se oculte al volver al juego.
- En ⚙ eliges la liga y el idioma de la app (inglés o español). Al empezar se usa el idioma del sistema.

## Idiomas

Todo se muestra en el idioma elegido: interfaz, modificadores del objeto, totales, categoría, divisas, anuncios y mensajes de error.

- El idioma del juego se detecta solo por la cabecera del texto copiado. Puedes jugar en inglés y ver la app en español, o al revés.
- Los modificadores se traducen con los textos oficiales de la API de trade de cada idioma.
- La búsqueda se lanza en la web del idioma del juego y los anuncios se piden en la web del idioma de la app.
- El nombre y la base del objeto copiado se muestran tal como los da el juego, porque las listas de bases no coinciden entre idiomas.
- Si cambias de idioma con un objeto abierto, se conservan la selección y la comparación, y los anuncios se vuelven a pedir traducidos.
- Para añadir un idioma: nueva entrada en `src/i18n.js` y su web de trade en `SITES` (`src/trade.js`). La prueba `test/i18n.test.js` avisa si falta algún texto.
- El juego tiene que estar en **pantalla completa en ventana** (windowed fullscreen) para que la superposición se vea encima.

## Cumplimiento de las normas de GGG

- Solo lee el portapapeles que el propio juego rellena al pulsar Ctrl+C. No lee memoria, no inyecta código y no toca el cliente.
- No envía pulsaciones ni acciones al juego.
- Respeta los límites de peticiones que anuncia la API (`X-Rate-Limit-*`). Si te acercas al límite, avisa en vez de seguir.
- En ⚙ puedes añadir un contacto al User-Agent, como pide GGG a las herramientas de terceros.

## Estructura

| Archivo | Qué hace |
|---|---|
| `src/main.js` | Ventana, vigilancia del portapapeles, atajo global, bandeja y llamadas a la API |
| `src/parser.js` | Convierte el texto copiado en un objeto (cabecera, iLvl y modificadores) |
| `src/stats.js` | Empareja cada línea con su ID de stat de trade y calcula los totales |
| `src/query.js` | Construye la consulta de búsqueda |
| `src/trade.js` | Cliente HTTP de la API con limitador de peticiones |
| `src/i18n.js` | Textos de la app en cada idioma |
| `src/renderer/` | Interfaz |

Para lanzar las pruebas: `npm test`.

## Limitaciones conocidas

- La mediana se calcula sobre los 10 primeros anuncios (los más baratos).
- Con el cliente en español, algunos nombres de clase de objeto pueden no reconocerse. En ese caso se busca por la base exacta.
- Los textos de la cabecera del objeto en español (`Clase de objeto`, `Rareza`…) no se han probado todavía con el juego real.
- En Linux con Wayland, la ventana siempre encima depende del compositor. Con XWayland suele funcionar.
- Las líneas que no se encuentran en la API aparecen en gris y no se pueden marcar.

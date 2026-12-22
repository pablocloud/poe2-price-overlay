#!/bin/sh
# npm run assets: regenera las imágenes a partir de sus fuentes (SVG y HTML).
#   build/icon.svg            -> build/icon.png y src-tauri/icons/*
#   build/tray*.svg           -> src-tauri/icons/tray*.png (icono de la barra de menú)
#   build/dmg-background.html -> build/dmg-background.png (fondo del instalador de macOS)
#   vista previa (mock)       -> docs/screenshots/*.png
#   scripts/assets/banner.html -> docs/banner.png y docs/social-preview.png
# Con «npm run assets -- capturas» solo se rehacen las capturas y la portada.
# Necesita macOS con Google Chrome (o CHROME=/ruta/al/navegador).
set -e
cd "$(dirname "$0")/.."
ROOT="$PWD"
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
TMP="$(mktemp -d)"
PORT=5178

shoot() { # salida  ancho,alto  url  [escala]
  "$CHROME" --headless=new --force-prefers-reduced-motion --disable-gpu --hide-scrollbars --allow-file-access-from-files \
    --default-background-color=00000000 --force-device-scale-factor="${4:-2}" \
    --user-data-dir="$TMP/profile" --window-size="$2" --virtual-time-budget=5000 \
    --screenshot="$1" "$3" >/dev/null 2>&1
}
shoot_phone() { # salida  url: dentro de un marco de móvil
  shoot "$1" 500,880 "http://127.0.0.1:$PORT/phone.html#$2"
  sips -c 1660 840 "$1" >/dev/null # sin los márgenes transparentes
}
svg() { echo "file://$ROOT/scripts/assets/svg.html?src=../../$1&size=$2"; }

if [ "$1" != capturas ]; then
echo "Iconos"
shoot build/icon.png 1024,1024 "$(svg build/icon.svg 1024)" 1
shoot src-tauri/icons/tray.png 64,64 "$(svg build/tray.svg 64)" 1
shoot src-tauri/icons/tray-template.png 64,64 "$(svg build/tray-template.svg 64)" 1
npx tauri icon build/icon.png -o "$TMP/icons" >/dev/null
for f in src-tauri/icons/*; do
  name="$(basename "$f")"
  [ -f "$TMP/icons/$name" ] && cp "$TMP/icons/$name" "$f"
done

echo "Fondo del instalador"
shoot "$TMP/dmg.png" 660,400 "file://$ROOT/build/dmg-background.html" 2
sips -s format png -s dpiWidth 144 -s dpiHeight 144 "$TMP/dmg.png" --out build/dmg-background.png >/dev/null
fi

echo "Capturas"
PORT=$PORT node scripts/preview/server.js >/dev/null &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
sleep 1
page() { echo "http://127.0.0.1:$PORT/renderer/index.html?$1"; }
shoot docs/screenshots/welcome.png 500,640 "$(page 'view=empty&lang=en')"
shoot docs/screenshots/item.png 500,690 "$(page 'view=item&lang=en')"
shoot docs/screenshots/compare.png 500,850 "$(page 'view=compare&lang=en')"
shoot docs/screenshots/compare-es.png 500,850 "$(page 'view=compare&lang=es')"
shoot docs/screenshots/similar.png 500,690 "$(page 'view=similar&lang=en')"
shoot docs/screenshots/similar-es.png 500,690 "$(page 'view=similar&lang=es')"
shoot docs/screenshots/currency.png 500,380 "$(page 'view=stack&lang=en')"
shoot docs/screenshots/item-es.png 500,690 "$(page 'view=item&lang=es')"
shoot docs/screenshots/currency-es.png 500,380 "$(page 'view=stack&lang=es')"
shoot docs/screenshots/history.png 500,370 "$(page 'view=history&lang=en')"
shoot docs/screenshots/settings.png 500,720 "$(page 'view=item&lang=en&settings=1')"
shoot docs/screenshots/history-es.png 500,370 "$(page 'view=history&lang=es')"
shoot docs/screenshots/settings-es.png 500,720 "$(page 'view=item&lang=es&settings=1')"
shoot_phone docs/screenshots/phone.png "$(page 'view=item&lang=en&phone=1')"
shoot_phone docs/screenshots/phone-es.png "$(page 'view=item&lang=es&phone=1')"
shoot docs/screenshots/second-screen.png 500,560 "$(page 'view=item&lang=en&settings=phone')"
shoot docs/screenshots/second-screen-es.png 500,560 "$(page 'view=item&lang=es&settings=phone')"

market() { # nombre  parámetros: la página de mercado en los dos idiomas
  shoot "docs/screenshots/$1.png" 1440,900 "http://127.0.0.1:$PORT/market/index.html?$2&lang=en" 1.5
  shoot "docs/screenshots/$1-es.png" 1440,900 "http://127.0.0.1:$PORT/market/index.html?$2&lang=es" 1.5
}
market market 'view=item'
market market-search 'view=search&side=1'
market market-exchange 'view=exchange'

echo "Portada"
shoot docs/banner.png 1280,640 "file://$ROOT/scripts/assets/banner.html" 2
sips -Z 1280 docs/banner.png --out docs/social-preview.png >/dev/null
echo "Listo"

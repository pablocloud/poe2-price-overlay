#!/usr/bin/env bash
# Prueba real del actualizador en macOS, sin GitHub (npm run test-update):
#   1. compila la versión siguiente (X.Y.Z+1) firmada, como hace el workflow de Release;
#   2. compila la versión actual, que busca actualizaciones en un servidor local;
#   3. sirve latest.json y el .app.tar.gz, y abre la versión actual en modo prueba
#      (POE2_OVERLAY_SMOKE=update): debe ver el aviso, instalar, reiniciarse, arrancar ya con la nueva y
#      enseñar el resumen de novedades.
# La app de prueba va en una carpeta temporal: no toca la que tengas en Aplicaciones.
# Firma con TAURI_SIGNING_PRIVATE_KEY (ruta o contenido); por defecto ~/.tauri/poe2-price-overlay.key.
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(uname)" = Darwin ] || { echo "Esta prueba es solo para macOS"; exit 1; }

export TAURI_SIGNING_PRIVATE_KEY=${TAURI_SIGNING_PRIVATE_KEY:-$HOME/.tauri/poe2-price-overlay.key}
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD=${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}
PORT=${PORT:-5179}
# Ruta real: en macOS /var es un enlace y el actualizador no trabaja con la app detrás de uno.
WORK=$(cd "$(mktemp -d "${TMPDIR:-/tmp}/poe2-update-test.XXXXXX")" && pwd -P)
CUR=$(node -p "require('./src-tauri/tauri.conf.json').version")
NEXT=$(node -p "process.argv[1].split('.').map(Number).map((n, i) => i === 2 ? n + 1 : n).join('.')" "$CUR")
BUNDLE=src-tauri/target/release/bundle/macos
APP="POE2 Price Overlay.app"

# Configuración solo para la prueba: actualizaciones desde http://127.0.0.1.
node -e '
  const [port, work] = process.argv.slice(1);
  const local = { plugins: { updater: { endpoints: [`http://127.0.0.1:${port}/latest.json`], dangerousInsecureTransportProtocol: true } } };
  const fs = require("fs");
  fs.writeFileSync(`${work}/old.json`, JSON.stringify(local));
  fs.writeFileSync(`${work}/new.json`, JSON.stringify({ ...local, bundle: { createUpdaterArtifacts: true } }));
' "$PORT" "$WORK"
# La versión siguiente lleva sus propias novedades: debe enseñarlas al reabrirse.
cp -R src "$WORK/src"
sed -i '' "s/version: '$CUR'/version: '$NEXT'/" "$WORK/src/changelog.js"
node -e 'const f=process.argv[1]; const c=JSON.parse(require("fs").readFileSync(f)); c.version=process.argv[2]; c.build={frontendDist:process.argv[3]}; require("fs").writeFileSync(f, JSON.stringify(c))' "$WORK/new.json" "$NEXT" "$WORK/src"

echo "1/4 Compilando la versión $NEXT firmada"
npx tauri build --bundles app --config "$WORK/new.json" >"$WORK/build-new.log" 2>&1 || { tail -20 "$WORK/build-new.log"; exit 1; }
mkdir -p "$WORK/server" "$WORK/old"
cp "$BUNDLE/$APP.tar.gz" "$WORK/server/POE2-Price-Overlay-macOS.app.tar.gz"
cp "$BUNDLE/$APP.tar.gz.sig" "$WORK/server/POE2-Price-Overlay-macOS.app.tar.gz.sig"

echo "2/4 Compilando la versión $CUR"
npx tauri build --bundles app --config "$WORK/old.json" >"$WORK/build-old.log" 2>&1 || { tail -20 "$WORK/build-old.log"; exit 1; }
ditto "$BUNDLE/$APP" "$WORK/old/$APP"

echo "3/4 Publicando latest.json en http://127.0.0.1:$PORT"
printf -- '- Prueba local del actualizador\n' > "$WORK/notes.txt"
PARTIAL=1 node scripts/updater-manifest.js "$WORK/server" "$NEXT" "http://127.0.0.1:$PORT" "$WORK/notes.txt"
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$WORK/server" >"$WORK/server.log" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT
sleep 1

echo "4/4 Abriendo la versión $CUR en modo prueba"
# El informe va a un archivo: tras actualizarse, macOS reinicia la app sin conectarla a esta terminal.
LOG="$WORK/smoke.log"
POE2_OVERLAY_SMOKE=update POE2_OVERLAY_SMOKE_LOG="$LOG" \
  "$WORK/old/$APP/Contents/MacOS/poe2-price-overlay" >"$WORK/app.log" 2>&1 || true
touch "$LOG"
# La versión nueva arranca sola y añade su parte al mismo informe. Se espera a que acabe.
for _ in $(seq 1 120); do grep -qE "Todo correcto|comprobaciones fallidas" "$LOG" && break; sleep 1; done
grep -E "^\[js\]|Todo correcto|fallidas" "$LOG" || true
echo "Descargas servidas: $(grep -c 'GET /' "$WORK/server.log" || true)"

INSTALLED=$(/usr/libexec/PlistBuddy -c "Print CFBundleShortVersionString" "$WORK/old/$APP/Contents/Info.plist")
echo "Versión de la app tras la prueba: $INSTALLED (carpeta: $WORK)"
if [ "$INSTALLED" = "$NEXT" ] && grep -q "✔ versión $NEXT: resumen de novedades" "$LOG" && grep -q "versión $NEXT: sin versiones nuevas" "$LOG" && grep -q "Todo correcto" "$LOG"; then
  echo "Actualización correcta: $CUR → $NEXT"
else
  echo "La actualización no ha funcionado"; exit 1
fi

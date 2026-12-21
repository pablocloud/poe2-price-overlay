#!/usr/bin/env bash
# Publica los instaladores de <carpeta> en la release vX.Y.Z (versión de src-tauri/tauri.conf.json).
# Lo usa .github/workflows/release.yml en cada push a main; necesita gh con GH_TOKEN.
#   - Si la release no existe, la crea con la lista de cambios desde la versión anterior.
#   - Si ya existe (push sin subir la versión), sustituye los instaladores y mueve la etiqueta al commit nuevo.
#   - Escribe latest.json con las firmas .sig para el actualizador de la app y lo sube el último,
#     cuando los instaladores ya están en su sitio. Las .sig no se suben sueltas.
# DRY_RUN=1 solo escribe las notas y dice qué haría, sin tocar GitHub.
set -euo pipefail

DIR=${1:?uso: publish-release.sh <carpeta con los instaladores>}
REPO=${GITHUB_REPOSITORY:?falta GITHUB_REPOSITORY (owner/repo)}
SHA=${GITHUB_SHA:-$(git rev-parse HEAD)}
VERSION=$(node -p "require('./src-tauri/tauri.conf.json').version")
TAG="v$VERSION"
URL="https://github.com/$REPO/releases/download/$TAG"

# Cambios desde la versión anterior (etiqueta vX.Y.Z más reciente que no sea esta).
PREV=$(git describe --tags --abbrev=0 --match 'v[0-9]*' --exclude "$TAG" "$SHA" 2>/dev/null || true)
CHANGES=$(git log --no-merges --max-count=40 --pretty='- %s' ${PREV:+"$PREV.."}"$SHA")

# latest.json para el actualizador (lee las .sig); después las firmas salen de la carpeta.
CHANGES_FILE=$(mktemp)
printf '%s\n' "$CHANGES" > "$CHANGES_FILE"
node scripts/updater-manifest.js "$DIR" "$VERSION" "$URL" "$CHANGES_FILE"
SIGS=$(mktemp -d)
mv "$DIR"/*.sig "$SIGS"/ 2>/dev/null || true

# Sumas SHA-256 para quien quiera comprobar la descarga.
sha256() { if command -v sha256sum >/dev/null; then sha256sum -- "$@"; else shasum -a 256 -- "$@"; fi; }
SUMS=$(mktemp)
(cd "$DIR" && for f in *; do case "$f" in SHA256SUMS.txt|latest.json) ;; *) sha256 "$f" ;; esac; done) > "$SUMS"
mv "$SUMS" "$DIR/SHA256SUMS.txt"
FILES=()
for f in "$DIR"/*; do [ "$(basename "$f")" = latest.json ] || FILES+=("$f"); done

NOTES=$(mktemp)
cat > "$NOTES" <<EOF
## Download · Descarga

| System · Sistema | File · Archivo |
|---|---|
| macOS (Apple Silicon & Intel) | [POE2-Price-Overlay-macOS.dmg]($URL/POE2-Price-Overlay-macOS.dmg) |
| Windows 10 / 11 | [POE2-Price-Overlay-Windows-Setup.exe]($URL/POE2-Price-Overlay-Windows-Setup.exe) · [.msi]($URL/POE2-Price-Overlay-Windows.msi) |
| Linux | [.AppImage]($URL/POE2-Price-Overlay-Linux.AppImage) · [.deb]($URL/POE2-Price-Overlay-Linux.deb) · [.rpm]($URL/POE2-Price-Overlay-Linux.rpm) |

**macOS:** the app is not signed with a paid Apple certificate. Open it once, then go to *System Settings › Privacy & Security* and click *Open Anyway*.
**Windows:** if SmartScreen warns you, click *More info › Run anyway*.

**macOS:** la app no está firmada con un certificado de pago de Apple. Ábrela una vez y luego ve a *Ajustes del Sistema › Privacidad y seguridad* y pulsa *Abrir igualmente*.
**Windows:** si SmartScreen avisa, pulsa *Más información › Ejecutar de todas formas*.

## Changes · Cambios

${CHANGES:-- Initial release · Primera versión}

<sub>Build ${SHA:0:7}${PREV:+ · [$PREV...$TAG](https://github.com/$REPO/compare/$PREV...$TAG)}</sub>
EOF

if [ "${DRY_RUN:-}" = 1 ]; then
  echo "Release $TAG en $REPO (commit $SHA), archivos:"; ls -1 "$DIR"; echo; cat "$NOTES"; echo; cat "$DIR/latest.json"; exit 0
fi

if gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1; then
  echo "La release $TAG ya existe: se actualizan los instaladores y la etiqueta pasa a $SHA."
  gh api -X PATCH "repos/$REPO/git/refs/tags/$TAG" -f sha="$SHA" -F force=true >/dev/null
  gh release upload "$TAG" "${FILES[@]}" --repo "$REPO" --clobber
  gh release edit "$TAG" --repo "$REPO" --notes-file "$NOTES" --draft=false --latest
else
  echo "Release nueva $TAG en $SHA."
  gh release create "$TAG" "${FILES[@]}" --repo "$REPO" --target "$SHA" \
    --title "POE2 Price Overlay $TAG" --notes-file "$NOTES" --latest
fi
# El último: así la app solo ve la versión nueva cuando sus instaladores ya están subidos.
gh release upload "$TAG" "$DIR/latest.json" --repo "$REPO" --clobber

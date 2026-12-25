#!/usr/bin/env node
'use strict';
// npm la ejecuta sola antes de `npm version patch|minor|major` (script "preversion"): si la versión
// nueva no tiene sus novedades en src/changelog.js, se para sin haber cambiado nada.
const { CHANGES } = require('../src/changelog');

const version = process.argv[2] || process.env.npm_new_version;
if (!CHANGES.some((c) => c.version === version && c.news.length)) {
  console.error(`Falta contar las novedades de la versión ${version}: añádelas en src/changelog.js y repite.\n`
    + 'La app las enseña al reabrirse después de actualizarse.');
  process.exit(1);
}

'use strict';
// npm run preview: sirve la interfaz con datos de ejemplo (scripts/preview/mock.js)
// en http://127.0.0.1:5178/renderer/index.html, sin Tauri ni red.
// Parámetros: ?view=empty|item|similar|compare|stack  &lang=en|es  &settings=1  &phone=1 (como se ve en el móvil)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '..', '..', 'src');
const PORT = Number(process.env.PORT || 5178);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/mock.js') {
    res.setHeader('Content-Type', TYPES['.js']);
    return res.end(fs.readFileSync(path.join(__dirname, 'mock.js')));
  }
  // Marco de móvil para las capturas: /phone.html#/renderer/index.html?view=item&phone=1
  if (url === '/phone.html') {
    res.setHeader('Content-Type', TYPES['.html']);
    return res.end(fs.readFileSync(path.join(__dirname, '..', 'assets', 'phone.html')));
  }
  const file = path.join(SRC, url === '/' ? 'renderer/index.html' : url);
  if (!file.startsWith(SRC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.statusCode = 404;
    return res.end();
  }
  let body = fs.readFileSync(file);
  if (file.endsWith('index.html')) {
    body = body.toString()
      .replace('<script src="backend.js"></script>', '<script src="/mock.js"></script>')
      .replace(/<script src="(errors|phone|smoke)\.js"><\/script>/g, '');
  }
  res.setHeader('Content-Type', TYPES[path.extname(file)] || 'text/plain');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Vista previa: http://127.0.0.1:${PORT}/renderer/index.html?view=item`);
});

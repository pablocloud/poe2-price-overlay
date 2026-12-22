'use strict';
// npm run preview: sirve la interfaz con datos de ejemplo (scripts/preview/mock.js)
// en http://127.0.0.1:5178/renderer/index.html, sin Tauri ni red
// (salvo las imágenes de los objetos, que vienen de web.poecdn.com).
// y la web de mercado en http://127.0.0.1:5178/market/index.html (parámetros en mock-market.js).
// Parámetros de la ventana: ?view=empty|item|similar|compare|stack  &lang=en|es  &settings=1  &phone=1 (como se ve en el móvil)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '..', '..', 'src');
const PORT = Number(process.env.PORT || 5178);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  // Datos de ejemplo: de la ventana, de la web de mercado y los filtros de GGG
  if (['/mock.js', '/mock-market.js', '/filters.json'].includes(url)) {
    res.setHeader('Content-Type', TYPES[path.extname(url)]);
    res.setHeader('Cache-Control', 'no-store');
    return res.end(fs.readFileSync(path.join(__dirname, url)));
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
      .replace('<script src="link.js"></script>', '<script src="/mock-market.js"></script>')
      .replace(/<script src="(errors|phone|smoke)\.js"><\/script>/g, '');
  }
  res.setHeader('Content-Type', TYPES[path.extname(file)] || 'text/plain');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Vista previa: http://127.0.0.1:${PORT}/renderer/index.html?view=item`);
  console.log(`Web de mercado: http://127.0.0.1:${PORT}/market/index.html?view=item`);
});

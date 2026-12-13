// Sirve una carpeta estática (p. ej. la exportación web de la app del prestador) y reenvía /api a la API local.
// Uso: node scripts/servir-estatico.mjs <carpeta> [puerto=5175] [api=http://127.0.0.1:3000]. Solo para revisar en local.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const raiz = process.argv[2];
const puerto = Number(process.argv[3] ?? 5175);
const api = new URL(process.argv[4] ?? 'http://127.0.0.1:3000');
if (!raiz) {
  console.error('Uso: node scripts/servir-estatico.mjs <carpeta> [puerto] [api]');
  process.exit(2);
}
const tipos = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.css': 'text/css',
  '.png': 'image/png',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
};

http
  .createServer(async (req, res) => {
    if (req.url.startsWith('/api')) {
      const reenvio = http.request(
        { host: api.hostname, port: api.port, path: req.url, method: req.method, headers: req.headers },
        (r) => {
          res.writeHead(r.statusCode ?? 502, r.headers);
          r.pipe(res);
        },
      );
      reenvio.on('error', () => res.writeHead(502).end());
      req.pipe(reenvio);
      return;
    }
    const ruta = normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^(\.\.[/\\])+/, '');
    const archivo = ruta === '/' ? 'index.html' : ruta;
    try {
      const datos = await readFile(join(raiz, archivo));
      res.writeHead(200, { 'content-type': tipos[extname(archivo)] ?? 'application/octet-stream' });
      res.end(datos);
    } catch {
      res.writeHead(200, { 'content-type': tipos['.html'] });
      res.end(await readFile(join(raiz, 'index.html')));
    }
  })
  .listen(puerto, '127.0.0.1', () => console.log(`sirviendo ${raiz} en http://127.0.0.1:${puerto}`));

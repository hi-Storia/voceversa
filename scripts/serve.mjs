#!/usr/bin/env node
// Server statico minimale (nessuna dipendenza) per sviluppo e test.
//
//   node scripts/serve.mjs [cartella] [--port 8080] [--base /scrittura/]
//
// --base permette di servire l'applicazione da una sottocartella, come
// avverrebbe su Aruba (es. https://www.example.it/scrittura/). Tutto ciò che
// sta fuori dal prefisso restituisce 404, così i percorsi assoluti sbagliati
// emergono subito nei test.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

export function createServer({ dir, base = '/' }) {
  const rootDir = path.resolve(dir);
  if (!base.startsWith('/')) base = '/' + base;
  if (!base.endsWith('/')) base += '/';

  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let pathname = decodeURIComponent(url.pathname);
    if (base !== '/' && pathname === base.slice(0, -1)) {
      res.writeHead(301, { Location: base });
      return res.end();
    }
    if (!pathname.startsWith(base)) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Fuori dalla sottocartella servita: ' + pathname);
    }
    let rel = pathname.slice(base.length);
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(rootDir, rel);
    if (!file.startsWith(rootDir + path.sep) && file !== rootDir) {
      res.writeHead(403);
      return res.end();
    }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('404');
      }
      const ext = path.extname(file).toLowerCase();
      const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
      // Stesse regole del .htaccess distribuito: HTML/SW/manifest sempre
      // rivalidati, il resto può restare in cache del browser.
      if (/\.(html|js|json|webmanifest|css)$/.test(ext) || path.basename(file) === 'sw.js') {
        headers['Cache-Control'] = 'no-cache';
      }
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    });
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const opt = (name, def) => {
    const i = args.indexOf(name);
    if (i === -1) return def;
    const v = args[i + 1];
    args.splice(i, 2);
    return v;
  };
  const port = Number(opt('--port', process.env.PORT || 8080));
  const base = opt('--base', '/');
  const dir = path.resolve(ROOT_DIR, args[0] || 'dist');
  if (!fs.existsSync(path.join(dir, 'index.html'))) {
    console.error(`Nessun index.html in ${dir}. Esegui prima "npm run build".`);
    process.exit(1);
  }
  createServer({ dir, base }).listen(port, () => {
    console.log(`Hi-Storia Writer servito da ${dir}`);
    console.log(`→ http://localhost:${port}${base.endsWith('/') ? base : base + '/'}`);
  });
}

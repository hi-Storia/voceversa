#!/usr/bin/env node
// Crea release/hi-storia-writer-<versione>.zip con il contenuto di dist/,
// pronto per essere caricato su Aruba (FTP/FTPS o File Manager).
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

const dist = path.resolve('dist');
if (!fs.existsSync(path.join(dist, 'build-info.json'))) { console.error('Esegui prima: npm run build'); process.exit(1); }
const info = JSON.parse(fs.readFileSync(path.join(dist, 'build-info.json'), 'utf8'));
const zip = new JSZip();
(function add(dir, rel = '') {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name), r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) add(p, r); else zip.file(r, fs.readFileSync(p));
  }
})(dist);
fs.mkdirSync('release', { recursive: true });
const out = path.join('release', `hi-storia-writer-${info.editionVersion}-${info.version}.zip`);
fs.writeFileSync(out, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
console.log('✓', out);

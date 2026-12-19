#!/usr/bin/env node
// Rigenera le icone dell'app (manifest, favicon) dal marchio di VoceVersa
// (custom/assets/voceversa-mark.svg; a 32 px solo il pennino, voceversa-glyph.svg)
// e il piccolo marchio Hi-Storia usato nel «powered by» dell'avvio (dal logo
// Hi-Storia). Da eseguire solo quando cambia un logo: i file generati sono
// versionati.   node scripts/make-icons.mjs
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve('custom/assets');
const logo = 'data:image/png;base64,' + fs.readFileSync(path.join(dir, 'hi-storia-logo.png')).toString('base64');
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent('<canvas id=c></canvas>');

async function render(fn, args) {
  const dataUrl = await page.evaluate(async ([fnSrc, logo, args]) => {
    const img = new Image(); img.src = logo; await img.decode();
    const c = document.getElementById('c');
    // eslint-disable-next-line no-new-func
    await new (Object.getPrototypeOf(async function () {}).constructor)('c', 'img', 'args', fnSrc)(c, img, args);
    return c.toDataURL('image/png');
  }, [fn, logo, args]);
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

// Marchio senza scritta (le torri): ritaglio della parte alta del logo.
const mark = `
  const sh = 300; c.width = img.width; c.height = sh;
  const x = c.getContext('2d'); x.drawImage(img, 0, 0, img.width, sh, 0, 0, img.width, sh);`;
fs.writeFileSync(path.join(dir, 'hi-storia-mark.png'), await render(mark));

// Icone quadrate: marchio VoceVersa bianco su petrolio, con margine "maskable".
// A 32 px l'onda intera diventa un graffio: solo il pennino (stesso disegno).
const svgOf = f => fs.readFileSync(path.join(dir, f), 'utf8');
const white = f => 'data:image/svg+xml;base64,' + Buffer.from(svgOf(f).replaceAll('#1E6078', '#FFFFFF')).toString('base64');
const ratio = f => { const v = svgOf(f).match(/viewBox="[^ ]+ [^ ]+ ([^ ]+) ([^"]+)"/); return +v[2] / +v[1]; };
const icon = `
  const s = args.size; c.width = s; c.height = s;
  const x = c.getContext('2d');
  x.fillStyle = '#1E6078'; x.fillRect(0, 0, s, s);
  const g = new Image(); g.src = args.glyph; await g.decode();
  const w = s * (s <= 32 ? 0.8 : 0.7), h = w * args.ratio;
  x.drawImage(g, (s - w) / 2, (s - h) / 2, w, h);`;
for (const size of [512, 192, 32]) {
  const f = size <= 32 ? 'voceversa-glyph.svg' : 'voceversa-mark.svg';
  fs.writeFileSync(path.join(dir, `icon-${size}.png`), await render(icon, { size, glyph: white(f), ratio: ratio(f) }));
}
await browser.close();
console.log('Icone rigenerate in', dir);

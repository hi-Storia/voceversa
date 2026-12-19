#!/usr/bin/env node
// Build di Hi-Storia Writer.
//
// Parte da una copia NON modificata di Typewriter (cartella upstream/, git
// submodule fissato a un commit) e genera in dist/ l'applicazione completa:
//
//   - app.js e style.css upstream copiati byte per byte (core intatto);
//   - index.html trasformato con operazioni esplicite e verificate
//     (lingua, testi italiani, rimozione di risorse esterne, aggancio dei
//     file custom/) — ogni operazione fallisce se il suo bersaglio manca;
//   - manifest.json derivato da quello upstream, service worker nostro;
//   - font self-hosted, .htaccess per Apache/Aruba, licenze, build-info.
//
// Opzioni:
//   --upstream <dir>   sorgente upstream alternativa (simulazione aggiornamenti)
//   --out <dir>        cartella di destinazione (default dist)
//   --allow-dirty      accetta modifiche locali non committate in upstream/
//
// Esce con codice 1 se una personalizzazione non è più compatibile.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import { checkMessages } from './i18n.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = n => args.includes(n);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };

const UPSTREAM = path.resolve(ROOT, opt('--upstream', 'upstream'));
const OUT = path.resolve(ROOT, opt('--out', 'dist'));
const CUSTOM = path.join(ROOT, 'custom');

const errors = [];
const warnings = [];
const notes = [];
const fail = m => errors.push(m);
const warn = m => warnings.push(m);

const read = p => fs.readFileSync(p, 'utf8');
const readJson = p => JSON.parse(read(p));
const sha = (buf, n = 64) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, n);
const norm = s => String(s).replace(/\s+/g, ' ').trim();

function finish() {
  for (const n of notes.splice(0)) console.log("  · " + n);
  for (const w of warnings.splice(0)) console.warn("  ⚠ " + w);
  if (errors.length) {
    console.error('\n✗ Build interrotta: ' + errors.length + ' problemi di compatibilità\n');
    for (const e of errors) console.error('  ✗ ' + e);
    console.error('\nVedi README, sezione "Aggiornare Typewriter".');
    process.exit(1);
  }
}

// ------------------------------------------------------------------ upstream
const config = readJson(path.join(CUSTOM, 'config.json'));
const compat = readJson(path.join(CUSTOM, 'compat.json'));
const i18n = readJson(path.join(CUSTOM, 'i18n', 'it.json'));
const english = readJson(path.join(CUSTOM, 'i18n', 'en.json'));
const blocks = Object.entries(i18n.replaceBlocks).map(([selector, spec]) => ({
  selector, mode: spec.mode,
  html: read(path.join(CUSTOM, 'i18n', spec.file.replace('.it.', '.en.')))
}));

if (!fs.existsSync(path.join(UPSTREAM, 'index.html'))) {
  console.error(`Upstream non trovato in ${UPSTREAM}.\nEsegui: git submodule update --init`);
  process.exit(1);
}

let upstreamCommit = 'sconosciuto';
try {
  // La cartella deve essere essa stessa la radice di un repository (submodule
  // o clone): altrimenti git risalirebbe al repository che la contiene.
  const top = execFileSync('git', ['-C', UPSTREAM, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  if (path.resolve(top).toLowerCase() !== UPSTREAM.toLowerCase()) throw new Error('non è la radice di un repository');
  upstreamCommit = execFileSync('git', ['-C', UPSTREAM, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const dirty = execFileSync('git', ['-C', UPSTREAM, 'status', '--porcelain'], { encoding: 'utf8' }).trim();
  if (dirty) {
    const m = 'La copia upstream contiene modifiche locali: la build deve partire da una copia pulita.\n' + dirty;
    if (flag('--allow-dirty')) warn(m); else fail(m + '\n    (usa --allow-dirty solo per esperimenti)');
  }
} catch {
  warn('Impossibile leggere il commit upstream (non è un repository git?)');
}
console.log(`Hi-Storia Writer — build da Typewriter @ ${upstreamCommit.slice(0, 12)}`);

for (const f of compat.files) {
  if (!fs.existsSync(path.join(UPSTREAM, f))) fail(`File upstream mancante: ${f}`);
}
finish();

const upIndex = read(path.join(UPSTREAM, 'index.html'));
const upApp = read(path.join(UPSTREAM, 'app.js'));

// Punti di aggancio in app.js
for (const s of compat.appJs.required) {
  if (!upApp.includes(s)) fail(`app.js: non trovo "${s}" (usato da custom/hi-storia.js)`);
}
for (const s of compat.appJs.warn) {
  if (!upApp.includes(s)) warn(`app.js: non trovo "${s}" (personalizzazione opzionale non applicata)`);
}
// Nuove API di rete nel core: vanno riviste prima di pubblicare.
for (const api of ['fetch(', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'EventSource', 'import(']) {
  if (upApp.includes(api)) fail(`app.js usa ${api}: verifica che non invii contenuti all'esterno, poi aggiorna il controllo in build.mjs`);
}
// Chiavi runtime della traduzione che non esistono più in app.js
const runtimeKeysNotInApp = Object.keys(i18n.runtime).filter(k => !upApp.includes(k));
const allowedNotInApp = new Set(['✓ Saved', 'Typewriter']); // presenti anche in index.html o con apici diversi
for (const k of runtimeKeysNotInApp) {
  if (!allowedNotInApp.has(k)) warn(`i18n runtime: "${k}" non compare più in app.js (traduzione obsoleta?)`);
}
// Messaggi di notifica upstream senza traduzione
const notifyLiterals = [...upApp.matchAll(/notify\(\s*'(?:success|info|warning|error)'\s*,\s*'([^']+)'\s*\)/g)].map(m => m[1]);
for (const m of new Set(notifyLiterals)) {
  if (!i18n.runtime[m] && !(i18n.patterns || []).some(p => new RegExp(p.match).test(m))) {
    warn(`Notifica upstream non tradotta: "${m}" → aggiungila a custom/i18n/it.json (runtime)`);
  }
}

// ------------------------------------------------------------------ output
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const write = (rel, data) => {
  const p = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
};
const copy = (src, rel) => { write(rel, fs.readFileSync(src)); };

// Core upstream: copiato senza modifiche.
for (const f of ['app.js', 'style.css']) copy(path.join(UPSTREAM, f), f);

// ------------------------------------------------------------------ font
const FONTS = [
  { pkg: '@fontsource-variable/inter', css: ['wght.css', 'wght-italic.css'], rename: ['Inter Variable', 'Inter'] },
  { pkg: '@fontsource-variable/source-serif-4', css: ['wght.css', 'wght-italic.css'], rename: ['Source Serif 4 Variable', 'Source Serif 4'] },
  { pkg: '@fontsource/courier-prime', css: ['400.css', '700.css'] },
  { pkg: '@fontsource/special-elite', css: ['400.css'] },
  { pkg: '@fontsource/ibm-plex-mono', css: ['400.css', '500.css', '700.css'] },
  { pkg: '@fontsource/jetbrains-mono', css: ['400.css', '700.css'] },
  { pkg: '@fontsource/vt323', css: ['400.css'] }
];
let fontsCss = '/* Font locali (OFL-1.1 e Apache-2.0, vedi LICENSE.txt). Generato da scripts/build.mjs */\n';
// Avvisi incorporati nei WOFF2 (campo nameID 0), assenti nei LICENSE dei due pacchetti.
const fontNotices = {
  '@fontsource-variable/source-serif-4': '© 2014 - 2021 Adobe Systems Incorporated (http://www.adobe.com/), with Reserved Font Name ‘Source’.',
  '@fontsource/special-elite': 'Copyright (c) 2010 by Brian J. Bonislawsky DBA Astigmatic (AOETI). All rights reserved. Available under the Apache 2.0 licence.'
};
const fontLicenses = [];
for (const f of FONTS) {
  const dir = path.join(ROOT, 'node_modules', f.pkg);
  if (!fs.existsSync(dir)) { fail(`Pacchetto font mancante: ${f.pkg} (esegui npm ci)`); continue; }
  const pkg = readJson(path.join(dir, 'package.json'));
  fontLicenses.push([`${pkg.name}@${pkg.version} — ${pkg.license}`, fontNotices[f.pkg],
    read(path.join(dir, 'LICENSE'))].filter(Boolean).join('\n'));
  for (const cssFile of f.css) {
    const css = read(path.join(dir, cssFile));
    for (const m of css.matchAll(/\/\*\s*([^*]+?)\s*\*\/\s*@font-face\s*{([^}]+)}/g)) {
      const [, name, body] = m;
      if (!/-latin-(ext-)?/.test(name)) continue; // solo latin e latin-ext
      let b = body.replace(/url\(\.\/files\/([^)]+\.woff2)\)\s*format\('([^']+)'\)(\s*,\s*url\([^)]+\)\s*format\('[^']+'\))?/g, (all, file, fmt) => {
        copy(path.join(dir, 'files', file), path.join('fonts', file));
        return `url(${file}) format('${fmt}')`;
      });
      if (f.rename) b = b.replace(`'${f.rename[0]}'`, `'${f.rename[1]}'`);
      fontsCss += `/* ${name} */\n@font-face {${b}}\n`;
    }
  }
}
write('fonts/fonts.css', fontsCss);

// ------------------------------------------------------------------ custom
const copyDir = (src, rel) => {
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    if (e.isDirectory()) copyDir(s, path.join(rel, e.name));
    else copy(s, path.join(rel, e.name));
  }
};
copyDir(path.join(CUSTOM, 'assets'), 'custom/assets');
copy(path.join(CUSTOM, 'hi-storia.css'), 'custom/hi-storia.css');

// Hi-Storia Studio: moduli ES caricati dopo il Writer, attivabili da config.
function studioSamples() {
  try { return readJson(path.join(CUSTOM, 'studio', 'samples', 'catalog.json')).samples; } catch (e) { return []; }
}
const STUDIO = !!(config.features && config.features.studio);
const thirdParty = [];
if (STUDIO) {
  // Controllo di sintassi dei moduli: un errore qui fermerebbe Studio nel browser.
  for (const f of fs.readdirSync(path.join(CUSTOM, 'studio')).filter(f => f.endsWith('.js'))) {
    try {
      checkMessages(read(path.join(CUSTOM, 'studio', f)), f, english, fail);
      execFileSync(process.execPath, ['--input-type=module', '--check'], { input: read(path.join(CUSTOM, 'studio', f)), stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      fail(`custom/studio/${f}: errore di sintassi\n      ${String(e.stderr || e.message).split('\n').filter(Boolean).slice(0, 4).join('\n      ')}`);
    }
  }
  copyDir(path.join(CUSTOM, 'studio'), 'custom/studio');
  const jszipDir = path.join(ROOT, 'node_modules', 'jszip');
  if (!fs.existsSync(jszipDir)) fail('Pacchetto jszip mancante (npm ci)');
  else {
    copy(path.join(jszipDir, 'dist', 'jszip.min.js'), 'vendor/jszip.min.js');
    const pkg = readJson(path.join(jszipDir, 'package.json'));
    thirdParty.push(`JSZip ${pkg.version} (https://stuk.github.io/jszip/), doppia licenza ${pkg.license}:\n` +
      'utilizzato secondo i termini della licenza MIT.\n\n' + read(path.join(jszipDir, 'LICENSE.markdown')).split('GPL version 3')[0]);
  }
  // Codificatore MP3 (LGPL-3.0): file separato, non modificato, caricato solo
  // all'esportazione e sostituibile dall'utente, come richiesto dalla LGPL.
  const lameDir = path.join(ROOT, 'node_modules', '@breezystack', 'lamejs');
  if (!fs.existsSync(lameDir)) fail('Pacchetto @breezystack/lamejs mancante (npm ci)');
  else {
    copy(path.join(lameDir, 'dist', 'lamejs.js'), 'vendor/lamejs.js');
    // Sorgente corrispondente (LGPL): l'archivio del commit da cui è stato
    // pubblicato il pacchetto, conservato nel repository e verificato.
    const LAME_SRC = { file: 'lamejs-1fb0ef5.tar.gz', sha256: 'af8f08f0ff9a13777f2ffff737b48e40019b53a4b21db270dd62e829574e2b83', commit: '1fb0ef5fa177413107e2e107d054a9b994e3f79c' };
    const srcPath = path.join(ROOT, 'third_party', LAME_SRC.file);
    if (!fs.existsSync(srcPath)) fail(`Sorgente LGPL mancante: third_party/${LAME_SRC.file}`);
    else if (sha(fs.readFileSync(srcPath)) !== LAME_SRC.sha256) fail(`third_party/${LAME_SRC.file}: impronta SHA-256 diversa da quella attesa`);
    else copy(srcPath, 'vendor/sources/' + LAME_SRC.file);
    const gitHead = readJson(path.join(lameDir, 'package.json')).gitHead;
    if (gitHead && gitHead !== LAME_SRC.commit) fail('@breezystack/lamejs è stato aggiornato: aggiorna anche il sorgente corrispondente in third_party/');
    const pkg = readJson(path.join(lameDir, 'package.json'));
    thirdParty.push(`${pkg.name} ${pkg.version} — porting JavaScript del codificatore LAME (https://lame.sourceforge.io),\n` +
      `licenza ${pkg.license} (GNU Lesser General Public License). Distribuito senza modifiche come file\n` +
      `separato (vendor/lamejs.js), sostituibile con un'altra versione compatibile. Sorgenti:\n` +
      'https://github.com/gideonstele/lamejs (già shijinyu/lamejs), commit 1fb0ef5fa177413107e2e107d054a9b994e3f79c.\n' +
      'Il sorgente corrispondente è distribuito con l\'applicazione: vendor/sources/lamejs-1fb0ef5.tar.gz.\n' +
      'Per sostituire il codificatore basta rimpiazzare vendor/lamejs.js con una versione compatibile (stessa interfaccia Mp3Encoder).\n\n' +
      `\n${pkg.author} · LAME project · ${pkg.homepage}\n` +
      read(path.join(lameDir, 'LICENSE')) + '\n\n' +
      read(path.join(ROOT, 'third_party/licenses/LGPL-3.0.txt')) + '\n\n' +
      read(path.join(ROOT, 'third_party/licenses/GPL-3.0.txt')));
  }
}

checkMessages(read(path.join(CUSTOM, 'hi-storia.js')), 'hi-storia.js', english, fail);
const samples = readJson(path.join(CUSTOM, 'i18n', 'samples.en.json'));
for (const sample of studioSamples()) {
  const entry = samples[sample.id];
  if (!entry?.title || !entry.tags?.length || (sample.origin === 'registrazione' && (!entry.context || !entry.modifications))) {
    fail('Scheda inglese incompleta: ' + sample.id);
  }
}
const runtimeI18n = { runtime: i18n.runtime, patterns: i18n.patterns, english, blocks, samples };
const jsBanner = `/* Hi-Storia Writer ${config.editionVersion} — estensione di Typewriter Web.
   Generato da scripts/build.mjs: modificare custom/hi-storia.js e custom/i18n/. */\n`;
write('custom/hi-storia.js',
  jsBanner +
  `const HSW_CONFIG = ${JSON.stringify({ ...config, upstreamCommit }, null, 0)};\n` +
  `const HSW_I18N = ${JSON.stringify(runtimeI18n, null, 0)};\n` +
  read(path.join(CUSTOM, 'hi-storia.js')));

// ------------------------------------------------------------------ index.html
const $ = cheerio.load(upIndex, { decodeEntities: false });

function need(sel, what) {
  const n = $(sel);
  if (n.length !== 1) fail(`index.html: ${what || sel} — attesi 1 elemento, trovati ${n.length}`);
  return n;
}
for (const id of compat.indexHtml.ids) need('#' + id, `#${id}`);
for (const sel of compat.indexHtml.selectors) need(sel);

const isExternal = u => /^([a-z][a-z0-9+.-]*:)?\/\//i.test(u || '') && !/^(mailto|tel|data|blob):/i.test(u);

// 1. Lingua e metadati
$('html').attr('lang', config.lang);
$('title').text(config.appName);
const metas = {
  'meta[name="description"]': config.description,
  'meta[name="theme-color"]': config.themeColor,
  'meta[name="apple-mobile-web-app-title"]': config.appName
};
for (const [sel, v] of Object.entries(metas)) {
  if ($(sel).length) $(sel).attr('content', v); else warn(`index.html: ${sel} assente`);
}
$('body').attr('data-theme', config.defaults.theme);

// 2. Risorse esterne (font remoti, analytics, CDN): rimosse e segnalate.
$('script[src], link[href], img[src], iframe[src]').each((_, el) => {
  const e = $(el);
  const u = e.attr('src') || e.attr('href');
  if (isExternal(u)) {
    notes.push(`rimossa risorsa esterna: <${el.tagName} ${u}>`);
    e.remove();
  }
});
$('script:not([src])').each((_, el) => {
  warn('index.html contiene uno script inline: verificare (bloccato dalla Content-Security-Policy)');
});

// 3. Icone e manifest
$('link[rel="icon"]').attr('href', 'custom/assets/icon-32.png').attr('sizes', '32x32');
$('link[rel="apple-touch-icon"]').attr('href', 'custom/assets/icon-192.png');

// 4. Content Security Policy: nessuna connessione verso l'esterno.
$('meta[charset]').after(`\n  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'self' data: blob:; object-src 'none'; base-uri 'self'; form-action 'none'" />\n  <meta name="referrer" content="no-referrer" />`);

// 5. Marchio statico (visibile anche prima del JavaScript)
// Avvio: marchio e nome di VoceVersa; Hi-Storia compare solo qui, in piccolo,
// sotto la barra di caricamento, come «powered by».
need('.splash-logo').html('<img src="custom/assets/voceversa-mark.svg" alt="" width="164" height="78" />');
need('.splash-loader').after('\n      <div class="hsw-powered">powered by <img src="custom/assets/hi-storia-mark.png" alt="" width="18" height="12" /> <span>Hi-Storia</span></div>');
need('.brand-icon').html('<img src="custom/assets/voceversa-mark.svg" alt="" width="52" height="25" />');

// 6. Blocchi sostituiti integralmente (guida, informazioni): verificati per hash.
for (const [sel, spec] of Object.entries(i18n.replaceBlocks || {})) {
  const n = need(sel);
  if (n.length !== 1) continue;
  const h = sha(norm(n.html()), 16);
  if (spec.upstreamHash !== h) {
    fail(`index.html: il blocco "${sel}" è cambiato upstream (hash ${h}, atteso ${spec.upstreamHash}). ` +
      `Rivedi custom/i18n/${spec.file} rispetto al nuovo testo inglese, poi aggiorna upstreamHash in it.json.`);
  }
  // Segnaposto: il contenuto italiano viene inserito dopo la traduzione.
  const slot = `<hsw-block data-file="${spec.file}"></hsw-block>`;
  if (spec.mode === 'outer') n.replaceWith(slot); else n.html(slot);
}

// 7. Traduzione del modello statico (testi e attributi). I contenuti
//    degli utenti non passano mai di qui: è solo il markup dell'interfaccia.
const keep = new Set(i18n.keep || []);
const untranslated = new Set();
// Il testo inglese originale è associato solo ai nodi del modello statico.
// L'overlay lo ripristina prima che Typewriter popoli il documento.
function markEnglish(el, key, original) {
  const node = $(el);
  const labels = JSON.parse(node.attr('data-vv-en') || '{}');
  labels[key] = original.replace(/Typewriter Web/g, 'VoceVersa')
    .replace(/^Typewriter$/, 'VoceVersa').replace(/\(Alt\+([0-3])\)/, '(Ctrl+Alt+$1)');
  node.attr('data-vv-en', JSON.stringify(labels));
}
const translate = s => {
  const k = norm(s);
  if (!k || !/[A-Za-z]/.test(k) || keep.has(k)) return null;
  if (Object.hasOwn(i18n.html, k)) return i18n.html[k];
  untranslated.add(k);
  return null;
};
$('body').find('*').addBack().contents().each((_, node) => {
  if (node.type !== 'text') return;
  const parent = node.parent && node.parent.name;
  if (parent === 'script' || parent === 'style') return;
  const t = translate(node.data);
  if (t != null) {
    markEnglish(node.parent, node.parent.children.indexOf(node), node.data);
    const lead = node.data.match(/^\s*/)[0], trail = node.data.match(/\s*$/)[0];
    node.data = lead + t + trail;
  }
});
for (const attr of ['title', 'aria-label', 'placeholder', 'alt']) {
  $(`body [${attr}]`).each((_, el) => {
    const t = translate($(el).attr(attr));
    if (t != null) { markEnglish(el, attr, $(el).attr(attr)); $(el).attr(attr, t); }
  });
}
$('hsw-block').each((_, el) => {
  $(el).replaceWith('\n' + read(path.join(CUSTOM, 'i18n', $(el).attr('data-file'))));
});
if (untranslated.size) {
  fail('Testi upstream senza traduzione (aggiungili a custom/i18n/it.json → "html" o "keep"):\n      ' +
    [...untranslated].map(s => JSON.stringify(s)).join('\n      '));
}

// 8. Aggancio dei file custom
need("link[href='style.css']").before('<link rel="stylesheet" href="fonts/fonts.css" />\n  ')
  .after('\n  <link rel="stylesheet" href="custom/hi-storia.css" />');
need("script[src='app.js']").after('\n  <script src="custom/hi-storia.js"></script>' +
  (STUDIO ? '\n  <script type="module" src="custom/studio/studio.js"></script>' : ''));
if (STUDIO) $('link[href="custom/hi-storia.css"]').after('\n  <link rel="stylesheet" href="custom/studio/studio.css" />');
$('body').prepend('\n  <noscript><p class="hsw-noscript">Hi-Storia Studio ha bisogno di JavaScript per funzionare.</p></noscript>');

finish();

// ------------------------------------------------------------------ manifest
const upManifest = readJson(path.join(UPSTREAM, 'manifest.json'));
const manifest = {
  ...upManifest,
  id: './',
  name: config.appName,
  short_name: config.shortName,
  description: config.description,
  lang: config.lang,
  background_color: config.backgroundColor,
  theme_color: config.themeColor,
  categories: ['education', 'productivity'],
  icons: [
    { src: 'custom/assets/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: 'custom/assets/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: 'custom/assets/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
  ],
  shortcuts: (upManifest.shortcuts || []).map(s => ({
    ...s,
    name: s.short_name === 'New' ? 'Nuovo documento' : s.name,
    short_name: s.short_name === 'New' ? 'Nuovo' : s.short_name,
    description: s.short_name === 'New' ? 'Inizia un nuovo documento' : s.description,
    icons: [{ src: 'custom/assets/icon-192.png', sizes: '192x192' }]
  }))
};
write('manifest.json', JSON.stringify(manifest, null, 2) + '\n');

// ------------------------------------------------------------------ licenze
write('LICENSE.txt',
  `VoceVersa — Licenses and credits / Licenze e attribuzioni
==========================================

${read(path.join(ROOT, 'LICENSING.md'))}

${read(path.join(ROOT, 'TRADEMARKS.md'))}

VoceVersa
${read(path.join(ROOT, 'LICENSE'))}

Typewriter Web
(${config.credits.upstreamUrl}, commit ${upstreamCommit}),
di ${config.credits.upstreamAuthor}, distribuito con la seguente licenza:

${read(path.join(UPSTREAM, 'LICENSE'))}

Fonts / Caratteri tipografici (Fontsource)
${fontLicenses.join('\n\n')}
${STUDIO ? `
VoceVersa
----------------
Campioni sonori (custom/studio/samples/, dettagli in catalog.json):
- sintetici originali, generati da scripts/make-samples.mjs, in pubblico
  dominio (CC0 1.0, https://creativecommons.org/publicdomain/zero/1.0/);
- registrazioni reali di terzi, adattate come indicato:
${studioSamples().filter(s => s.origin === 'registrazione').map(s => `  · ${s.file}: «${s.title}» di ${s.author}, licenza ${s.license}
    (${s.licenseUrl}), originale: ${s.source}
    ${s.modifications}`).join('\n')}

${thirdParty.join('\n\n')}
` : ''}`);

write('.htaccess', read(path.join(CUSTOM, 'htaccess.txt')));

// ------------------------------------------------------------------ versione e service worker
// Hash di contenuto di tutti i file (esclusi index/sw/build-info): cambia a
// ogni modifica reale e forza l'aggiornamento della cache dei client.
function listFiles(dir, base = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? listFiles(path.join(dir, e.name), path.posix.join(base, e.name)) : [path.posix.join(base, e.name)]);
}
const assetFiles = listFiles(OUT).filter(f => !['index.html', 'sw.js', 'build-info.json', '.htaccess'].includes(f)).sort();
const h = crypto.createHash('sha256');
for (const f of assetFiles) { h.update(f); h.update(fs.readFileSync(path.join(OUT, f))); }
const versioned = ['style.css', 'app.js', 'fonts/fonts.css', 'custom/hi-storia.css', 'custom/hi-storia.js',
  ...(STUDIO ? ['custom/studio/studio.css', 'custom/studio/studio.js'] : [])];
const preVersion = h.digest('hex');
let indexHtml = $.html();
const version = sha(preVersion + indexHtml, 12);
for (const f of versioned) {
  const re = new RegExp(`(src|href)="${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`, 'g');
  if (!re.test(indexHtml)) fail(`index.html: riferimento a ${f} non trovato per il versionamento`);
  indexHtml = indexHtml.replace(re, `$1="${f}?v=${version}"`);
}
write('index.html', indexHtml);

const precache = ['./', ...versioned.map(f => `${f}?v=${version}`), 'manifest.json',
  // I campioni audio non si scaricano all'installazione: entrano in cache al primo ascolto.
  ...assetFiles.filter(f => !versioned.includes(f) && f !== 'manifest.json' && !f.startsWith('LICENSE') && !/\.(wav|tar\.gz)$/.test(f))];
write('sw.js', read(path.join(CUSTOM, 'sw.template.js'))
  .replace('__VERSION__', version)
  .replace('__CACHE_PREFIX__', config.cachePrefix)
  .replace('__PRECACHE__', JSON.stringify(precache, null, 2)));

const buildInfo = {
  app: config.appName,
  editionVersion: config.editionVersion,
  version,
  upstream: { repository: config.credits.upstreamUrl, commit: upstreamCommit },
  builtAt: new Date().toISOString()
};
write('build-info.json', JSON.stringify(buildInfo, null, 2) + '\n');

// ------------------------------------------------------------------ controlli finali
// app.js e style.css devono essere identici all'upstream.
for (const f of ['app.js', 'style.css']) {
  if (sha(fs.readFileSync(path.join(OUT, f))) !== sha(fs.readFileSync(path.join(UPSTREAM, f)))) fail(`${f} differisce dall'upstream`);
}
// Nessun riferimento a risorse esterne caricate automaticamente.
const $$ = cheerio.load(indexHtml);
$$('script[src], link[href], img[src], iframe[src], source[src], video[src], audio[src]').each((_, el) => {
  const u = $$(el).attr('src') || $$(el).attr('href');
  if (isExternal(u)) fail(`dist/index.html carica una risorsa esterna: ${u}`);
});
for (const f of listFiles(OUT).filter(f => f.endsWith('.css'))) {
  for (const m of read(path.join(OUT, f)).matchAll(/url\(\s*['"]?([^'")]+)/g)) {
    if (isExternal(m[1])) fail(`${f} carica una risorsa esterna: ${m[1]}`);
  }
}
for (const f of precache) {
  const p = path.join(OUT, f === './' ? 'index.html' : f.split('?')[0]);
  if (!fs.existsSync(p)) fail(`service worker: ${f} non esiste in dist`);
}

finish();
const size = listFiles(OUT).reduce((s, f) => s + fs.statSync(path.join(OUT, f)).size, 0);
console.log(`✓ dist/ pronto: ${listFiles(OUT).length} file, ${(size / 1024).toFixed(0)} KB, versione ${version}`);


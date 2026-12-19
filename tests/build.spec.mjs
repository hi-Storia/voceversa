// Test dello script di build (senza browser): copia pulita dell'upstream,
// core non modificato, ripetibilità, segnalazione delle incompatibilità,
// simulazione di aggiornamenti fra commit upstream reali.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { checkMessages } from '../scripts/i18n.mjs';

test('il controllo bilingue segnala traduzioni, segnaposto o markup mancanti', () => {
  const errors = [];
  const source = "uiText('Apri'); uiText`Brano ${letter}`; uiText('<span>Salva</span>');";
  checkMessages(source, 'test.js', { 'Brano {0}': 'Passage', '<span>Salva</span>': 'Save' }, e => errors.push(e));
  expect(errors).toHaveLength(3);
  expect(errors[0]).toContain('Traduzione inglese mancante');
  expect(errors[1]).toContain('Segnaposto o markup diversi');
  expect(errors[2]).toContain('Segnaposto o markup diversi');
});

const ROOT = path.resolve('.');
const TMP = path.join(ROOT, '.tmp', 'build-tests');
fs.mkdirSync(TMP, { recursive: true });

function build(args) {
  const r = spawnSync(process.execPath, ['scripts/build.mjs', ...args], { cwd: ROOT, encoding: 'utf8' });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}
function files(dir, base = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? files(path.join(dir, e.name), path.posix.join(base, e.name)) : [path.posix.join(base, e.name)]).sort();
}
const hash = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

/** Copia dell'upstream senza .git, da modificare nei test. */
function upstreamCopy(name, mutate) {
  const dir = path.join(TMP, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ['index.html', 'app.js', 'style.css', 'LICENSE', 'manifest.json', 'sw.js']) {
    fs.copyFileSync(path.join(ROOT, 'upstream', f), path.join(dir, f));
  }
  if (mutate) mutate(dir);
  return dir;
}
const edit = (dir, f, fn) => fs.writeFileSync(path.join(dir, f), fn(fs.readFileSync(path.join(dir, f), 'utf8')));

test.describe.configure({ mode: 'serial' });

test('la build parte dall\'upstream pulito e non modifica il core', async () => {
  expect(execFileSync('git', ['-C', 'upstream', 'status', '--porcelain'], { encoding: 'utf8' }).trim()).toBe('');
  const out = path.join(TMP, 'dist-a');
  const r = build(['--out', out]);
  expect(r.code, r.out).toBe(0);
  for (const f of ['app.js', 'style.css']) expect(hash(path.join(out, f))).toBe(hash(path.join(ROOT, 'upstream', f)));
  const info = JSON.parse(fs.readFileSync(path.join(out, 'build-info.json'), 'utf8'));
  const notices = fs.readFileSync(path.join(out, 'LICENSE.txt'), 'utf8');
  for (const file of ['LICENSE', 'upstream/LICENSE', 'TRADEMARKS.md', 'LICENSING.md',
    'third_party/licenses/LGPL-3.0.txt', 'third_party/licenses/GPL-3.0.txt']) {
    expect(notices).toContain(fs.readFileSync(file, 'utf8').trim());
  }
  for (const name of ['Adobe Systems Incorporated', 'Brian J. Bonislawsky', 'Apache License',
    'SIL OPEN FONT LICENSE', 'Gravity Sound', 'Adrian Tync', 'ezwa', 'Alex Zhukov']) expect(notices).toContain(name);
  expect(info.upstream.commit).toBe(execFileSync('git', ['-C', 'upstream', 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim());
  // La sorgente upstream resta intatta anche dopo la build.
  expect(execFileSync('git', ['-C', 'upstream', 'status', '--porcelain'], { encoding: 'utf8' }).trim()).toBe('');
  // Nessun percorso assoluto: funziona in sottocartella.
  const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  // (i collegamenti <a> verso siti esterni sono ammessi: si aprono solo con un clic)
  expect(html).not.toMatch(/<(script|link|img)[^>]+(src|href)="\//);
  expect(html).not.toMatch(/<(script|link|img|iframe)[^>]+(src|href)="(https?:)?\/\//);
});

test('la build è ripetibile (stesso input → stessi file)', async () => {
  const a = path.join(TMP, 'dist-a'), b = path.join(TMP, 'dist-b');
  const r = build(['--out', b]);
  expect(r.code, r.out).toBe(0);
  expect(files(b)).toEqual(files(a));
  for (const f of files(a).filter(f => f !== 'build-info.json')) {
    expect(hash(path.join(b, f)), f).toBe(hash(path.join(a, f)));
  }
});

test('rifiuta una copia upstream con modifiche locali', async () => {
  const up = fs.mkdtempSync(path.join(TMP, 'up-dirty-'));
  try {
    execFileSync('git', ['clone', '-q', 'upstream', up]);
    fs.appendFileSync(path.join(up, 'style.css'), '\n/* modifica locale */\n');
    const r = build(['--upstream', up, '--out', path.join(TMP, 'dist-dirty')]);
    expect(r.code).toBe(1);
    expect(r.out).toContain('modifiche locali');
  } finally {
    fs.rmSync(up, { recursive: true, force: true });
  }
});

const INCOMPATIBLE = [
  ['pulsante rimosso dal markup', d => edit(d, 'index.html', s => s.replace('id="exportBtn"', 'id="saveAsBtn"')), '#exportBtn'],
  ['metodo del core rinominato', d => edit(d, 'app.js', s => s.split('populateThemes()').join('renderThemes()')), 'populateThemes()'],
  ['nuovo testo dell\'interfaccia', d => edit(d, 'index.html', s => s.replace('<h4>💾 Data</h4>', '<h4>💾 Data</h4><p>Cloud sync</p>')), '"Cloud sync"'],
  ['testo della guida cambiato', d => edit(d, 'index.html', s => s.replace('Getting Started', 'Quick start')), '#helpModal .help-body'],
  ['nuova API di rete nel core', d => edit(d, 'app.js', s => s + '\nfetch("https://example.com/track");\n'), 'fetch('],
  ['nuovo script esterno', d => edit(d, 'index.html', s => s.replace('</body>', '<script src="https://cdn.example.com/x.js"></script></body>')), null]
];
for (const [name, mutate, message] of INCOMPATIBLE) {
  test(`segnala le incompatibilità: ${name}`, async () => {
    const up = upstreamCopy('up-' + name.replace(/\W+/g, '-'), mutate);
    const r = build(['--upstream', up, '--out', path.join(TMP, 'dist-x')]);
    if (message) {
      expect(r.code, r.out).toBe(1);
      expect(r.out).toContain(message);
    } else {
      // Le risorse esterne non bloccano: vengono rimosse e segnalate.
      expect(r.code, r.out).toBe(0);
      expect(r.out).toContain('rimossa risorsa esterna: <script https://cdn.example.com/x.js>');
      expect(fs.readFileSync(path.join(TMP, 'dist-x', 'index.html'), 'utf8')).not.toContain('cdn.example.com');
    }
  });
}

test('simulazione di aggiornamento upstream: 3ca5c07 (v1.4.0) → 0701e65', async () => {
  const from = path.join(TMP, 'up-3ca5c07');
  fs.rmSync(from, { recursive: true, force: true });
  execFileSync('git', ['clone', '-q', 'upstream', from]);
  execFileSync('git', ['-C', from, 'checkout', '-q', '3ca5c07']);
  const r1 = build(['--upstream', from, '--out', path.join(TMP, 'dist-3ca5c07')]);
  expect(r1.code, r1.out).toBe(0);
  const r2 = build(['--out', path.join(TMP, 'dist-0701e65')]);
  expect(r2.code, r2.out).toBe(0);
  // L'unica novità upstream (script di statistiche GoatCounter) viene rimossa.
  expect(r2.out).toContain('rimossa risorsa esterna: <script //gc.zgo.at/count.js>');
  expect(r1.out).not.toContain('gc.zgo.at');
  const norm = p => fs.readFileSync(p, 'utf8').replace(/\?v=[0-9a-f]+/g, '').replace(/\s+/g, ' ');
  expect(norm(path.join(TMP, 'dist-0701e65', 'index.html'))).toBe(norm(path.join(TMP, 'dist-3ca5c07', 'index.html')));
});

test('simulazione di aggiornamento incompatibile: b492c6d → personalizzazioni attuali', async () => {
  const old = path.join(TMP, 'up-b492c6d');
  fs.rmSync(old, { recursive: true, force: true });
  execFileSync('git', ['clone', '-q', 'upstream', old]);
  execFileSync('git', ['-C', old, 'checkout', '-q', 'b492c6d']);
  const r = build(['--upstream', old, '--out', path.join(TMP, 'dist-b492c6d')]);
  expect(r.code).toBe(1);
  expect(r.out).toContain('#helpModal');
  expect(r.out).toContain('"Show Margin Guide"');
});

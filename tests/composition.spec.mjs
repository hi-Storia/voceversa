// Regole della composizione con modifiche manuali (senza browser).
// Ogni test è uno dei casi richiesti dall'iterazione 2.
import { test, expect } from '@playwright/test';
import { composeTimeline, emptyProject, upgradeProject, FORMAT_VERSION, isLegacyProject, compositionKey, DEFAULT_MIX } from '../custom/studio/model.js';
import * as V3 from './fixtures/model-formato3.mjs';

const B = (id, letter, words = 10) => ({ id, letter, hash: 'h' + id, words, text: '' });
function demo() {
  const p = emptyProject('doc');
  p.mix.gap = 0.6; // i casi di questo file sono stati scritti con l'intervallo di allora
  p.takes = [
    { id: 'tA', brano: 'a', audio: 'xa', duration: 2.0, textHash: 'ha', created: 1 },
    { id: 'tB', brano: 'b', audio: 'xb', duration: 1.5, textHash: 'hb', created: 2 },
    { id: 'tB2', brano: 'b', audio: 'xb2', duration: 3.0, textHash: 'hb', created: 3 },
    { id: 'tC', brano: 'c', audio: 'xc', duration: 1.0, textHash: 'hc', created: 4 }
  ];
  p.selectedTakes = { a: 'tA', b: 'tB', c: 'tC' };
  p.cues = [
    { id: 'amb', brano: 'a', type: 'ambiente', sample: 'piazza', span: 2, loop: true },
    { id: 'passi', brano: 'b', type: 'effetto', sample: 'passi', position: 'inizio', offset: 0 },
    { id: 'pausa', brano: 'c', type: 'pausa', position: 'prima', duration: 2 },
    { id: 'campana', brano: 'c', type: 'effetto', sample: 'campana', position: 'fine', offset: 0.3 }
  ];
  return p;
}
const D = { 'sample:piazza': 12, 'sample:passi': 3, 'sample:campana': 7, 'sample:porta': 2.6, 'audio:xa': 2, 'audio:xb': 1.5, 'audio:xb2': 3, 'audio:xc': 1 };
const brani = [B('a', 'A'), B('b', 'B'), B('c', 'C')];
const get = (tl, id) => tl.clips.find(c => c.id === id);
const close = (a, b) => expect(a).toBeCloseTo(b, 6);

test('senza modifiche: composizione generata e ripetibile', () => {
  const p = demo();
  const t1 = composeTimeline(p, brani, D), t2 = composeTimeline(p, brani, D);
  expect(t1).toEqual(t2);
  close(get(t1, 'v-a').start, 0.5); close(get(t1, 'v-b').start, 3.1); close(get(t1, 'c-passi').start, 3.1);
  close(get(t1, 'v-c').start, 6.6); close(get(t1, 'c-campana').start, 7.9);
  expect(t1.clips.every(c => !c.edited)).toBe(true);
});

test('effetto spostato (relativo): segue il brano quando cambia la take', () => {
  const p = demo();
  p.edits['c-campana'] = { dStart: 0.5 };
  let tl = composeTimeline(p, brani, D);
  close(get(tl, 'c-campana').start, 8.4);
  expect(get(tl, 'c-campana').edited).toBe(true);
  close(get(tl, 'c-campana').gen.start, 7.9);
  p.selectedTakes.b = 'tB2'; // take di B più lunga di 1,5 s
  tl = composeTimeline(p, brani, D);
  close(get(tl, 'v-c').start, 8.1);
  close(get(tl, 'c-campana').start, 9.9); // fine di C (9,1) + 0,3 + 0,5
});

test('clip scollegata (posizione autonoma): non segue più il testo', () => {
  const p = demo();
  p.edits['c-campana'] = { absStart: 5 };
  p.selectedTakes.b = 'tB2';
  const tl = composeTimeline(p, brani, D);
  close(get(tl, 'c-campana').start, 5);
  expect(get(tl, 'c-campana').detached).toBe(true);
});

test('take diversa: i tagli della voce restano legati alla take su cui sono stati fatti', () => {
  const p = demo();
  p.edits['v-b'] = { take: 'tB', trimIn: 0.2, trimOut: 0.3, gain: 0.8 };
  let tl = composeTimeline(p, brani, D);
  close(get(tl, 'v-b').duration, 1.0);
  close(get(tl, 'v-b').offset, 0.2);
  close(get(tl, 'v-b').start, 3.1);          // la lettura parte all'inizio del brano
  close(get(tl, 'v-c').start, 6.1);          // C anticipa di 0,5 s (i tagli accorciano B)
  p.selectedTakes.b = 'tB2';
  tl = composeTimeline(p, brani, D);
  close(get(tl, 'v-b').duration, 3.0);       // tagli non applicati alla nuova take
  close(get(tl, 'v-b').gain, 0.8);           // il volume sì
  expect(tl.warnings.map(w => w.type)).toContain('tagli-altra-take');
  p.selectedTakes.b = 'tB';                  // tornando alla take originale i tagli ricompaiono
  close(get(composeTimeline(p, brani, D), 'v-b').duration, 1.0);
});

test('ordine dei brani cambiato: le posizioni relative seguono, quelle autonome no', () => {
  const p = demo();
  p.edits['c-passi'] = { dStart: -0.5 };
  p.edits['c-campana'] = { absStart: 4 };
  const reordered = [B('a', 'A'), B('c', 'B'), B('b', 'C')];
  const tl = composeTimeline(p, reordered, D);
  const bStart = tl.spans.find(s => s.brano === 'b').start;
  close(get(tl, 'c-passi').start, bStart - 0.5);
  close(get(tl, 'c-campana').start, 4);
});

test('indicazione eliminata: la clip sparisce, l\'override resta segnalato', () => {
  const p = demo();
  p.edits['c-passi'] = { dStart: 1 };
  p.cues = p.cues.filter(c => c.id !== 'passi');
  const tl = composeTimeline(p, brani, D);
  expect(get(tl, 'c-passi')).toBeUndefined();
  expect(tl.unusedEdits).toEqual(['c-passi']);
});

test('indicazione aggiunta dopo le modifiche manuali: le modifiche restano', () => {
  const p = demo();
  p.edits['c-campana'] = { dStart: 0.5, gain: 0.6, fadeOut: 1.2 };
  const before = get(composeTimeline(p, brani, D), 'c-campana');
  p.cues.push({ id: 'porta', brano: 'b', type: 'effetto', sample: 'porta', position: 'fine', offset: 0 });
  const tl = composeTimeline(p, brani, D);
  expect(get(tl, 'c-campana')).toEqual(before);
  expect(get(tl, 'c-porta').edited).toBe(false);
});

test('ripristino: togliere l\'override riporta la posizione generata', () => {
  const p = demo();
  p.edits['c-passi'] = { dStart: 2, trimIn: 0.5, fadeIn: 0.4 };
  delete p.edits['c-passi'];
  const tl = composeTimeline(p, brani, D);
  close(get(tl, 'c-passi').start, 3.1);
  close(get(tl, 'c-passi').duration, 3);
});

test('taglio non distruttivo di un effetto: l\'audio resta al suo posto', () => {
  const p = demo();
  p.edits['c-campana'] = { trimIn: 1, trimOut: 2 };
  const c = get(composeTimeline(p, brani, D), 'c-campana');
  close(c.start, 8.9); close(c.offset, 1); close(c.duration, 4);
});

test('ambiente ripetuto allungato oltre la scena, effetto non oltre la sorgente', () => {
  const p = demo();
  p.edits['c-amb'] = { trimOut: -5 };
  p.edits['c-passi'] = { trimOut: -5 };
  const tl = composeTimeline(p, brani, D);
  close(get(tl, 'c-amb').duration, get(composeTimeline(demo(), brani, D), 'c-amb').duration + 5);
  close(get(tl, 'c-passi').duration, 3);
});

test('spostare la voce sposta i brani successivi, se scollegata no', () => {
  const p = demo();
  p.edits['v-a'] = { dStart: 1 };
  close(get(composeTimeline(p, brani, D), 'v-b').start, 4.1);
  p.edits['v-a'] = { absStart: 10 };
  close(get(composeTimeline(p, brani, D), 'v-b').start, 3.1);
});

test('clip libere e mute/solo', () => {
  const p = demo();
  p.freeClips.push({ id: 'u1', track: 'effetti', source: 'sample:porta', start: 1.2, label: 'Porta' });
  p.edits.u1 = { dStart: 0.3, gain: 0.5 };
  const tl = composeTimeline(p, brani, D);
  close(get(tl, 'u1').start, 1.5); expect(get(tl, 'u1').detached).toBe(true);
});

test('progetti della prima iterazione (formato 1): campi completati, formato originale conservato fino alla conversione', () => {
  const v1 = { format: 1, docId: 'd', brani: {}, cues: [], takes: [], selectedTakes: {}, mix: { voce: 1, effetti: 0.8, ambienti: 0.35, gap: 0.6, leadIn: 0.5, tail: 1.5 } };
  const p = upgradeProject(v1);
  expect(p.format).toBe(1); // i brani si convertono in intervalli all'apertura (serve il documento)
  expect(isLegacyProject(p)).toBe(true);
  expect(p.anchors).toEqual({});
  expect(upgradeProject({ ...v1, format: FORMAT_VERSION }).format).toBe(FORMAT_VERSION);
  expect(isLegacyProject(upgradeProject({ ...v1, format: FORMAT_VERSION }))).toBe(false);
  expect(p.edits).toEqual({}); expect(p.freeClips).toEqual([]);
  expect(p.mix.master).toBe(0.9); expect(p.mix.mute).toEqual({});
  expect(() => upgradeProject({ ...v1, format: 99 })).toThrow(/più recente/);
});

test('voci sovrapposte: consentite ma segnalate', () => {
  const p = demo();
  p.edits['v-b'] = { absStart: 2.2 }; // B parte prima della fine di A (2,5 s)
  const tl = composeTimeline(p, brani, D);
  expect(get(tl, 'v-b').overlap).toBeCloseTo(0.3, 6);
  expect(get(tl, 'v-a').overlapNext).toBe(true);
  expect(tl.warnings.find(w => w.type === 'voci-sovrapposte').text).toMatch(/Brano B si sovrappone a Brano A per 0.30 s/);
  delete p.edits['v-b'];
  expect(composeTimeline(p, brani, D).warnings.some(w => w.type === 'voci-sovrapposte')).toBe(false);
});

// ------------------------------------------------------------------ formato 4
/** Progetto del formato 3 con tutte le relazioni temporali di allora. */
function progettoFormato3({ gap = 0.8 } = {}) {
  const p = {
    format: 3, docId: 'doc', brani: {}, anchors: {}, anchorText: null,
    takes: [
      { id: 'tA', brano: 'a', audio: 'xa', duration: 2.0, textHash: 'ha', created: 1 },
      { id: 'tB', brano: 'b', audio: 'xb', duration: 1.5, textHash: 'hb', created: 2 },
      { id: 'tC', brano: 'c', audio: 'xc', duration: 1.0, textHash: 'hc', created: 4 }
    ],
    selectedTakes: { a: 'tA', b: 'tB', c: 'tC' },
    cues: [
      { id: 'amb', brano: 'a', type: 'ambiente', sample: 'piazza', span: 2, loop: true, gain: 0.7 },
      { id: 'porta', brano: 'a', type: 'effetto', sample: 'porta', position: 'inizio', offset: 0.4, wait: true, gain: 1.2 },
      { id: 'passi', brano: 'b', type: 'effetto', sample: 'passi', position: 'fine', offset: -0.5, wait: true, gain: 0.5 },
      { id: 'pausa', brano: 'c', type: 'pausa', position: 'prima', duration: 2 },
      { id: 'pausa2', brano: 'a', type: 'pausa', position: 'dopo', duration: 0.7 },
      { id: 'campana', brano: 'c', type: 'effetto', sample: 'campana', position: 'fine', offset: 0.3 },
      { id: 'tono', brano: 'b', type: 'interpretazione', note: 'calmo' }
    ],
    edits: { 'c-campana': { dStart: 0.5, gain: 0.6 }, 'v-b': { trimIn: 0.2, take: 'tB' }, 'c-amb': { fadeOut: 2 } },
    freeClips: [{ id: 'u1', track: 'effetti', source: 'sample:campana', start: 9, label: 'Campana libera' }],
    mix: { voce: 1, effetti: 0.8, ambienti: 0.35, master: 0.9, leadIn: 0.5, tail: 1.5, mute: {}, solo: {} }
  };
  if (gap != null) p.mix.gap = gap;
  return p;
}
const shape = tl => tl.clips.map(c => [c.id, +c.start.toFixed(4), +c.duration.toFixed(4), +(c.gain || 0).toFixed(4), +(c.offset || 0).toFixed(4), !!c.loop]);

for (const gap of [0.8, null]) {
  test(`progetto del formato 3 (intervallo ${gap == null ? 'non salvato' : gap + ' s'}): stessa composizione dopo l'aggiornamento al formato 4`, () => {
    const before = V3.composeTimeline(V3.upgradeProject(progettoFormato3({ gap })), brani, D);
    const p4 = upgradeProject(progettoFormato3({ gap }));
    const after = composeTimeline(p4, brani, D);
    expect(shape(after)).toEqual(shape(before));
    expect(compositionKey(after)).toBe(V3.compositionKey(before));
    expect(after.sections.map(x => [x.kind, +x.start.toFixed(4), +x.end.toFixed(4)])).toEqual(before.sections.map(x => [x.kind, +x.start.toFixed(4), +x.end.toFixed(4)]));
    expect(p4.mix.gap).toBe(gap ?? 0.6);
  });
}

test('progetti nuovi: intervallo fra le registrazioni di 1 s, modificabile fino a zero', () => {
  expect(emptyProject('d').mix.gap).toBe(1);
  expect(DEFAULT_MIX.gap).toBe(1);
  const p = emptyProject('d');
  p.takes = [{ id: 'tA', brano: 'a', audio: 'xa', duration: 2, textHash: 'ha' }, { id: 'tB', brano: 'b', audio: 'xb', duration: 1.5, textHash: 'hb' }];
  p.selectedTakes = { a: 'tA', b: 'tB' };
  close(get(composeTimeline(p, brani.slice(0, 2), D), 'v-b').start, 0.5 + 2 + 1);
  p.mix.gap = 0;
  close(get(composeTimeline(p, brani.slice(0, 2), D), 'v-b').start, 0.5 + 2);
});

test('pausa e respiro: eseguiti da chi legge, nessun silenzio aggiunto', () => {
  const p = emptyProject('d');
  p.takes = [{ id: 'tA', brano: 'a', audio: 'xa', duration: 2, textHash: 'ha' }, { id: 'tB', brano: 'b', audio: 'xb', duration: 1.5, textHash: 'hb' }];
  p.selectedTakes = { a: 'tA', b: 'tB' };
  const base = composeTimeline(p, brani.slice(0, 2), D);
  p.cues.push({ id: 'r1', brano: 'a', type: 'respiro', level: 'espressiva' }, { id: 'r2', brano: 'b', type: 'respiro', level: 'breve' }, { id: 'en', brano: 'a', type: 'interpretazione', scope: 'enfasi', note: '' });
  p.anchors = { r1: { s: 5, e: 5, kind: 'point' }, r2: { s: 30, e: 30, kind: 'point' }, en: { s: 2, e: 6, kind: 'span' } };
  const tl = composeTimeline(p, brani.slice(0, 2), D);
  expect(shape(tl)).toEqual(shape(base));
  expect(tl.duration).toBeCloseTo(base.duration, 6);
});

test('effetto in un punto del testo: stimato e segnalato finché non è sincronizzato; una nuova take chiede una nuova sincronizzazione', () => {
  const p = emptyProject('d');
  const A = { id: 'a', letter: 'A', hash: 'ha', words: 10, text: '', s: 0, e: 100 };
  p.takes = [{ id: 'tA', brano: 'a', audio: 'xa', duration: 4, textHash: 'ha', created: 1 }, { id: 'tA2', brano: 'a', audio: 'xa2', duration: 5, textHash: 'ha', created: 2 }];
  p.selectedTakes = { a: 'tA' };
  p.cues = [{ id: 'mare', brano: 'a', type: 'effetto', position: 'punto', sample: 'passi', note: 'onde e gabbiani' }];
  p.anchors = { a: { s: 0, e: 100 }, mare: { s: 25, e: 25, kind: 'point' } };
  const D2 = { ...D, 'audio:xa': 4, 'audio:xa2': 5 };
  let tl = composeTimeline(p, [A], D2);
  let c = get(tl, 'c-mare');
  close(c.start, 0.5 + 0.25 * 4); // stima: un quarto del testo, un quarto della voce
  expect(c.sync).toBe('stimato');
  expect(tl.warnings.some(w => w.type === 'da-sincronizzare' && w.cue === 'mare')).toBe(true);
  // Sincronizzato a 1,7 s della take (anche con un taglio iniziale della voce).
  p.edits['c-mare'] = { sync: { take: 'tA', t: 1.7 } };
  p.edits['v-a'] = { trimIn: 0.3, take: 'tA' };
  tl = composeTimeline(p, [A], D2);
  c = get(tl, 'c-mare');
  close(c.start, 0.5 - 0.3 + 1.7);
  expect(c.sync).toBe('sincronizzato');
  expect(tl.warnings.some(w => w.type === 'da-sincronizzare')).toBe(false);
  // Nuova take scelta: torna stimato, con il motivo.
  p.selectedTakes.a = 'tA2';
  tl = composeTimeline(p, [A], D2);
  c = get(tl, 'c-mare');
  expect(c.sync).toBe('nuova-take');
  expect(tl.warnings.find(w => w.cue === 'mare').text).toContain('la take è cambiata');
});

test('«Lascia spazio al suono»: all\'inizio la voce attende, alla fine il brano successivo attende; «Accompagna» non sposta nulla', () => {
  const p = emptyProject('d');
  p.takes = [{ id: 'tA', brano: 'a', audio: 'xa', duration: 2, textHash: 'ha' }, { id: 'tB', brano: 'b', audio: 'xb', duration: 1.5, textHash: 'hb' }];
  p.selectedTakes = { a: 'tA', b: 'tB' };
  p.cues = [{ id: 'f', brano: 'a', type: 'effetto', position: 'fine', sample: 'campana', relation: 'accompagna' }];
  close(get(composeTimeline(p, brani.slice(0, 2), D), 'v-b').start, 0.5 + 2 + 1);
  p.cues[0].relation = 'spazio';
  close(get(composeTimeline(p, brani.slice(0, 2), D), 'v-b').start, 0.5 + 2 + 7 + 1); // la campana dura 7 s
  p.cues = [{ id: 'i', brano: 'a', type: 'effetto', position: 'inizio', sample: 'porta', relation: 'spazio' }];
  close(get(composeTimeline(p, brani.slice(0, 2), D), 'v-a').start, 0.5 + 2.6);
});


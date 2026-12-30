// Le frasi di una take (30/12/2026): come si divide il testo, dove cade ogni frase nella registrazione, come si mette una voce nuova al
// posto di una frase, e che cosa succede alle modifiche di montaggio. Moduli puri, senza browser. Le letture sono finte: una nota per
// ogni frase, o voci sintetiche del corpus di prova con le pause note. Con la voce di una persona serve una persona (SVILUPPO).
import { test, expect } from '@playwright/test';
import { sentences, voiceMap, sentencePauses, partsOf, partAt, spanOf, reread, splice, leadIn, leadOut } from '../custom/studio/sentences.js';
import { followTake } from '../custom/studio/model.js';
import { reading, toneLevel, rms } from './audio-fixtures.mjs';
import { speech } from './voice-fixtures.mjs';

const split = text => sentences(text).map(({ s, e }) => text.slice(s, e));
const TEXT = 'Era una mattina come tante altre. Le botteghe stavano aprendo e la piazza cominciava ad animarsi: il fornaio sistemava le ceste sul banco, due ragazzi trascinavano un carretto di cassette vuote, e dalla fontana arrivava il rumore dell\'acqua. Mia nonna diceva che a quell\'ora la città sembrava svegliarsi piano, senza fretta. Anche lei, quella mattina, era lì: aveva dodici anni e un cesto da riempire.';
const READ = [0.3, [300, 0.6], 0.5, [400, 3], 0.5, [500, 1.2], 0.5, [600, 1.1], 0.4];
const heard = (parts, how) => { const r = reading(parts, how); return { ...r, map: voiceMap(r.channels, r.rate) }; };
const where = ({ map }, parts) => parts.map(p => { const { a, b } = spanOf(map, p); return [...p.now, +a.toFixed(1), +b.toFixed(1)]; });

test('le frasi: un punto le chiude, un’abbreviazione, un’iniziale o un numero no; un a capo sì', () => {
  expect(split(TEXT)).toHaveLength(4);
  expect(split('Il sig. Rossi vide G. Verdi a pag. 12. Poi uscì.')).toEqual(['Il sig. Rossi vide G. Verdi a pag. 12.', 'Poi uscì.']);
  expect(split('«Vieni?» chiese piano. «Vengo!» Uscirono… e basta. Fine')).toEqual(['«Vieni?» chiese piano.', '«Vengo!»', 'Uscirono… e basta.', 'Fine']);
  expect(split('1. Il mare.\n2. Il porto.')).toEqual(['1. Il mare.', '2. Il porto.']);
  expect(split('Titolo\n\nPrima riga,\nseconda riga.')).toEqual(['Titolo', 'Prima riga,', 'seconda riga.']);
  expect(split('Costa 3.50 euro, ecc. e poi? No!')).toEqual(['Costa 3.50 euro, ecc. e poi?', 'No!']);
  expect(split('  — \n … ')).toEqual([]);
  // Le posizioni sono quelle del testo, senza gli spazi ai bordi.
  expect(sentences('  Uno.  Due. ')).toEqual([{ s: 2, e: 6 }, { s: 8, e: 12 }]);
});

test('ogni frase è dove la si legge: con le pause delle virgole, un respiro, un clic, il fruscio della stanza', () => {
  const plain = heard(READ);
  expect(where(plain, partsOf(plain.map, TEXT, TEXT))).toEqual([[0, 0, 0.3, 0.9], [1, 1, 1.4, 4.4], [2, 2, 4.9, 6.1], [3, 3, 6.6, 7.7]]);
  const commas = heard([0.3, [300, 0.6], 0.5, [400, 1.2], 0.25, [400, 1.7], 0.5, [500, 1.2], 0.5, [600, 0.3], 0.2, [600, 0.8], 0.4]);
  expect(commas.map.pauses).toHaveLength(5);
  expect(where(commas, partsOf(commas.map, TEXT, TEXT))).toEqual([[0, 0, 0.3, 0.9], [1, 1, 1.4, 4.6], [2, 2, 5.1, 6.3], [3, 3, 6.8, 8.1]].map(r => r.map(v => expect.closeTo(v, 0))));
  // Fra le frasi si prende fiato, la sedia scricchiola, si tocca un tasto per cominciare e per finire, e la stanza non è muta.
  let seed = 7;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2147483648 - 1; }, noisy = reading(READ), x = noisy.channels[0], S = t => Math.round(t * noisy.rate);
  for (let i = 0; i < x.length; i++) x[i] += rnd() * 0.0015;
  for (let i = S(4.5); i < S(4.75); i++) x[i] += rnd() * 0.03;
  for (const [a, b] of [[0.05, 0.09], [1.1, 1.14], [7.85, 7.94]]) for (let i = S(a); i < S(b); i++) x[i] += rnd() * 0.5;
  const map = voiceMap(noisy.channels, noisy.rate);
  expect(map.pauses).toHaveLength(3);
  expect(where({ map }, partsOf(map, TEXT, TEXT))).toEqual([[0, 0, 0.3, 0.9], [1, 1, 1.4, 4.4], [2, 2, 4.9, 6.1], [3, 3, 6.6, 7.7]]);
  expect(map.before).toBeLessThan(0.25); // fino al clic del tasto, non fino all'inizio
  expect(map.after).toBeLessThan(0.2);
});

test('lette attaccate stanno insieme; senza pause, o senza voce, non c’è nulla da rifare', () => {
  const joined = heard([0.3, [300, 0.6], 0.5, [400, 3], 0.5, [500, 2.3], 0.4]);
  expect(partsOf(joined.map, TEXT, TEXT).map(p => p.now)).toEqual([[0, 0], [1, 1], [2, 3]]);
  expect(sentencePauses(joined.map, TEXT)[2]).toBeNull();
  const tone = heard([0.3, [440, 2], 0.3]);
  expect(partsOf(tone.map, TEXT, TEXT)).toMatchObject([{ now: [0, 3], from: -1, to: 0 }]);
  const none = heard([2]);
  expect(none.map.empty).toBe(true);
  expect(partsOf(none.map, TEXT, TEXT)).toEqual([]);
  expect(partsOf(voiceMap([new Float32Array(0)], 22050), TEXT, TEXT)).toEqual([]);
});

test('una voce vera, con le sue pause: tre letture del corpus messe in fila', async () => {
  const lines = ['mattina-a', 'mattina-b', 'mattina-c'].map(speech), { rate } = lines[0], gap = new Float32Array(Math.round(0.7 * rate)), x = Float32Array.from([gap, ...lines.flatMap(l => [l.x, gap])].flatMap(a => Array.from(a)));
  const map = voiceMap([x], rate), text = 'Prima frase, lunga quanto serve perché duri di più, e poi ancora un poco, fino alla fine. Seconda frase, più breve della prima ma non troppo. Terza frase, la più corta.';
  const parts = partsOf(map, text, text), starts = lines.map((l, i) => 0.7 * (i + 1) + lines.slice(0, i).reduce((s, k) => s + k.x.length / rate, 0));
  expect(parts.map(p => p.now)).toEqual([[0, 0], [1, 1], [2, 2]]);
  parts.forEach((p, i) => expect(Math.abs(spanOf(map, p).a - starts[i])).toBeLessThan(0.5));
});

test('se il testo è cambiato dopo la take, le frasi rimaste uguali si ritrovano; le altre stanno con ciò che ne ha preso il posto', () => {
  const { map } = heard(READ), four = 'Uno due tre quattro. ' + 'Molte parole una dopo l’altra per una frase lunga, che va avanti ancora parecchio e poi ancora un poco, e poi un altro poco, e poi finisce davvero qui. ' + 'Cinque parole in fila e poi altre cinque. ' + 'Sei parole qui e poi ancora altre sei.';
  const [a, b, c, d] = split(four), now = (...list) => partsOf(map, four, list.join(' ')).map(p => [p.read, p.now, p.same]);
  expect(now(a, b, c, d)).toEqual([[[0, 0], [0, 0], true], [[1, 1], [1, 1], true], [[2, 2], [2, 2], true], [[3, 3], [3, 3], true]]);
  expect(now(a, b, 'Tutta un’altra frase.', d)[2]).toEqual([[2, 2], [2, 2], false]);
  expect(now(a, b, d)).toEqual([[[0, 0], [0, 0], true], [[1, 2], [1, 1], false], [[3, 3], [2, 2], true]]);
  expect(now(a, b, 'Aggiunta adesso.', c, d)).toEqual([[[0, 0], [0, 0], true], [[1, 1], [1, 2], false], [[2, 2], [3, 3], true], [[3, 3], [4, 4], true]]);
  // Che cosa si legge nella take, rifatta quella frase: il testo di adesso, se era l'unica diversa; altrimenti quello di allora, con lei.
  const changed = [a, b, 'Tutta un’altra frase.', d].join(' '), parts = partsOf(map, four, changed);
  expect(reread(parts, four, changed, 2, 2)).toBe(changed);
  const both = [a, 'Anche questa è un’altra frase, e finisce qui.', 'Tutta un’altra frase.', d].join(' ');
  expect(reread(partsOf(map, four, both), four, both, 2, 2)).toBe([a, b, 'Tutta un’altra frase.', d].join(' '));
});

test('quale frase si sta ascoltando: anche nella pausa dopo, e appena prima che cominci la successiva', () => {
  const { map } = heard(READ), parts = partsOf(map, TEXT, TEXT);
  expect([0, 0.5, 1.1, 1.3, 3, 4.7, 5, 7, 8.1].map(t => partAt(parts, map, t))).toEqual([0, 0, 0, 1, 1, 1, 2, 3, 3]);
});

test('la voce nuova al posto di quella di prima: fuori dalle giunte non cambia nemmeno un campione, e le pause restano lunghe com’erano', () => {
  for (const gain of [[0.4], [0.3, 0.45]]) {
    const take = heard(READ, { gain }), voice = heard([0.8, [900, 1.7], 0.9], { gain: [0.4] }), parts = partsOf(take.map, TEXT, TEXT), { rate } = take;
    const r = splice(take, parts[2], voice), n = take.channels[0].length, m = r.channels[0].length, [c0, c1] = r.cuts.map(t => Math.round(t * rate));
    expect(r.channels).toHaveLength(gain.length);
    expect((m - n) / rate).toBeCloseTo(1.7 - 1.2, 1);
    expect(r.now - r.was).toBeCloseTo((m - n) / rate, 6);
    r.channels.forEach((x, c) => {
      const old = take.channels[c], edge = Math.round(0.04 * rate);
      expect(x.subarray(0, c0).every((v, i) => v === old[i])).toBe(true);
      expect(x.subarray(c1).every((v, i) => v === old[i + c1 - (m - n)])).toBe(true);
      expect(toneLevel(x, rate, 900, 5.1, 6.4)).toBeCloseTo(gain[c], 1);
      expect(toneLevel(x, rate, 500, 0, m / rate)).toBeLessThan(0.002);
      // Nelle giunte non c'è uno scatto: nessun salto fra due campioni più grande di quelli della voce.
      const jump = (a, b) => { let j = 0; for (let i = a + 1; i < b; i++) j = Math.max(j, Math.abs(x[i] - x[i - 1])); return j; };
      for (const at of [c0, c1]) expect(jump(at - edge, at + edge)).toBeLessThan(0.02);
    });
    const after = voiceMap(r.channels, rate);
    after.pauses.forEach((p, k) => expect(p.b - p.a).toBeCloseTo(take.map.pauses[k].b - take.map.pauses[k].a, 1));
  }
  // Un ronzio di rete, più piano della voce, è a metà strada in una registrazione e altrove nell'altra: incrociandole non scatta.
  const humming = (parts, phase) => { const r = reading(parts), [x] = r.channels; x.forEach((v, i) => { x[i] = v + 0.004 * Math.sin(2 * Math.PI * 50 * i / r.rate + phase); }); return { ...r, map: voiceMap(r.channels, r.rate) }; };
  const take = humming(READ, 0), { channels: [x], cuts } = splice(take, partsOf(take.map, TEXT, TEXT)[2], humming([0.8, [900, 1.7], 0.9], 1));
  for (const t of cuts) { let j = 0; for (let i = Math.round((t - 0.05) * take.rate); i < (t + 0.05) * take.rate; i++) j = Math.max(j, Math.abs(x[i] - x[i - 1])); expect(j).toBeLessThan(0.0002); }
});

test('la prima frase, l’ultima, tutte: ai bordi resta il silenzio che c’era', () => {
  const take = heard(READ), voice = heard([0.1, [900, 0.8], 0.1]), parts = partsOf(take.map, TEXT, TEXT), { rate } = take;
  const first = splice(take, parts[0], voice), last = splice(take, parts[3], voice), all = splice(take, { from: -1, to: 3 }, voice);
  const edges = r => { const m = voiceMap(r.channels, rate); return [m.start, m.duration - m.end]; };
  expect(edges(first)[0]).toBeCloseTo(0.3, 1);
  expect(edges(last)[1]).toBeCloseTo(0.4, 1);
  expect(edges(all)).toEqual([expect.closeTo(0.3, 1), expect.closeTo(0.4, 1)]);
  expect(toneLevel(first.channels[0], rate, 400, 2, 4)).toBeCloseTo(0.4, 2);
  expect(toneLevel(all.channels[0], rate, 900, 0.4, 1)).toBeCloseTo(0.4, 1);
});

test('il volume della voce nuova si avvicina a quello del resto, ma non oltre il possibile', () => {
  const take = heard(READ), { rate } = take, part = partsOf(take.map, TEXT, TEXT)[2];
  const level = voice => { const r = splice(take, part, voice); return [toneLevel(r.channels[0], rate, 900, r.at + 0.2, r.now - 0.2), r.gain]; };
  expect(level(heard([0.4, [900, 1], 0.4], { gain: [0.2] }))[0]).toBeCloseTo(0.4, 1);
  expect(level(heard([0.4, [900, 1], 0.4], { gain: [0.8] }))[0]).toBeCloseTo(0.4, 1);
  expect(20 * Math.log10(level(heard([0.4, [900, 1], 0.4], { gain: [0.02] }))[1])).toBeCloseTo(9, 1); // al più 9 dB: di più alzerebbe il fruscio
  const peaky = heard([0.4, [900, 1], 0.4], { gain: [0.1] });
  peaky.channels[0][Math.round(0.9 * rate)] = 0.9; // un colpo: alzando il resto non deve saturare
  const r = splice(take, part, { ...peaky, map: voiceMap(peaky.channels, rate) });
  expect(Math.max(...r.channels[0].subarray(Math.round(r.at * rate), Math.round(r.now * rate)))).toBeLessThanOrEqual(0.98);
});

test('che cosa si sente prima e dopo: un paio di secondi, dall’inizio di una parola alla fine di un’altra', () => {
  const { map } = heard([0.3, [300, 0.6], 0.5, [400, 1], 0.2, [400, 2.3], 0.5, [500, 1.2], 0.5, [600, 1.1], 0.4]), at = map.pauses;
  expect(leadIn(map, -1)).toBeNull();
  expect(leadOut(map, at.length)).toBeNull();
  const before = leadIn(map, 2), after = leadOut(map, 2);
  expect(before.a).toBeCloseTo(at[1].b - 0.05, 2);
  expect(before.b).toBeCloseTo(at[2].a + 0.3, 2);
  expect(after.a).toBeCloseTo(at[2].b, 2);
  expect(after.b).toBeCloseTo(at[3].a + 0.15, 1);
});

test('le modifiche di montaggio seguono la take rifatta, e tornando indietro tornano com’erano', () => {
  const base = { id: 't1', audio: 'a1', brano: 'b', duration: 10 }, step = { from: 't1', at: 4, was: 6, now: 7, sentences: [2, 2] }, made = { id: 't2', audio: 'a2', brano: 'b', duration: 11, redone: [step] };
  const again = { id: 't3', audio: 'a3', brano: 'b', duration: 10.5, redone: [{ from: 't2', at: 1, was: 3, now: 2.5, sentences: [1, 1] }, step] }, other = { id: 't9', audio: 'a9', brano: 'b', duration: 8 };
  const project = () => ({
    takes: [base, made, again, other], cues: [{ id: 'c1', brano: 'b' }, { id: 'c2', brano: 'b' }, { id: 'c3', brano: 'z' }],
    edits: { 'v-b': { take: 't1', trimIn: 0.5, trimOut: 1, gain: 0.8, env: { src: 'audio:a1', points: [{ t: 1, g: 1 }, { t: 8, g: 0.5 }] } }, 'c-c1': { sync: { take: 't1', t: 8 } }, 'c-c2': { sync: { take: 't1', t: 5 } }, 'c-c3': { sync: { take: 't1', t: 8 } } }
  });
  const p = project(), was = JSON.stringify(p.edits);
  followTake(p, 'b', base, made);
  expect(p.edits['v-b']).toEqual({ take: 't2', trimIn: 0.5, trimOut: 1, gain: 0.8, env: { src: 'audio:a2', points: [{ t: 1, g: 1 }, { t: 9, g: 0.5 }] } });
  expect(p.edits['c-c1'].sync).toEqual({ take: 't2', t: 9 });
  expect(p.edits['c-c2'].sync).toEqual({ take: 't1', t: 5 }); // dentro la frase rifatta: si sincronizza di nuovo, a orecchio
  expect(p.edits['c-c3'].sync).toEqual({ take: 't1', t: 8 }); // un altro brano
  followTake(p, 'b', made, again);
  expect(p.edits['c-c1'].sync).toEqual({ take: 't3', t: 8.5 });
  followTake(p, 'b', again, base);
  expect(JSON.stringify(p.edits)).toBe(was);
  // Un taglio che arriva alla frase rifatta, o la supera, si sposta con lei: quello in fondo si conta dalla fine.
  for (const [trimIn, trimOut, ...then] of [[7, 1, 8, 1], [0.5, 7, 0.5, 8], [0.5, 4.5, 0.5, 4.75]]) {
    const q = project(), cut = { take: 't1', trimIn, trimOut };
    q.edits['v-b'] = cut;
    followTake(q, 'b', base, made);
    expect(q.edits['v-b']).toEqual({ take: 't2', trimIn: then[0], trimOut: then[1] });
    followTake(q, 'b', made, base);
    expect(q.edits['v-b']).toEqual(cut);
  }
  // Fra take senza parentela, o senza sapere da quale si viene, non cambia nulla.
  for (const [a, b] of [[base, other], [other, made], [null, made], [base, base]]) { const q = project(); followTake(q, 'b', a, b); expect(JSON.stringify(q.edits)).toBe(was); }
});

test('una curva di volume dentro la frase rifatta resta da rivedere, e non si perde', () => {
  const base = { id: 't1', audio: 'a1', brano: 'b', duration: 10 }, made = { id: 't2', audio: 'a2', brano: 'b', duration: 11, redone: [{ from: 't1', at: 4, was: 6, now: 7, sentences: [2, 2] }] };
  const env = { src: 'audio:a1', points: [{ t: 1, g: 1 }, { t: 5, g: 0.3 }, { t: 8, g: 0.5 }] }, p = { takes: [base, made], cues: [], edits: { 'v-b': { env } } };
  followTake(p, 'b', base, made);
  expect(p.edits['v-b'].env).toMatchObject({ src: 'audio:a1', take: 't2' }); // src è ancora di quella: il Montaggio la segnala
  expect(p.edits['v-b'].env.points.map(x => x.t)).toEqual([1, 5.5, 9]);
  followTake(p, 'b', made, base);
  expect(p.edits['v-b'].env).toEqual(env);
});

test('una take di dieci minuti si legge, e vi si trova una frase, in un tempo che non si nota', () => {
  const lines = Array.from({ length: 120 }, (_, i) => `Frase numero ${i}, ${'con alcune parole '.repeat(1 + i % 4)}e poi basta.`), text = lines.join(' ');
  const parts = [0.4, ...lines.flatMap((l, i) => [[300 + (i % 7) * 60, 2.4 + (i % 4) * 1.4], 0.6])], take = reading(parts), t0 = performance.now();
  const map = voiceMap(take.channels, take.rate), found = partsOf(map, text, text), ms = performance.now() - t0;
  expect(map.duration).toBeGreaterThan(600);
  expect(found).toHaveLength(120);
  expect(spanOf(map, found[60]).a).toBeCloseTo(0.4 + parts.slice(1, 1 + 120).reduce((s, p) => s + (Array.isArray(p) ? p[1] : p), 0), 0);
  expect(ms).toBeLessThan(6000); // largo, per un computer lento o carico: qui circa un secondo
  expect(rms(take.channels[0], take.rate, 1, 2)).toBeGreaterThan(0.1);
  // Con una pausa anche a ogni virgola, e più a lungo: si guarda indietro solo fin dove serve (senza un limite, qui sarebbero dieci secondi).
  const more = Array.from({ length: 160 }, (_, i) => `Frase numero ${i}, ${'con alcune parole '.repeat(1 + i % 4)}e poi basta.`), pauses = [];
  let t = 0.4;
  more.forEach((_, i) => { t += 0.9; pauses.push({ a: t, b: t += 0.25 }); t += 1.5 + (i % 4) * 1.4; pauses.push({ a: t, b: t += 0.6 }); });
  const t1 = performance.now(), ends = sentencePauses({ start: 0.4, end: pauses.pop().a, pauses }, more.join(' '));
  expect(ends).toEqual(Array.from({ length: 159 }, (_, i) => 2 * i + 1)); // la pausa della frase, non quella della sua virgola
  expect(performance.now() - t1).toBeLessThan(3000); // anche qui largo: circa un terzo di secondo
});

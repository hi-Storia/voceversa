// Audioguida della Cupolotta: testo realistico e utilità con interazioni
// reali (clic nel testo, selezioni con il mouse) per i test di continuità fra
// Scrittura, Registrazione e Montaggio e per le schermate.
import { expect } from '@playwright/test';
import { openApp, newDoc, setContent } from './helpers.mjs';
import { openScore, view, importVoice, studioState } from './studio-helpers.mjs';

export const PARAGRAFI = [
  'Da quassù, ormai da tantissimo tempo, ogni mattina mi diverto a salutare il mare Adriatico e le montagne del Gran Sasso. Ma oggi sono molto felice, perché ci sei anche tu ad ascoltarmi!',
  'Io sono la Cupolotta, la piccola cupola che sta in cima alla chiesa. Mi hanno costruita tanti secoli fa, mattone dopo mattone, con la calce e con tanta pazienza.',
  'Vedi quella finestrella rotonda? Si chiama oculo e serve per far entrare la luce: così, anche dentro la chiesa, si vede un pezzetto di cielo.',
  'Quando la sera il mare si faceva scuro, i pescatori cercavano la mia sagoma all\'orizzonte. A me piace immaginare di averli aiutati a tornare a casa, uno dopo l\'altro.',
  'Quando suonano le campane, io tremo un pochino. Ma non ho paura: è il mio modo di cantare insieme a loro, da secoli, ogni domenica mattina.',
  'Una volta è arrivato un temporale fortissimo. Il vento soffiava, la pioggia batteva sulle tegole, e io stavo ferma ad aspettare il sole.',
  'Adesso tocca a te: guarda in alto, saluta la Cupolotta e prosegui verso la piazza. Ci vediamo alla prossima tappa!'
];
export const DOC = `<h2>La Cupolotta</h2>${PARAGRAFI.map(p => `<p>${p}</p>`).join('')}`;

/** Rettangolo del carattere n di «text» nel foglio (n negativo: dalla fine). */
export async function charRect(page, text, n = 0) {
  return page.evaluate(([text, n]) => {
    const ed = document.querySelector('.paper-editor-input');
    const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
    const nodes = []; let all = '';
    while (w.nextNode()) { nodes.push([w.currentNode, all.length]); all += w.currentNode.data; }
    const at = all.indexOf(text);
    if (at < 0) throw new Error('testo non trovato: ' + text);
    const abs = at + (n < 0 ? text.length + n : n);
    const [node, base] = nodes.filter(([, b]) => b <= abs).pop();
    const r = document.createRange(); r.setStart(node, abs - base); r.setEnd(node, abs - base + 1);
    const b = r.getBoundingClientRect();
    return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, y: b.top + b.height / 2 };
  }, [text, n]);
}
/** Porta in vista nel foglio il testo (come farebbe chi scorre la pagina). */
export async function scrollToText(page, text) {
  const r = await charRect(page, text, 0);
  const vh = page.viewportSize().height;
  if (r.top < 110 || r.bottom > vh - 60) {
    await page.evaluate(t => {
      const ed = document.querySelector('.paper-editor-input');
      const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) if (w.currentNode.data.includes(t)) { w.currentNode.parentElement.scrollIntoView({ block: 'center' }); return; }
    }, text);
    await page.waitForTimeout(250);
  }
}
/** Clic reale prima del primo carattere di «text». */
export async function clickBefore(page, text) { await scrollToText(page, text); const r = await charRect(page, text, 0); await page.mouse.click(r.left + 1, r.y); await page.waitForTimeout(250); }
/** Clic reale dopo l'ultimo carattere di «text». */
export async function clickAfter(page, text) { await scrollToText(page, text); const r = await charRect(page, text, -1); await page.mouse.click(r.right - 1, r.y); await page.waitForTimeout(250); }
/** Selezione reale con il mouse dal primo carattere di «from» all'ultimo di «to». */
export async function dragSelect(page, from, to) {
  await scrollToText(page, from);
  const a = await charRect(page, from, 0), b = await charRect(page, to, -1);
  await page.mouse.click(a.left + 1, a.y);
  await page.mouse.move(a.left + 1, a.y);
  await page.mouse.down();
  await page.mouse.move(b.right - 1, b.y, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
}

export const form = page => page.locator('.hs-cue-form');
export const save = page => form(page).locator('button[type=submit]').click();
export async function addCue(page, n) {
  const card = page.locator('.hs-brano').nth(n);
  await card.locator('[data-add-cue]').click();
  await expect(form(page)).toBeVisible();
}
/** Sceglie sul foglio con un'azione reale e conferma. */
export async function pick(page, action) {
  await page.locator('#hsPickBtn').click();
  await expect(page.locator('.hs-pick.active')).toBeVisible();
  await action();
  await expect(page.locator('#hsPickOk'), await page.locator('#hsPickNow').textContent()).toBeEnabled();
  await page.locator('#hsPickOk').click();
  await expect(page.locator('.hs-pick.active')).toHaveCount(0);
}

/** Documento della Cupolotta con un brano per paragrafo (A–G), Partitura aperta. */
export async function cupolotta(page) {
  await openApp(page);
  await newDoc(page);
  await setContent(page, DOC);
  await openScore(page);
  await page.locator('#hsMarkAllBtn').click();
  await expect(page.locator('.hs-brano')).toHaveCount(8); // il titolo è anch'esso un paragrafo
  // Il titolo non si legge: torna libero.
  await page.locator('.hs-brano').first().locator('.hs-brano-menu-btn').click();
  await page.locator('#hsBranoMenu [data-brano-op=remove]').click();
  await expect(page.locator('.hs-brano')).toHaveCount(7);
}

export const B = 1; // Brano B: «Io sono la Cupolotta…»

export async function effetto(page, { position, relation = 'accompagna', note, at, n = B }) {
  await addCue(page, n);
  await form(page).locator('select[name=type]').selectOption('effetto');
  await form(page).locator('input[name=note]').fill(note);
  await form(page).locator(`input[name=hs-position][value=${position}]`).check();
  if (at) await pick(page, at);
  await form(page).locator(`input[name=hs-relation][value=${relation}]`).check();
  await save(page);
}
export async function nota(page, scope, note, from, to) {
  await addCue(page, B);
  await form(page).locator('select[name=type]').selectOption('interpretazione');
  await form(page).locator(`input[name=hs-scope][value=${scope}]`).check();
  if (note) await form(page).locator('input[name=note]').fill(note);
  if (from) await pick(page, () => (to ? dragSelect(page, from, to) : clickBefore(page, from)));
  await save(page);
}

/** Brano B con effetti all'inizio, in due punti e alla fine, ambiente, note e pause. */
export async function annota(page, fresh = true) {
  if (fresh) await cupolotta(page);
  await effetto(page, { position: 'inizio', note: 'Campane lontane' });
  await effetto(page, { position: 'punto', relation: 'spazio', note: 'Un colpo di vento sulla cupola', at: () => clickAfter(page, 'in cima alla chiesa.') });
  await effetto(page, { position: 'punto', note: 'Mattoni posati uno sull\'altro', at: () => clickBefore(page, 'mattone dopo mattone') });
  await effetto(page, { position: 'fine', relation: 'spazio', note: 'Un tocco di campana' });
  await addCue(page, B);
  await form(page).locator('select[name=type]').selectOption('ambiente');
  await form(page).locator('input[name=note]').fill('Vento in cima alla torre');
  await save(page);
  await nota(page, 'brano', 'Lento e tranquillo, con orgoglio');
  await nota(page, 'testo', 'Più piano, come un ricordo', 'Mi hanno costruita', 'secoli fa');
  await nota(page, 'testo', 'Scandito, quasi a contare', 'mattone dopo', 'dopo mattone');
  await nota(page, 'enfasi', 'calda', 'pazienza', 'pazienza');
  await addCue(page, B);
  await form(page).locator('select[name=type]').selectOption('respiro');
  await pick(page, () => clickAfter(page, 'secoli fa,'));
  await save(page);
}

/**
 * Il progetto del Montaggio usato per le schermate e per le prove della rifinitura: voce in A e B,
 * un effetto all'inizio (campana), un effetto in un punto del testo con il suono assegnato (da
 * sincronizzare), un effetto da reperire, un ambiente con il suono. Si apre nel Montaggio.
 */
export async function cupolaMontaggio(page) {
  await cupolotta(page);
  await addCue(page, 0);
  await form(page).locator('select[name=type]').selectOption('effetto');
  await form(page).locator('input[name=note]').fill('Campana del mattino');
  await form(page).locator('select[name=sample]').selectOption('campana');
  await save(page);
  await effetto(page, { position: 'punto', note: 'Mattoni posati', at: () => clickAfter(page, 'mattone dopo mattone,') });
  await effetto(page, { position: 'fine', note: 'Un colpo di cazzuola' });
  await addCue(page, B);
  await form(page).locator('select[name=type]').selectOption('ambiente');
  await form(page).locator('input[name=note]').fill('Cantiere medievale');
  await form(page).locator('input[name=span]').fill('2');
  await save(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 3.0, 'cupola-a.wav');
  await importVoice(page, B, 550, 4.0, 'cupola-b.wav');
  await view(page, 'montaggio');
  const s = await studioState(page);
  const cue = note => s.project.cues.find(c => c.note === note).id;
  await page.locator(`.hs-missing[data-missing="${cue('Mattoni posati')}"]`).click();
  await page.locator('#hsMissLibrary').click();
  await page.locator('#hsLibrary [data-sample="porta-legno"] button', { hasText: 'Usa questo suono' }).click();
  await page.locator(`.hs-missing[data-missing="${cue('Cantiere medievale')}"]`).click();
  await page.locator('#hsMissLibrary').click();
  await page.locator('#hsLibrary [data-sample="piazza"] button', { hasText: 'Usa questo suono' }).click();
  await view(page, 'montaggio');
  return { voceA: 'v-' + s.brani[0].id, punto: 'c-' + cue('Mattoni posati'), reperire: cue('Un colpo di cazzuola'), campana: 'c-' + cue('Campana del mattino'), ambiente: 'c-' + cue('Cantiere medievale') };
}

/**
 * Progetto dei riferimenti fra le tracce (griglia, guida, riferimento voce; 09/12/2026): la Cupolotta
 * con voce parlata (sintesi locale, tests/voice-fixtures.mjs) in A, B, C e D, pause dentro le registrazioni
 * (silenzio fra due frasi in B e D) e l'intervallo fra i brani; campana all'inizio di A, un effetto in
 * un punto di B (da sincronizzare), un effetto da reperire alla fine di B, un ambiente lungo da B a D
 * con una curva personalizzata, un ambiente breve in C, un suono aggiunto a mano (posizione autonoma).
 * Restituisce gli id delle clip e i tratti di voce noti (secondi nella take).
 */
export async function cupolaRiferimento(page) {
  const { speech, toWav } = await import('./voice-fixtures.mjs');
  const join = (...parts) => {
    const rate = 22050, xs = parts.map(p => (typeof p === 'number' ? new Float32Array(Math.round(p * rate)) : speech(p).x));
    const x = new Float32Array(xs.reduce((n, a) => n + a.length, 0));
    let o = 0; for (const a of xs) { x.set(a, o); o += a.length; }
    return toWav({ rate, x });
  };
  await cupolotta(page);
  await addCue(page, 0);
  await form(page).locator('select[name=type]').selectOption('effetto');
  await form(page).locator('input[name=note]').fill('Campana del mattino');
  await form(page).locator('select[name=sample]').selectOption('campana');
  await save(page);
  await effetto(page, { position: 'punto', note: 'Mattoni posati', at: () => clickAfter(page, 'mattone dopo mattone,') });
  await effetto(page, { position: 'fine', note: 'Un colpo di cazzuola' });
  await addCue(page, B);
  await form(page).locator('select[name=type]').selectOption('ambiente');
  await form(page).locator('input[name=note]').fill('Cantiere medievale');
  await form(page).locator('input[name=span]').fill('3');
  await save(page);
  await addCue(page, 2);
  await form(page).locator('select[name=type]').selectOption('ambiente');
  await form(page).locator('input[name=note]').fill('Vento sulla cupola');
  await form(page).locator('select[name=sample]').selectOption('vento');
  await save(page);
  await view(page, 'registrazione');
  const voice = async (n, wav, name) => {
    await page.locator('.hs-rec-item').nth(n).click();
    await page.locator('#hsImportAudio').setInputFiles({ name, mimeType: 'audio/wav', buffer: wav });
    await expect(page.locator('#hsRecStatus')).toContainText('Take salvata');
  };
  await voice(0, join('mattina-a'), 'cupola-a.wav');
  await voice(B, join('mattina-b', 1.6, 'mattina-c'), 'cupola-b.wav');
  await voice(2, join('porto-c'), 'cupola-c.wav');
  await voice(3, join('porto-d', 2.0, 'porto-b'), 'cupola-d.wav');
  await view(page, 'montaggio');
  const s = await studioState(page);
  const cue = note => s.project.cues.find(c => c.note === note).id;
  await page.locator(`.hs-missing[data-missing="${cue('Mattoni posati')}"]`).click();
  await page.locator('#hsMissLibrary').click();
  await page.locator('#hsLibrary [data-sample="porta-legno"] button', { hasText: 'Usa questo suono' }).click();
  await page.locator(`.hs-missing[data-missing="${cue('Cantiere medievale')}"]`).click();
  await page.locator('#hsMissLibrary').click();
  await page.locator('#hsLibrary [data-sample="piazza"] button', { hasText: 'Usa questo suono' }).click();
  await view(page, 'montaggio');
  // Suono aggiunto a mano verso la fine di C (posizione autonoma).
  await page.evaluate(async () => { const S = window.HSW.studioApi.state; const tl = window.HSW.studioApi.compose(); const c = tl.clips.find(x => x.kind === 'voce' && x.label.startsWith('Brano C')); S.seek = c.start + c.duration - 1.5; });
  await page.locator('#hsAddSound').click();
  await page.locator('#hsLibrary [data-sample="passi-selciato"] button', { hasText: 'Aggiungi' }).click();
  const ids = { voceA: 'v-' + s.brani[0].id, voceB: 'v-' + s.brani[1].id, voceC: 'v-' + s.brani[2].id, voceD: 'v-' + s.brani[3].id,
    punto: 'c-' + cue('Mattoni posati'), reperire: cue('Un colpo di cazzuola'), campana: 'c-' + cue('Campana del mattino'),
    ambiente: 'c-' + cue('Cantiere medievale'), breve: 'c-' + cue('Vento sulla cupola') };
  // Curva personalizzata sull'ambiente lungo (punti sull'asse del materiale), come se disegnata a mano.
  await page.evaluate(async id => {
    const Mo = await import(new URL('custom/studio/montage.js', location.href).href);
    const S = window.HSW.studioApi.state;
    const c = Mo.clipById(id), a = c.offset || 0, D = c.duration;
    Mo.change(() => { S.project.edits[id] = { ...(S.project.edits[id] || {}), env: { points: [{ t: +a.toFixed(3), v: 0.2 }, { t: +(a + D * 0.12).toFixed(3), v: 0.9 }, { t: +(a + D * 0.3).toFixed(3), v: 0.45 }, { t: +(a + D * 0.55).toFixed(3), v: 0.45 }, { t: +(a + D * 0.72).toFixed(3), v: 1 }, { t: +(a + D - 0.001).toFixed(3), v: 0.3 }], src: c.source, fades: 'curva' } }; });
    Mo.select(null);
  }, ids.ambiente);
  ids.free = (await studioState(page)).project.freeClips.at(-1).id;
  return ids;
}

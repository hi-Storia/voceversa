// Documento realistico per gli Appunti: un testo da audioguida con dubbi di
// significato («embrici»), di pronuncia («Pax intrantibus») e di verifica dei
// fatti (la data, il terremoto). Interazioni reali (clic e selezioni nel
// foglio, pulsanti del pannello); il modello si legge solo per verificare.
import { expect } from '@playwright/test';
import { openApp, newDoc, setContent } from './helpers.mjs';
import { clickBefore, dragSelect } from './cupolotta.mjs';

export const PARAGRAFI = [
  'La torre fu costruita nel 1287, quando il borgo era ancora sotto la signoria dei conti di Celano. Dalla cima si vedono i tetti di coppi e di embrici che scendono verso la valle.',
  'Sopra il portale c’è un’iscrizione in latino: «Pax intrantibus». Gli anziani raccontano che l’abbiano voluta i monaci di San Clemente.',
  'Nel 1703 un terremoto fece crollare il campanile, ma la torre restò in piedi. Da allora gli abitanti la chiamano «la superstite».',
  'Oggi la torre ospita un piccolo museo: salendo i novantadue gradini si incontrano gli attrezzi dei mastri muratori e una vecchia bilancia a stadera.'
];
export const DOC = `<h2>La torre del borgo</h2>${PARAGRAFI.map(p => `<p>${p}</p>`).join('')}`;

/** Documento nuovo con il testo della torre; pannello aperto sulla scheda Appunti. */
export async function torre(page) {
  await openApp(page);
  await newDoc(page);
  await setContent(page, DOC);
  await openNotes(page);
}
export async function openNotes(page) {
  if ((await page.locator('#hsScoreBtn').getAttribute('aria-pressed')) !== 'true') await page.locator('#hsScoreBtn').click();
  await page.locator('#hsTabAppunti').click();
  await expect(page.locator('#hsNotes')).toBeVisible();
}
export const noteForm = page => page.locator('.hs-note-form');
/**
 * Nuovo appunto con interazioni reali: clic nella parola (o selezione dal
 * primo carattere di «from» all'ultimo di «to»), «+ Appunto» sul margine,
 * campi del modulo, Salva.
 */
export async function addNote(page, { word, from, to, question, status, answer, source, reminder }) {
  if (word) await clickBefore(page, word); else await dragSelect(page, from, to);
  await page.waitForTimeout(200);
  await page.locator('#hsNoteMargin').click();
  const f = noteForm(page);
  await expect(f).toBeVisible();
  if (question) await f.locator('textarea[name=question]').fill(question);
  if (status) await f.locator(`input[name=hs-note-status][value=${status}]`).check();
  if (answer) await f.locator('textarea[name=answer]').fill(answer);
  if (source) await f.locator('input[name=source]').fill(source);
  if (reminder) await f.locator('input[name=reminder]').fill(reminder);
  await f.locator('#hsNoteSave').click();
  await expect(f).toHaveCount(0);
}
/** Stato degli appunti: testo di riferimento (dal modello e dal testo attuale), campi. */
export const notesState = page => page.evaluate(() => {
  const api = window.HSW.studioApi, S = api.state; api.resolve();
  const text = S.resolved.text;
  return {
    text,
    notes: (S.project.notes || []).map(n => { const a = S.project.anchors[n.id]; return { id: n.id, status: n.status, question: n.question, answer: n.answer, source: n.source, reminder: n.reminder, kind: a ? a.kind : null, at: a ? text.slice(a.s, a.e) : null, lost: !!n.anchorLost }; }),
    brani: S.resolved.brani.map(b => b.text),
    cues: S.project.cues.length
  };
});

/** I tre appunti tipici: significato e pronuncia, verifica di una data, latino; e uno su più paragrafi. */
export async function appuntiTorre(page) {
  await addNote(page, { word: 'embrici', question: 'Che cosa sono gli embrici? Si dice èmbrici o embrìci?', status: 'verificato',
    answer: 'Tegole piane con i bordi rialzati, che si alternano ai coppi. L’accento è sulla prima sillaba.', source: 'Vocabolario della lingua italiana, voce «embrice»', reminder: 'èmbrici: accento sulla prima' });
  await addNote(page, { from: 'nel 1287', to: 'nel 1287', question: 'La data è giusta? Una guida del 1980 dice 1290.', status: 'verificare', source: 'Archivio comunale (da consultare)' });
  await addNote(page, { from: 'Pax intrantibus', to: 'Pax intrantibus', question: 'Come si legge il latino?', status: 'verificato', answer: 'Pax intràntibus: «pace a chi entra».', reminder: 'pax intràntibus' });
  await addNote(page, { from: 'Gli anziani raccontano', to: 'fece crollare il campanile', question: 'Chiedere in parrocchia se la storia dei monaci e del terremoto è documentata.' });
}

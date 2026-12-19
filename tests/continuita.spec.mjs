// Continuità fra Scrittura, Registrazione e Montaggio (consolidamento UX).
// A. La Partitura segue il brano del cursore; una modifica non salvata viene
//    sospesa durante la navigazione e ripresa senza perdere nulla.
// Solo interazioni reali (clic, selezioni con il mouse, tastiera); il modello
// si legge solo per verificare.
import { test, expect } from '@playwright/test';
import { editor, track, selectDoc, openApp } from './helpers.mjs';
import { studioState, view, openDemo } from './studio-helpers.mjs';
import { cupolotta, clickBefore, clickAfter, dragSelect, form, save, addCue, pick, charRect, scrollToText } from './cupolotta.mjs';

test.describe.configure({ timeout: 120_000 });

const card = (page, n) => page.locator('.hs-brano').nth(n);
const expanded = page => page.locator('.hs-brano.expanded');
const cues = async page => (await studioState(page)).project.cues;
/** La testata della scheda è tutta visibile dentro il pannello? */
const cardInPanel = (page, n) => card(page, n).evaluate(c => {
  const a = document.getElementById('hsAside').getBoundingClientRect(), r = c.querySelector('.hs-brano-head').getBoundingClientRect();
  return r.top >= a.top - 1 && r.bottom <= a.bottom + 1;
});

test('la Partitura segue il brano del cursore: vicini e lontani, stabile scrivendo, testo libero, selezioni', async ({ page }) => {
  const t = track(page);
  await cupolotta(page);
  // Qualche indicazione per allungare il pannello (le schede lontane escono dalla vista).
  for (const n of [0, 1, 2]) {
    await addCue(page, n);
    await form(page).locator('select[name=type]').selectOption('interpretazione');
    await form(page).locator('input[name=note]').fill(`Nota del brano ${'ABC'[n]}`);
    await save(page);
  }
  // Brano C, poi D (vicino): la scheda precedente si chiude, la nuova si apre ed è in vista.
  await clickBefore(page, 'Vedi quella finestrella');
  await expect(card(page, 2)).toHaveClass(/expanded/);
  await expect(card(page, 2)).toHaveClass(/current/);
  await clickBefore(page, 'A me piace immaginare');
  await expect(card(page, 3)).toHaveClass(/expanded/);
  await expect(card(page, 3)).toHaveClass(/current/);
  await expect(expanded(page)).toHaveCount(1);
  // Lontano: G, poi di nuovo A. Il pannello scorre quanto basta.
  await clickBefore(page, 'Adesso tocca a te');
  await expect(card(page, 6)).toHaveClass(/expanded/);
  expect(await cardInPanel(page, 6)).toBe(true);
  await clickBefore(page, 'Da quassù');
  await expect(card(page, 0)).toHaveClass(/expanded/);
  expect(await cardInPanel(page, 0)).toBe(true);
  // Scrivendo nello stesso brano il pannello resta fermo (nessuno scorrimento, nessun ridisegno della scheda).
  const top0 = await page.locator('#hsAside').evaluate(a => a.scrollTop);
  await page.keyboard.type(' Ciao!');
  await page.waitForTimeout(500);
  expect(await page.locator('#hsAside').evaluate(a => a.scrollTop)).toBe(top0);
  await expect(expanded(page)).toHaveCount(1);
  // Testo libero (il titolo): nessun brano è «corrente»; «+ Brano» è disponibile.
  await clickAfter(page, 'La Cupolotta');
  await expect(page.locator('.hs-brano.current')).toHaveCount(0);
  await expect(page.locator('.hs-mgroup.current')).toHaveCount(0);
  await expect(page.locator('#hsMarkBtn')).toBeEnabled();
  await expect(page.locator('#hsStartTarget')).toContainText('La Cupolotta');
  // Selezione che attraversa due brani (B → C): nessun cambio di scheda, la selezione resta.
  await clickBefore(page, 'Io sono la Cupolotta');
  await expect(card(page, 1)).toHaveClass(/expanded/);
  await dragSelect(page, 'Mi hanno costruita', 'si chiama oculo'.replace('si', 'Si'));
  await page.waitForTimeout(300);
  await expect(card(page, 1)).toHaveClass(/expanded/);
  await expect(expanded(page)).toHaveCount(1);
  const sel = await page.evaluate(() => getSelection().toString());
  expect(sel).toContain('Mi hanno costruita');
  expect(sel).toContain('Si chiama oculo');
  // Una selezione tutta dentro un altro brano lo rende corrente.
  await dragSelect(page, 'Quando suonano', 'le campane');
  await expect(card(page, 4)).toHaveClass(/expanded/);
  expect(await page.evaluate(() => getSelection().toString())).toBe('Quando suonano le campane');
  expect(t.errors).toEqual([]);
});

test('navigazione nei due sensi: scheda → testo, indicazione → testo, scorrere a mano non sposta l\'altro ambiente', async ({ page }) => {
  await cupolotta(page);
  await clickBefore(page, 'Da quassù');
  // Una nota sulla parte «mare Adriatico» del brano A.
  await addCue(page, 0);
  await form(page).locator('select[name=type]').selectOption('interpretazione');
  await form(page).locator('input[name=hs-scope][value=testo]').check();
  await form(page).locator('input[name=note]').fill('Lento e tranquillo');
  await pick(page, () => dragSelect(page, 'mare Adriatico', 'Gran Sasso'));
  await save(page);
  // Scorrere il pannello a mano non fa scorrere il foglio (e viceversa).
  const pageTop = () => page.locator('.paper-editor-input').evaluate(e => Math.round(e.getBoundingClientRect().top));
  const before = await pageTop();
  await page.locator('#hsAside').evaluate(a => { a.scrollTop = 400; });
  await page.waitForTimeout(300);
  expect(await pageTop()).toBe(before);
  const asideTop = await page.locator('#hsAside').evaluate(a => a.scrollTop);
  await page.mouse.move(500, 400);
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(400);
  expect(await page.locator('#hsAside').evaluate(a => a.scrollTop)).toBe(asideTop);
  // Dalla scheda al testo: aprire G porta in vista il suo testo; il cursore resta in A.
  await card(page, 6).locator('.hs-brano-sel').click();
  await expect(card(page, 6)).toHaveClass(/expanded/);
  await page.waitForTimeout(700);
  const g = await charRect(page, 'Adesso tocca a te', 0);
  expect(g.top).toBeGreaterThan(60);
  expect(g.bottom).toBeLessThan(page.viewportSize().height);
  expect(await page.evaluate(() => getSelection().anchorNode.textContent)).toContain('Da quassù');
  // Dall'indicazione al testo: la nota di A porta in vista «mare Adriatico» e il segno lampeggia.
  await card(page, 0).locator('.hs-brano-sel').click();
  await card(page, 0).locator('.hs-cue-body').first().click();
  await expect(page.locator('.hs-margin .hs-mspan.hs-m-flash').first()).toBeAttached();
  await page.waitForTimeout(700);
  const m = await charRect(page, 'mare Adriatico', 0);
  expect(m.top).toBeGreaterThan(60);
  expect(m.bottom).toBeLessThan(page.viewportSize().height);
});

test('modifica sospesa: cambio di brano, riquadro ambra, ripresa con tutti i campi, annulla, nessuna conferma automatica', async ({ page }) => {
  await cupolotta(page);
  await clickBefore(page, 'Vedi quella finestrella');
  // Modulo aperto e non modificato: cambiando brano si chiude, nessuna indicazione vuota.
  await addCue(page, 2);
  await clickBefore(page, 'A me piace immaginare');
  await expect(form(page)).toHaveCount(0);
  await expect(page.locator('#hsPending')).toHaveCount(0);
  expect(await cues(page)).toEqual([]);
  // Effetto in un punto del brano C, con suono e «lascia spazio»: tutti i campi compilati.
  await clickBefore(page, 'Vedi quella finestrella');
  await addCue(page, 2);
  await form(page).locator('input[name=note]').fill('Suono celestiale, molto leggero, tipo trombe che squillano trionfanti');
  await form(page).locator('input[name=hs-position][value=punto]').check();
  await pick(page, () => clickBefore(page, 'così, anche dentro'));
  await form(page).locator('select[name=sample]').selectOption('campana');
  await form(page).locator('input[name=hs-relation][value=spazio]').check();
  // Si passa al brano E: niente domande, il modulo è sospeso, il pannello segue.
  await clickBefore(page, 'Quando suonano');
  await expect(page.locator('#hsFormGuard')).toHaveCount(0);
  await expect(page.locator('#hsDraftDlg')).toHaveCount(0);
  const box = page.locator('#hsPending');
  await expect(box).toContainText('Modifica in sospeso · Brano C');
  await expect(box).toContainText('Effetto: Suono celestiale');
  await expect(card(page, 4)).toHaveClass(/expanded/);
  await expect(card(page, 2).locator('.hs-pending-tag')).toBeVisible();
  await expect(form(page)).toHaveCount(0);
  // Colore: ambra tenue (non rosso d'errore); il brano corrente resta azzurro petrolio.
  const bg = await box.evaluate(e => getComputedStyle(e).backgroundColor);
  expect(bg).toBe('rgb(255, 246, 224)');
  // Il riquadro resta visibile scorrendo il pannello.
  await page.locator('#hsAside').evaluate(a => { a.scrollTop = a.scrollHeight; });
  await page.waitForTimeout(200);
  await expect(box).toBeInViewport();
  // Nel frattempo si scrive nel brano E e si cambia brano ancora: la bozza resta.
  await page.keyboard.type('Din don! ');
  await clickBefore(page, 'Una volta è arrivato');
  await expect(box).toContainText('Brano C');
  expect(await cues(page)).toEqual([]);
  // «Riprendi»: il modulo torna con tutti i valori, nulla è confermato.
  await page.locator('#hsPendingResume').click();
  await expect(box).toHaveCount(0);
  await expect(card(page, 2)).toHaveClass(/expanded/);
  expect(await page.locator('.hs-brano.expanded .hs-brano-head').evaluate(h => { const a = document.getElementById('hsAside').getBoundingClientRect(), r = h.getBoundingClientRect(); return r.top >= a.top && r.bottom <= a.bottom; })).toBe(true);
  await expect(form(page).locator('input[name=note]')).toHaveValue('Suono celestiale, molto leggero, tipo trombe che squillano trionfanti');
  await expect(form(page).locator('input[name=hs-position][value=punto]')).toBeChecked();
  await expect(form(page).locator('select[name=sample]')).toHaveValue('campana');
  await expect(form(page).locator('input[name=hs-relation][value=spazio]')).toBeChecked();
  await expect(page.locator('#hsPickNow')).toContainText('la luce: ‸ così, anche');
  expect(await cues(page)).toEqual([]);
  await save(page);
  const saved = await cues(page);
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ type: 'effetto', position: 'punto', sample: 'campana', relation: 'spazio', note: 'Suono celestiale, molto leggero, tipo trombe che squillano trionfanti' });
  // Identità: la bozza è legata all'identificativo dell'indicazione e del brano, non alla lettera.
  const st = await studioState(page);
  const branoC = st.brani[2].id;
  expect(saved[0].brano).toBe(branoC);
  // Modifica di un'indicazione esistente, sospesa e poi annullata: il progetto non cambia.
  await card(page, 2).locator('.hs-cue button[title=Modifica]').click();
  await form(page).locator('input[name=note]').fill('Cambiata ma annullata');
  await clickBefore(page, 'Adesso tocca a te');
  await expect(box).toContainText('Effetto: Cambiata ma annullata');
  await expect(card(page, 2).locator('.hs-cue-pending')).toHaveCount(0); // scheda C chiusa
  await card(page, 2).locator('.hs-brano-sel').click();
  await expect(card(page, 2).locator('.hs-cue-pending')).toContainText('modifica in sospeso');
  await page.locator('#hsPendingDiscard').click();
  await expect(box).toHaveCount(0);
  expect((await cues(page))[0].note).toBe('Suono celestiale, molto leggero, tipo trombe che squillano trionfanti');
});

test('decisioni solo per le operazioni incompatibili: nuova indicazione, cambio di ambiente e di documento, rimozione del brano', async ({ page }) => {
  const t = track(page);
  await cupolotta(page);
  const docId = () => page.evaluate(() => window.HSW.core.docs.currentId);
  const cupola = await docId();
  // Un secondo documento, poi di nuovo la Cupolotta.
  await page.locator('#hswBrand').click();
  await page.locator('#newDocSidebarBtn').click();
  await page.locator('#hswBrand').click();
  await expect(editor(page)).toHaveText('');
  const other = await docId();
  await selectDoc(page, cupola);
  await expect(page.locator('.hs-brano')).toHaveCount(7);
  const draft = async n => {
    await clickBefore(page, 'Io sono la Cupolotta');
    await addCue(page, 1);
    await form(page).locator('select[name=type]').selectOption('interpretazione');
    await form(page).locator('input[name=note]').fill(n);
    await clickBefore(page, 'Quando suonano'); // sospesa
    await expect(page.locator('#hsPending')).toContainText(n);
  };
  // Passare a Registrazione: si chiede. «Annulla» resta in Scrittura con la bozza.
  await draft('Con un po\' di nostalgia');
  await page.locator('#hsNav [data-view=registrazione]').click();
  await expect(page.locator('#hsDraftDlg')).toBeVisible();
  await expect(page.locator('#hsDraftDlg')).toContainText('Prima di passare a Registrazione');
  await page.locator('#hsDraftCancel').click();
  await expect(page.locator('#hsNav [data-view=scrittura]')).toHaveClass(/active/);
  await expect(page.locator('#hsPending')).toContainText('nostalgia');
  // «Salva e continua»: l'indicazione resta nel brano B, poi si passa a Registrazione.
  await page.locator('#hsNav [data-view=registrazione]').click();
  await page.locator('#hsDraftSave').click();
  await expect(page.locator('#hsNav [data-view=registrazione]')).toHaveClass(/active/);
  expect((await cues(page)).map(c => c.note)).toEqual(['Con un po\' di nostalgia']);
  await view(page, 'scrittura');
  // Cambio di documento: si chiede prima; «Annulla» non cambia documento.
  await draft('Bozza da scartare');
  await selectDoc(page, other);
  await expect(page.locator('#hsDraftDlg')).toContainText('cambiare documento');
  await page.locator('#hsDraftCancel').click();
  expect(await docId()).toBe(cupola);
  await expect(page.locator('#hsPending')).toBeVisible();
  // «Scarta e continua»: si cambia documento, nulla viene creato.
  await selectDoc(page, other);
  await page.locator('#hsDraftDiscard').click();
  await expect(editor(page)).toHaveText('');
  expect(await docId()).toBe(other);
  await selectDoc(page, cupola);
  await expect(page.locator('.hs-brano')).toHaveCount(7);
  await expect(page.locator('#hsPending')).toHaveCount(0);
  expect((await cues(page)).map(c => c.note)).toEqual(['Con un po\' di nostalgia']);
  // Rimozione del brano interessato: prima la decisione.
  await draft('Bozza del brano B');
  await card(page, 1).locator('.hs-brano-menu-btn').click();
  await page.locator('#hsBranoMenu [data-brano-op=remove]').click();
  await expect(page.locator('#hsDraftDlg')).toContainText('rimuovere il brano B');
  await page.locator('#hsDraftDiscard').click();
  await expect(page.locator('#hsRemoveDlg')).toBeVisible(); // il brano ha un'indicazione: si sceglie dove va
  await page.locator('#hsRemoveDlg button', { hasText: 'Annulla' }).click();
  // Nuova indicazione mentre una è sospesa: la domanda è nel riquadro.
  await draft('Ancora una bozza');
  await card(page, 4).locator('[data-add-cue]').click();
  await expect(page.locator('#hsPending')).toContainText('Non è salvata');
  await page.locator('#hsPendingResume').click();
  await expect(form(page).locator('input[name=note]')).toHaveValue('Ancora una bozza');
  await form(page).locator('button', { hasText: 'Annulla' }).click();
  expect(t.errors).toEqual([]);
});

test('scelta del punto: cliccare e selezionare nel foglio non sospende il modulo; testo cambiato durante la sospensione', async ({ page }) => {
  await cupolotta(page);
  await clickBefore(page, 'Da quassù');
  // Enfasi: durante la scelta si clicca in un altro brano (fuori: la conferma non è disponibile) e poi nella parola giusta.
  await addCue(page, 0);
  await form(page).locator('select[name=type]').selectOption('interpretazione');
  await form(page).locator('input[name=hs-scope][value=enfasi]').check();
  await page.locator('#hsPickBtn').click();
  await clickBefore(page, 'Quando suonano');
  await expect(page.locator('#hsPickNow')).toContainText('esce dal brano A');
  await expect(page.locator('#hsPending')).toHaveCount(0);
  await expect(card(page, 0)).toHaveClass(/expanded/);
  await expect(form(page)).toBeVisible();
  const r = await charRect(page, ' tu ', 2);
  await page.mouse.click(r.left + 1, r.y);
  await page.waitForTimeout(300);
  await expect(page.locator('#hsPickOk')).toBeEnabled();
  // Esc annulla la scelta (non il modulo); poi si sceglie e si conferma.
  await page.keyboard.press('Escape');
  await expect(page.locator('.hs-pick.active')).toHaveCount(0);
  await expect(form(page)).toBeVisible();
  await pick(page, async () => { const q = await charRect(page, ' tu ', 2); await page.mouse.click(q.left + 1, q.y); });
  // Fuori dalla scelta torna il comportamento ordinario: cambiando brano il modulo si sospende.
  await clickBefore(page, 'Io sono la Cupolotta');
  await expect(page.locator('#hsPending')).toContainText('Enfasi');
  // Mentre è sospesa si cancella la parola «tu» nel brano A: salvare è rifiutato, il riferimento non viene riassegnato.
  await clickAfter(page, 'anche tu');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.waitForTimeout(400);
  await card(page, 3).locator('[data-add-cue]').click();
  await page.locator('#hsPendingSave').click();
  await expect(page.locator('#hsPending')).toHaveCount(0); // ripresa per scegliere di nuovo
  await expect(form(page)).toBeVisible();
  await expect(page.locator('#notifications .notification').filter({ hasText: 'sceglilo di nuovo' }).first()).toBeVisible();
  expect(await cues(page)).toEqual([]);
});

test('dopo il caricamento: aprire un modulo in un altro brano non lo sospende (il cursore non si è mosso)', async ({ page }) => {
  await openApp(page);
  await openDemo(page); // il cursore resta nel brano C
  await page.locator('.hs-brano').nth(0).locator('[data-add-cue]').click();
  await page.locator('.hs-cue-form select[name=type]').selectOption('interpretazione');
  await page.locator('.hs-cue-form input[name=note]').fill('Più lento');
  await page.waitForTimeout(400);
  await expect(page.locator('#hsPending')).toHaveCount(0);
  await expect(page.locator('.hs-cue-form')).toBeVisible();
  // Uno spostamento reale del cursore in un altro brano, invece, sospende.
  await clickBefore(page, 'Nessuno poteva immaginare');
  await expect(page.locator('#hsPending')).toContainText('Brano A');
});

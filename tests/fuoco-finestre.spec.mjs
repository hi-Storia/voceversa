// Aperta una finestra, i tasti sono suoi da subito (29/12/2026). Il fuoco vi entrava dopo 20-60 ms: quello che si premeva intanto agiva su ciò
// che sta dietro. E le finestre della base compaiono in dissolvenza: finché non parte sono nascoste e non possono riceverlo. A computer
// occupato i 60 ms scadevano prima, e il fuoco non vi entrava più: Tab e Invio restavano al pulsante che le aveva aperte.
// (Chi riportava il fuoco sul foglio, con una finestra già aperta: focus-race. La domanda che compare da sola aprendo un progetto: biblioteca.)
import { test, expect } from '@playwright/test';
import { openApp } from './helpers.mjs';
import { demoWithVoices, view } from './studio-helpers.mjs';
import { addCue, form } from './cupolotta.mjs';

test.describe.configure({ timeout: 90_000 });

/** Il fuoco sulla voce di un menu, aperto dal suo pulsante con la tastiera. */
const item = (button, sel) => async page => {
  await page.locator(button).focus();
  await page.keyboard.press('Enter');
  await page.locator(sel).focus();
};
const data = item('#hswMenuBtn', '#hswMenuData');
/** Ogni finestra: come si arriva al comando che la apre, qual è, e il suo secondo comando (se il primo non è l'ultimo). */
const WRITING = {
  Guida: [item('#hswMenuBtn', '#hswMenuHelp'), 'helpModal'],
  'I tuoi dati': [data, 'hswPrivacyModal', '#hswProjectBtn'],
  // Una finestra che ne apre un'altra: si chiude la prima, e il fuoco non deve tornare al pulsante da cui si era partiti.
  'Elimina i documenti da questo browser': [async page => { await data(page); await page.keyboard.press('Enter'); await page.locator('#hswClearBtn').focus(); }, 'confirmModal', '#confirmCancel'],
  Impostazioni: [item('#hswMenuBtn', '#hswMenuSettings'), 'settingsPanel', '#hswLanguage'],
  tabella: [page => page.locator('#fmtTable').focus(), 'tableModal', '#tableCancelBtn2'],
  'Rimuovi il brano': [item('.hs-brano:nth-of-type(2) .hs-brano-menu-btn', '#hsBranoMenu [data-brano-op=remove]'), 'hsRemoveDlg'],
  'Svuota la Partitura': [page => page.locator('#hsClearScore').focus(), 'hsClearDlg'],
  'Modifica non salvata': [async page => {
    await addCue(page, 0);
    await form(page).locator('input[name=note]').fill('Con calma');
    await page.locator('#hsNav [data-view=montaggio]').focus();
  }, 'hsDraftDlg']
};
const MONTAGE = {
  audio: [page => page.locator('#hsExportAudio').focus(), 'hsExport', '#hsExpTitle'],
  Crediti: [async page => { await page.locator('#hsTabComp').click(); await page.locator('#hsCreditsBtn').focus(); }, 'hsCredits', '#hsCreditsDownload'],
  Biblioteca: [page => page.locator('#hsAddSound').focus(), 'hsLibrary', '#hsLibrary .hs-lib-type'],
  'Buttare via la bozza?': [async page => {
    await page.locator('#hsDiaryBtn').click();
    await page.locator('#hsDyText').fill('Prima traccia');
    await page.locator('#hsDySave').click();
    await page.locator('#hsDyNew').click();
    await page.locator('#hsDyText').fill('Una bozza');
    await page.locator('#hsDyCancel').focus();
  }, 'hsAsk']
};

/** Nel browser: a chi arriva ogni tasto; e, come a computer occupato, 150 ms in cui la finestra è già aperta ma non si vede ancora. */
const SLOW = () => {
  addEventListener('keydown', e => { window.__got = (e.target.closest('.modal.open, .settings-panel.open') || { id: 'ciò che sta dietro' }).id; }, true);
  addEventListener('click', () => {
    if (!window.__slow) return;
    window.__slow = false;
    for (const t = performance.now(); performance.now() - t < 150;);
  });
};

// Con le animazioni ridotte ogni transizione durava 0,01 ms invece di niente: bastava a tenere nascosti ancora un istante tutti i comandi.
for (const [where, windows, reducedMotion] of [['scrittura', WRITING], ['montaggio', MONTAGE], ['scrittura', WRITING, 'reduce']]) {
  test(`appena aperta una finestra i tasti sono suoi, anche a computer occupato: ${where}${reducedMotion ? ', con le animazioni ridotte' : ''}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await page.addInitScript(SLOW);
    await openApp(page);
    await demoWithVoices(page);
    await view(page, where);
    for (const [name, [reach, id, second]] of Object.entries(windows)) await test.step(name, async () => {
      await reach(page);
      await page.evaluate(() => { window.__slow = true; });
      await Promise.all([page.keyboard.press('Enter'), page.keyboard.press('Tab')]); // Tab, mentre la pagina è ferma
      expect(await page.evaluate(() => window.__got), name).toBe(id);
      if (second) await expect(page.locator(second), name).toBeFocused();
      const box = page.locator(`#${id}.open`);
      await expect(box, `${name}: quell’unico Invio apre, non decide`).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(box, name).toHaveCount(0);
      if (id === 'confirmModal') await expect(page.locator('#hswMenuBtn')).toBeFocused(); // chiusa anche la seconda, si riparte da lì
    });
  });
}

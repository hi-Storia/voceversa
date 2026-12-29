// Riaperta la pagina si annulla anche la prima modifica al testo (29/12/2026). La base legge i documenti salvati ma lasciava vuota la storia di
// Annulla: il primo testo che vi entrava era quello già cambiato. Chi per sbaglio cancellava tutto non lo riaveva più, perché il foglio vuoto si
// era già salvato, e brani, indicazioni e appunti restavano senza le loro parole.
// Gesti reali; il modello si legge solo per verificare. Lo stesso prima che arrivi il progetto è in prima-del-progetto.spec.mjs.
import { test, expect } from '@playwright/test';
import { openApp, newDoc, setContent, editor, projectLoaded, currentStored, selectDocByTitle } from './helpers.mjs';
import { openDemo } from './studio-helpers.mjs';
import { clickAfter, dragSelect } from './cupolotta.mjs';

test.describe.configure({ timeout: 90_000 });

async function reopen(page) {
  await expect(page.locator('#saveStatus')).toHaveAttribute('data-state', 'saved');
  await page.reload();
  await expect(page.locator('.app-container.visible')).toBeVisible();
  await projectLoaded(page);
}
async function deleteAll(page) {
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await expect(editor(page)).toHaveText('');
}

test('il testo cancellato appena riaperta la pagina torna con Annulla, e resta salvato', async ({ page }) => {
  const sheet = async () => { const html = await editor(page).innerHTML(); expect((await currentStored(page)).content, 'il testo salvato è quello del foglio').toBe(html); return html; };
  await openApp(page);
  await newDoc(page);
  await page.locator('#hswTitle').fill('Il racconto di ieri');
  await setContent(page, '<p>La volpe corre nel bosco.</p><p>Il lupo <strong>dorme</strong> nella tana.</p>');
  await newDoc(page);
  await setContent(page, '<p>Un altro testo.</p>');
  await selectDocByTitle(page, 'Il racconto'); // il documento che si riapre non è il primo dell'elenco
  const before = await sheet();
  for (const [undo, redo] of [
    [() => page.keyboard.press('Control+z'), () => page.keyboard.press('Control+y')],
    [() => page.locator('#undoBtn').click(), () => page.locator('#redoBtn').click()]
  ]) {
    await reopen(page);
    await clickAfter(page, 'La volpe');
    for (const press of [undo, redo]) await press(); // non c'è ancora niente da annullare né da ripetere
    expect(await sheet()).toBe(before);
    await deleteAll(page);
    await undo();
    expect(await sheet()).toBe(before);
    await redo();
    await expect(editor(page)).toHaveText('');
    for (const press of [undo, undo]) await press(); // più indietro del testo aperto non si va
    expect(await sheet()).toBe(before);
  }
  // Una lettera sola: si annulla, e si continua a scrivere dov'era.
  await reopen(page);
  await clickAfter(page, 'La volpe');
  await page.keyboard.type('!');
  await page.keyboard.press('Control+z');
  await page.keyboard.type(' rossa');
  await expect(editor(page)).toHaveText('La volpe rossa corre nel bosco.Il lupo dorme nella tana.');
});

test('riaperto un progetto, la prima modifica si annulla e brani, indicazioni e appunti sono dov\'erano', async ({ page }) => {
  const project = () => page.evaluate(() => {
    const { core, studioApi: { state: S, resolve } } = window.HSW, at = {};
    resolve();
    for (const [id, a] of Object.entries(S.project.anchors)) at[id] = [a.kind || 'brano', a.s, a.e];
    return { html: core.editorEl.innerHTML, at, orphans: S.resolved.orphans, lost: [...S.project.cues, ...S.project.notes].filter(x => x.anchorLost).length };
  });
  await openApp(page);
  await openDemo(page);
  await page.locator('#hsAside [role=tab]', { hasText: 'Appunti' }).click();
  await dragSelect(page, 'Era una', 'tante altre');
  await page.locator('#hsNoteNewBtn').click();
  await page.locator('#hsNotes textarea').first().fill('Sul primo rigo');
  await page.locator('#hsNotes button', { hasText: 'Salva' }).first().click();
  await expect(page.locator('.hs-note[data-note]')).toHaveCount(1);
  const before = await project(), kinds = Object.values(before.at).map(a => a[0]);
  expect(['brano', 'point', 'span', 'note'].filter(k => !kinds.includes(k)), 'ogni tipo di riferimento è rappresentato').toEqual([]);
  for (const [what, change] of [
    ['tutto cancellato', () => deleteAll(page)],
    ['tutto sostituito', async () => { await page.keyboard.press('Control+a'); await page.keyboard.type('Z'); }],
    ['una parte cancellata', async () => { await dragSelect(page, 'senza fretta', 'dodici anni'); await page.keyboard.press('Delete'); }],
    ['un nuovo paragrafo', () => page.keyboard.press('Enter')],
    ['un titolo', () => page.keyboard.press('Control+Alt+2')]
  ]) {
    await reopen(page);
    await clickAfter(page, 'come tante altre');
    await change();
    expect((await project()).html, what).not.toBe(before.html);
    await page.keyboard.press('Control+z');
    expect([what, await project()]).toEqual([what, before]);
  }
  await reopen(page);
  expect(await project()).toEqual(before);
});

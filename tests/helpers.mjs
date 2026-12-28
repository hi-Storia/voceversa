import { expect } from '@playwright/test';
import fs from 'node:fs';

export const isUpstream = testInfo => testInfo.project.name === 'upstream';

/** Documento di prova con tutte le formattazioni gestite dall'editor. */
export const PNG_4x4 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
export const RICH_HTML =
  '<h1>Titolo prova</h1>' +
  '<p>Un paragrafo con <b>grassetto</b>, <i>corsivo</i>, <u>sottolineato</u> e <s>barrato</s>. Perché la città è là.</p>' +
  '<h2>Sezione due</h2>' +
  '<ul><li>Primo punto</li><li>Secondo punto</li></ul>' +
  '<ol><li>Passo uno</li><li>Passo due</li></ol>' +
  '<blockquote>Una citazione importante</blockquote>' +
  '<p style="text-align: center;">Testo centrato</p>' +
  '<table style="border-collapse:collapse;width:100%;"><tbody><tr><td>A1</td><td>B1</td></tr><tr><td>A2</td><td>B2</td></tr></tbody></table>' +
  '<p>Un <a href="https://www.hi-storia.it/">collegamento</a> e un\'immagine:</p>' +
  `<p><img src="${PNG_4x4}" alt="quadratino"></p>`;

/** Raccoglie errori di console, eccezioni e richieste verso host esterni. */
export function track(page) {
  const out = { errors: [], external: [], requests: [], csp: [] };
  page.on('console', m => { if (m.type() === 'error') out.errors.push(m.text()); });
  page.on('pageerror', e => out.errors.push('pageerror: ' + e.message));
  page.on('request', r => {
    out.requests.push(r);
    const u = new URL(r.url());
    if (!['localhost', '127.0.0.1'].includes(u.hostname) && !/^(data|blob):/.test(r.url())) out.external.push(r.url());
  });
  return out;
}

export async function openApp(page, path = './') {
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
  });
  await page.goto(path);
  await expect(page.locator('.app-container.visible')).toBeVisible();
  await expect(page.locator('.paper-editor-input')).toBeVisible();
  await page.waitForTimeout(400); // primo focus programmato dal core (700 ms dal boot)
  if (await isEdition(page)) await projectLoaded(page);
}

/**
 * Studio ha caricato il progetto del documento aperto (solo nella build). Titolo e testo cambiano
 * subito, il progetto arriva dall'archivio del browser poco dopo: chi lo legge, o usa i comandi di
 * Studio, appena vede il titolo può trovare quello di prima, o nessuno. Da usare dopo aver aperto,
 * cambiato o ricaricato un documento; se il progetto c'è già, non aspetta.
 */
export const projectLoaded = page => page.waitForFunction(() => {
  const { core, studioApi } = window.HSW || {}, S = studioApi && studioApi.state, id = core && core.docs.currentId;
  return !!(S && S.project) && !S.adopting && S.project.docId === id && S.track.docId === id;
}, null, { timeout: 7000 });

export const editor = page => page.locator('.paper-editor-input');

/** true nella build Hi-Storia (barra in tre gruppi), false sull'originale. */
export const isEdition = page => page.locator('#hswBrand').count().then(n => n > 0);

/**
 * Nuovo documento. Sull'originale con il pulsante della barra; nella build
 * dall'elenco dei documenti (aperto con il logo e poi richiuso).
 */
export async function newDoc(page) {
  if (await isEdition(page)) {
    const wasOpen = await page.locator('#hswBrand').getAttribute('aria-expanded') === 'true';
    if (!wasOpen) await page.locator('#hswBrand').click();
    await page.locator('#newDocSidebarBtn').click();
    if (!wasOpen) await page.locator('#hswBrand').click();
    await projectLoaded(page);
    // Chiudendosi il pannello sposta il foglio. Se è ancora in movimento, al terzo tentativo Playwright lo fa scorrere per il
    // clic, e le prime righe restano sotto la barra degli strumenti: i clic seguenti premerebbero i suoi pulsanti.
    await page.evaluate(() => Promise.all([...document.querySelectorAll('.side-panel')].flatMap(p => p.getAnimations()).map(a => a.finished.catch(() => {}))));
  } else await page.locator('#newDocBtn').click();
  await expect(editor(page)).toHaveText('');
  await editor(page).click();
}

/** Passa a un altro documento: schede sull'originale, selettore nella build. */
export async function selectDoc(page, id) {
  if (await isEdition(page)) {
    await page.locator('#hswDocSel').click();
    await page.locator(`#hswDocMenu [data-doc="${id}"]`).click();
    await projectLoaded(page);
  } else await page.locator(`.doc-tab[data-id="${id}"]`).click();
}

/**
 * Elimina dall'elenco il documento il cui titolo contiene il testo dato (solo nella build). Non aspetta il
 * progetto di quello che compare: chi elimina il documento aperto può agire subito.
 */
export async function deleteDoc(page, title) {
  const brand = page.locator('#hswBrand'), wasOpen = await brand.getAttribute('aria-expanded') === 'true';
  if (!wasOpen) await brand.click();
  const items = page.locator('#docList .doc-item'), n = await items.count(), item = items.filter({ hasText: title }).first();
  await item.hover();
  await item.locator('[data-hsw-upstream-title="Delete"]').click();
  await page.locator('#confirmOk').click();
  await expect(items).toHaveCount(Math.max(1, n - 1)); // eliminato l'ultimo, se ne crea uno vuoto
  if (wasOpen) return;
  await brand.click();
  // Finché l'elenco si chiude il foglio scorre di lato: un clic nel testo cadrebbe qualche lettera più in là.
  await page.evaluate(() => Promise.allSettled(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished)));
}

/** «Elimina i documenti da questo browser», dal pannello «I tuoi dati» (solo nella build). */
export async function deleteAll(page) {
  await page.locator('#hswPrivacyBtn').click();
  await page.locator('#hswClearBtn').click();
  await page.locator('#confirmOk').click();
}

/** Tiene tutti gli avvisi comparsi nella pagina: spariscono da soli, e contarli dopo non dice se ci sono stati. */
export const recordNotices = page => page.addInitScript(() => {
  window.__notices = [];
  new MutationObserver(all => { for (const n of all.flatMap(m => [...m.addedNodes])) if (n.classList && n.classList.contains('notification')) window.__notices.push(n); }).observe(document, { childList: true, subtree: true });
});
/** Gli avvisi comparsi da quando la pagina è aperta: 'warning Testo…', nell'ordine. */
export const notices = page => page.evaluate(() => window.__notices.map(n => `${[...n.classList].find(c => ['success', 'info', 'warning', 'error'].includes(c))} ${n.textContent.replace(/\s+/g, ' ').trim()}`));

/** Apre il menu (build) o la finestra (originale) di esportazione. */
export async function openExport(page) {
  if (await isEdition(page)) {
    await page.locator('#hswExportBtn').click();
    await expect(page.locator('#hswExportMenu')).toBeVisible();
  } else {
    await page.locator('#exportBtn').click();
    await expect(page.locator('#exportModal')).toHaveClass(/open/);
  }
}

/** Inserisce HTML come farebbe l'utente (incolla), passando dal flusso di input del core. */
export async function setContent(page, html) {
  await page.evaluate(h => {
    const el = document.querySelector('.paper-editor-input');
    el.focus();
    el.innerHTML = h;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, html);
  await page.waitForTimeout(150);
}

export async function storedDocs(page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('tw-docs') || '{"docs":[]}'));
}

export async function currentStored(page) {
  const d = await storedDocs(page);
  return d.docs.find(x => x.id === d.currentId);
}

/** Un clic del mouse dov'è il pulsante, acceso o spento che sia, appena nessun avviso lo copre. */
export async function press(page, button) {
  await button.scrollIntoViewIfNeeded();
  await expect.poll(() => button.evaluate(b => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }), { timeout: 15_000 }).toBe(true);
  const r = await button.boundingBox();
  await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
}

/** Esegue l'azione e restituisce { name, path, buffer } del file scaricato. */
export async function download(page, action) {
  const [dl] = await Promise.all([page.waitForEvent('download'), action()]);
  const p = await dl.path();
  return { name: dl.suggestedFilename(), path: p, buffer: fs.readFileSync(p) };
}

export async function exportAs(page, buttonId) {
  await openExport(page);
  if (await isEdition(page)) return download(page, () => page.locator(`#hswExportMenu [data-export="${buttonId}"]`).click());
  return download(page, () => page.locator('#' + buttonId).click());
}

export async function openSettings(page) {
  if (await isEdition(page)) { await page.locator('#hswMenuBtn').click(); await page.locator('#hswMenuSettings').click(); }
  else await page.locator('#settingsBtn').click();
  await expect(page.locator('#settingsPanel')).toHaveClass(/open/);
}

/** Passa al documento il cui titolo contiene il testo dato (selettore della barra). */
export async function selectDocByTitle(page, text) {
  await page.locator('#hswDocSel').click();
  await page.locator('#hswDocMenu [data-doc]', { hasText: text }).first().click();
  await projectLoaded(page);
}

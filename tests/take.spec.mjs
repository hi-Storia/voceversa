// Registrazione, «Tutto in vista» (30/12/2026): come si registra si sceglie accanto a «Registra», e le take stanno sotto il loro
// brano, nell'elenco. Qui: che cosa si vede nelle finestre di ogni misura, l'ascolto di una take, il suo menu, il suo nome, e che
// nessun clic vada perso o finisca su altro. Con il microfono: take-mic.spec.mjs. Le voci sono toni: il suono è quello di
// Chromium senza una scheda audio; se si sente davvero, e da dove, qui non si può provare.
import { test, expect } from '@playwright/test';
import { openApp, download } from './helpers.mjs';
import { openDemo, view, studioState, importVoice, takeRow, takeItem, renameTake } from './studio-helpers.mjs';
import { toneWav } from './audio-fixtures.mjs';
import { faint, theme } from './contrasto.mjs';

const takes = page => page.locator('.hs-take');
const brano = (page, n) => page.locator('.hs-rec-item').nth(n);
const play = take => take.locator('.hs-take-play');
const seek = take => take.locator('.hs-take-seek');
const main = page => page.locator('#hsPlayLast');
const project = async page => (await studioState(page)).project;
const nowhere = page => page.locator('.hs-rec-side h2').click(); // un punto vuoto
const errors = new WeakMap();

/** L'esempio in Registrazione; names: le take del brano A (sec secondi l'una), la prima in uso. */
async function start(page, names = [], sec = 1) {
  errors.set(page, []);
  page.on('pageerror', e => errors.get(page).push(e.message));
  await page.addInitScript(() => { const all = window.__voices = new Set(), { play } = HTMLMediaElement.prototype; HTMLMediaElement.prototype.play = function () { all.add(this); return play.call(this); }; });
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  for (const [i, name] of names.entries()) await importVoice(page, 0, 300 + 60 * i, sec, name + '.wav');
  await page.locator('#hsRecord').evaluate(e => { e.scrollTop = 0; });
}
test.afterEach(({ page }) => { expect(errors.get(page) || []).toEqual([]); });

/** Che cosa si ascolta: di quale take, se suona, a che punto. */
const heard = page => page.evaluate(() => { const S = window.HSW.studioApi.state, c = S.takeAudio; return !c ? null : [S.project.takes.find(t => t.id === c.take).name, !c.el.paused, +c.el.currentTime.toFixed(1)]; });
const plays = (page, name) => expect.poll(async () => { const h = await heard(page); return h && h[1] && h[2] > 0 ? h[0] : null; }).toBe(name);
const silent = page => expect.poll(async () => { const h = await heard(page); return !!h && h[1]; }).toBe(false);
/** Quante voci suonano davvero: la pagina ne conosce una sola, qui si contano tutte quelle partite. */
const voices = page => page.evaluate(() => [...window.__voices].filter(e => !e.paused && !e.ended).length);
/** Il punto a cui è l'ascolto, in secondi. */
const at = async page => (await heard(page))[2];

/** Si vede per intero, e nulla lo copre? */
const seen = locator => locator.evaluate(e => {
  const r = e.getBoundingClientRect();
  if (!(r.width > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth)) return false;
  return [[0.5, 0.5], [0.12, 0.5], [0.88, 0.5]].every(([x, y]) => { const t = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y); return t === e || e.contains(t); });
});
const box = locator => locator.evaluate(e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); });
const boxes = locator => locator.evaluateAll(all => all.map(e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); }));
/** La finestra cambia misura, e le transizioni finiscono. */
async function resize(page, width, height) {
  await page.setViewportSize({ width, height });
  await page.evaluate(() => new Promise(go => requestAnimationFrame(() => requestAnimationFrame(go))));
  await page.evaluate(() => Promise.all(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished.catch(() => {}))));
}

const HOW = { conto: '.hs-rec-opt:has(#hsCountdown)', seguito: '.hs-rec-opt:has(#hsConsecutive)', importa: '#hsImportBtn' };
const BAR = '#hsRecConsole', RECORD = '#hsRecBtn';

test('come si registra si sceglie accanto a «Registra», in ogni finestra: niente fuori, niente tagliato', async ({ page }) => {
  await start(page, ['prima', 'seconda']);
  // Il primo brano ha note a margine, e la barra è più larga; dall'ultimo si va al Montaggio, e il pulsante è più lungo.
  // Dopo le misure: con quali brani tutto sta su una riga.
  const check = async (width, height, single = [0, 2], more = '') => {
    await resize(page, width, height);
    for (const n of [0, 2]) {
      await brano(page, n).click();
      const where = `${width}×${height}${more}, brano ${n + 1}`, bar = await box(page.locator('.hs-console-row'));
      if (width <= 900) await page.locator(BAR).evaluate(e => e.scrollIntoView({ block: 'end' }));
      for (const [name, sel] of Object.entries({ ...HOW, avanti: '#hsNextBrano', registra: RECORD })) {
        expect(await seen(page.locator(sel)), `${name}, ${where}`).toBe(true);
        const [left, , w] = await box(page.locator(sel));
        expect(left >= bar[0] - 1 && left + w <= bar[0] + bar[2] + 1, `${name} dentro la barra, ${where}`).toBe(true);
      }
      const cut = await page.locator('.hs-rec-tools').evaluate(e => [e, ...e.children].filter(x => x.scrollWidth > x.clientWidth + 1).map(x => x.textContent));
      expect(cut, where).toEqual([]);
      await expect(page.locator('.hs-meter-wrap')).toBeHidden(); // a microfono chiuso il livello non avrebbe nulla da dire
      if (single.includes(n)) expect(bar[3], where).toBe(44); // quanto è alto «Registra»
    }
  };
  for (const size of [[1920, 1080], [1536, 730], [1366, 768], [1366, 641], [1280, 593], [1024, 600], [960, 700, [0]], [901, 700, [0]], [900, 1100], [768, 954]]) await check(...size);
  await page.locator('#hsDiaryBtn').click(); // il Diario accanto toglie posto alla barra
  for (const size of [[1536, 730], [1366, 768, [0]], [1280, 593, []], [1010, 700, []], [960, 700, []], [901, 700, []]]) await check(...size, ' con il Diario');
  await page.locator('#hsDiaryBtn').click();
  // Dove le parole si accorciano, il nome per i lettori di schermo resta.
  await page.setViewportSize({ width: 960, height: 700 });
  await brano(page, 0).click();
  for (const [role, name] of [['checkbox', '3, 2, 1'], ['checkbox', 'Di seguito'], ['button', 'Importa']]) await expect(page.getByRole(role, { name })).toBeVisible();
});

test('«Brani di seguito» lo si accende e lo si spegne senza che nulla si sposti; «Registra» dice come registrerà', async ({ page }) => {
  await start(page, ['prima', 'seconda']);
  const all = Object.values(HOW).concat(RECORD, BAR).join();
  for (const size of [[1366, 768], [1024, 600]]) {
    await resize(page, ...size);
    const still = await boxes(page.locator(all));
    await page.locator(HOW.seguito).click();
    await expect(page.locator('#hsConsecutive')).toBeChecked();
    await expect(page.locator(RECORD)).toContainText('Registra di seguito');
    await expect(page.locator('#hsRecStatus')).toHaveText('Mentre registri, → salva e passa al successivo.');
    expect(await boxes(page.locator(all))).toEqual(still);
    await page.locator(HOW.seguito).click();
    await expect(page.locator('#hsConsecutive')).not.toBeChecked();
    await expect(page.locator(RECORD)).not.toContainText('di seguito');
    await expect(page.locator('#hsRecStatus')).toHaveText('');
    expect(await boxes(page.locator(all))).toEqual(still);
  }
  // Con la tastiera si resta sulla casella; con il mouse no, e i tasti tornano alla pagina.
  await page.locator('#hsConsecutive').focus();
  await page.keyboard.press('Space');
  await expect(page.locator('#hsConsecutive')).toBeChecked();
  await expect(page.locator('#hsConsecutive')).toBeFocused();
  await page.locator(HOW.conto).click();
  await expect(page.locator('#hsCountdown')).toBeChecked();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#hsRecWhere')).toContainText('2/3');
  await page.reload();
  await view(page, 'registrazione');
  for (const id of ['#hsConsecutive', '#hsCountdown']) await expect(page.locator(id)).toBeChecked(); // restano nel browser
});

test('le take stanno sotto il loro brano, con il copione davanti; si ascoltano una alla volta, e nulla si sposta', async ({ page }) => {
  await start(page, ['prima', 'seconda', 'terza'], 6);
  await expect(page.locator('#hsRecList > li').first().locator('.hs-take')).toHaveCount(3);
  await expect(page.locator('.hs-rec-extra .hs-take')).toHaveCount(0);
  for (const name of ['prima', 'seconda', 'terza']) expect(await seen(play(takeRow(page, name))), name).toBe(true);
  expect(await seen(page.locator('.hs-reading .hsw-kicker'))).toBe(true);
  await expect(takeRow(page, 'prima')).toContainText('in uso');
  await expect(page.locator('.hs-take-used')).toHaveCount(1);

  const still = await boxes(page.locator('.hs-take, .hs-rec-item'));
  await play(takeRow(page, 'prima')).click();
  await plays(page, 'prima');
  await expect(seek(takeRow(page, 'prima'))).toBeVisible();
  await expect(main(page)).toContainText('Pausa');
  await play(takeRow(page, 'terza')).click(); // una alla volta
  await plays(page, 'terza');
  expect(await voices(page)).toBe(1);
  await expect(page.locator('.hs-take-seek:visible')).toHaveCount(1);
  await expect(page.locator('.hs-take.playing')).toHaveCount(1);
  expect(await boxes(page.locator('.hs-take, .hs-rec-item'))).toEqual(still);
  // Scegliere un'altra take non ferma ciò che si ascolta.
  await takeRow(page, 'seconda').getByText('seconda').click();
  await expect(takeRow(page, 'seconda')).toContainText('in uso');
  await plays(page, 'terza');
  expect(await boxes(page.locator('.hs-take, .hs-rec-item'))).toEqual(still);
  // Spazio, il pulsante della riga e quello della barra fanno la stessa cosa.
  await page.keyboard.press('Space');
  await silent(page);
  await expect(play(takeRow(page, 'terza'))).toHaveAttribute('title', 'Riprendi');
  await expect(main(page)).toContainText('Riprendi');
  const t = await at(page);
  await main(page).click();
  await plays(page, 'terza');
  expect(await at(page)).toBeGreaterThanOrEqual(t);
  await play(takeRow(page, 'terza')).click();
  await silent(page);
  // Cambiando brano si smette; tornando, Spazio fa partire l'ultima.
  await brano(page, 1).click();
  expect(await heard(page)).toBeNull();
  await brano(page, 0).click();
  await nowhere(page);
  await page.keyboard.press('Space');
  await plays(page, 'terza');
  expect((await project(page)).takes.map(x => x.name)).toEqual(['prima', 'seconda', 'terza']);
});

test('il punto dell’ascolto si sceglie trascinando o con la tastiera; alla fine si può riascoltare', async ({ page }) => {
  await start(page, ['prima', 'seconda'], 8);
  const first = takeRow(page, 'prima');
  await play(first).click();
  await plays(page, 'prima');
  const drag = async to => {
    const r = await seek(first).boundingBox(), y = r.y + r.height / 2, x = f => r.x + 8 + (r.width - 16) * f;
    await page.mouse.move(x(Math.min(1, await at(page) / 8)), y);
    await page.mouse.down();
    await page.mouse.move(x(to), y, { steps: 6 });
    return () => page.mouse.up();
  };
  const drop = await drag(0.5);
  expect(await at(page)).toBeGreaterThan(3.4);
  await expect.poll(() => at(page)).toBeGreaterThan(4.7); // tenendolo fermo, il cursore resta sotto la mano mentre la voce va avanti
  expect(Math.abs(+(await seek(first).inputValue()) - 4)).toBeLessThan(0.3);
  await drop();
  await plays(page, 'prima');
  expect(await at(page)).toBeGreaterThan(4);
  await page.keyboard.press('Space'); // lasciato il cursore, i tasti tornano alla pagina
  await silent(page);
  await expect(first.locator('.hs-take-time')).toHaveText(/^0:0[4-6]$/);
  // Con la tastiera: frecce per spostarsi, Spazio per sentire.
  await seek(first).focus();
  const t = await at(page);
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  expect(await at(page)).toBeGreaterThan(t);
  await expect(page.locator('#hsRecWhere')).toContainText('1/3'); // le frecce sono del cursore, non dei brani
  await expect(seek(first)).toHaveAttribute('aria-valuetext', /^0:0\d di 0:08$/);
  await page.keyboard.press('Space');
  await plays(page, 'prima');
  await expect(seek(first)).toBeFocused();
  await (await drag(0.97))();
  await expect.poll(() => page.evaluate(() => window.HSW.studioApi.state.takeAudio.el.ended)).toBe(true);
  await expect(play(first)).toHaveAttribute('title', 'Ascolta');
  await expect(main(page)).toContainText("Ascolta l'ultima");
  await play(first).click(); // dall'inizio
  await plays(page, 'prima');
  expect(await at(page)).toBeLessThan(3);
  await play(first).click();
  await silent(page);
  // Con il mouse, anche ← e → tornano alla pagina appena si lascia il cursore.
  await (await drag(0.5))();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#hsRecWhere')).toContainText('2/3');
});

test('il menu di una take: con il mouse e con la tastiera; si chiude, e resta accanto alla sua take', async ({ page }) => {
  await start(page, Array.from({ length: 12 }, (_, i) => `voce ${i + 1}`));
  const row = takeRow(page, 'voce 4'), menu = row.locator('.hs-take-menu'), button = menu.locator('summary');
  await button.click();
  await expect(menu.locator('.hs-menu-item > span:first-of-type > span, .hs-menu-item > span:only-of-type:not(.hs-menu-text)')).toHaveText(['Nel contesto', 'Rinomina', 'Scarica', 'Elimina']);
  await expect(menu).toContainText(/1,0 s · -\d+ LUFS\s*file importato · \d+ /);
  // Scorrendo l'elenco il menu segue la sua take, e resta nella finestra.
  const gap = async () => { const [, a, , h] = await box(button), [, b] = await box(menu.locator('.hs-menu-pop')); return Math.min(Math.abs(b - a - h), Math.abs(a - b - (await box(menu.locator('.hs-menu-pop')))[3])); };
  expect(await gap()).toBeLessThan(6);
  const from = await box(button);
  await row.locator('.hs-take-name').hover();
  await page.mouse.wheel(0, 60);
  await expect.poll(async () => (await box(button))[1]).not.toBe(from[1]);
  expect(await gap()).toBeLessThan(6);
  await nowhere(page);
  await expect(menu).not.toHaveAttribute('open');
  // Con la tastiera: Invio apre, Tab entra, Esc chiude e riporta al pulsante; R e le frecce intanto non fanno altro.
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(menu).toHaveAttribute('open');
  await page.keyboard.press('Tab');
  await expect(menu.locator('[id^=hsTakeContext-]')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('r');
  await expect(page.locator('#hsRecWhere')).toContainText('1/3');
  await expect(page.locator(RECORD)).not.toContainText('Ferma');
  await page.keyboard.press('Escape');
  await expect(menu).not.toHaveAttribute('open');
  await expect(button).toBeFocused();
  await expect(button).toHaveAccessibleName('Altre operazioni sulla take voce 4');
  await expect(play(row)).toHaveAccessibleName('Ascolta voce 4');
});

test('il nome si cambia dov’è scritto: Invio e uscire lo confermano, Esc no; il clic con cui se ne esce non va perso', async ({ page }) => {
  await start(page, ['prima', 'seconda']);
  const names = async () => (await project(page)).takes.map(t => t.name);
  await renameTake(takeRow(page, 'prima'), 'Quella lenta');
  await expect(takes(page).first()).toContainText('Quella lenta');
  expect(await names()).toEqual(['Quella lenta', 'seconda']);
  await renameTake(takeRow(page, 'seconda'), 'altro', 'Escape');
  expect(await names()).toEqual(['Quella lenta', 'seconda']);
  // Mentre si scrive i tasti sono del campo.
  await (await takeItem(takeRow(page, 'seconda'), 'Rename')).click();
  const field = page.locator('#hsTakeField');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('seconda');
  expect((await box(field))[2]).toBeGreaterThan(110);
  await page.keyboard.type('r e poi  spazio'); // era tutto selezionato: si scrive al suo posto
  await expect(field).toHaveValue('r e poi  spazio');
  // Uscendone con un clic il nome resta, e quel clic fa ciò che deve: qui sceglie l'altra take, poi ascolta, poi cambia brano.
  await takeRow(page, 'Quella lenta').getByText('Quella lenta').click();
  expect(await names()).toEqual(['Quella lenta', 'r e poi  spazio']);
  await (await takeItem(takes(page).nth(1), 'Rename')).click();
  await page.keyboard.type('forte');
  await play(takes(page).first()).click();
  await plays(page, 'Quella lenta');
  expect(await names()).toEqual(['Quella lenta', 'forte']);
  await (await takeItem(takes(page).nth(1), 'Rename')).click();
  await page.keyboard.type('forte e chiara');
  await brano(page, 1).click();
  await expect(page.locator('#hsRecWhere')).toContainText('2/3');
  expect(await names()).toEqual(['Quella lenta', 'forte e chiara']);
  // Un nome vuoto torna «Take 2»; il campo resta anche se intanto la pagina si ridisegna.
  await brano(page, 0).click();
  await renameTake(takes(page).nth(1), '   ');
  await expect(takes(page).nth(1)).toContainText('Take 2');
  await (await takeItem(takes(page).nth(1), 'Rename')).click();
  await page.keyboard.type('a metà');
  const redraw = async () => {
    for (const width of [880, 1366]) { // sotto i 900 px le take vanno sotto la barra
      await page.setViewportSize({ width, height: 768 });
      await expect(page.locator(width < 900 ? '.hs-rec-extra .hs-take' : '#hsRecList .hs-take')).toHaveCount(2);
      await expect(field).toBeFocused();
      await expect(field).toHaveValue('a metà');
      expect(await names()).toEqual(['Quella lenta', '']); // non si è ancora finito di scriverlo
    }
  };
  await redraw();
  await page.keyboard.press('Escape');
  expect(await names()).toEqual(['Quella lenta', '']);
  await (await takeItem(takes(page).nth(1), 'Rename')).click();
  await page.keyboard.type('a metà');
  await redraw();
  await page.keyboard.type(' ancora');
  await page.keyboard.press('Enter');
  expect(await names()).toEqual(['Quella lenta', 'a metà ancora']);
  await page.reload();
  await view(page, 'registrazione');
  await brano(page, 0).click();
  await expect(takes(page)).toContainText(['Quella lenta', 'a metà ancora']);
});

test('con la tastiera si ritrova il fuoco: scelta con le frecce, nome, eliminazione', async ({ page }) => {
  await start(page, ['prima', 'seconda', 'terza']);
  const used = async () => { const p = await project(page); return p.takes.find(t => t.id === p.selectedTakes[p.takes[0].brano])?.name; };
  const pick = name => page.getByRole('radio', { name: `Usa nel Montaggio ${name}` });
  await pick('prima').focus();
  await page.keyboard.press('ArrowDown');
  await expect(pick('seconda')).toBeChecked();
  await expect(pick('seconda')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(pick('terza')).toBeFocused();
  expect(await used()).toBe('terza');
  await expect(page.locator('#hsRecWhere')).toContainText('1/3');
  // Dal menu: il nome, poi si torna al pulsante della stessa take.
  const button = name => takeRow(page, name).locator('.hs-take-menu > summary');
  const choose = async (name, item) => { await button(name).focus(); await page.keyboard.press('Enter'); await takeRow(page, name).locator(`[id^=hsTake${item}-]`).focus(); await page.keyboard.press('Enter'); };
  await choose('seconda', 'Rename');
  await expect(page.locator('#hsTakeField')).toBeFocused();
  await page.keyboard.type('media');
  await page.keyboard.press('Enter');
  await expect(button('media')).toBeFocused();
  // Rinunciando a eliminare si torna lì; eliminandola, sulla take che ne prende il posto; dopo l'ultima, sul brano.
  await choose('media', 'Delete');
  await expect(page.locator('#confirmMessage')).toContainText('media');
  await page.keyboard.press('Escape');
  await expect(button('media')).toBeFocused();
  for (const [name, next] of [['media', 'terza'], ['terza', 'prima']]) {
    await choose(name, 'Delete');
    await page.locator('#confirmOk').focus();
    await page.keyboard.press('Enter');
    await expect(takeRow(page, name)).toHaveCount(0);
    await expect(button(next)).toBeFocused();
  }
  await choose('prima', 'Delete');
  await page.locator('#confirmOk').focus();
  await page.keyboard.press('Enter');
  await expect(takes(page)).toHaveCount(0);
  await expect(brano(page, 0)).toBeFocused();
});

test('doppio clic su un brano: si apre quello, e il secondo clic non cade su ciò che nel frattempo gli è venuto sotto', async ({ page }) => {
  await start(page, ['prima']);
  /** Doppio clic sul brano to, venendo da from, in ogni punto dove intanto arriva un altro comando. Restituisce quali. */
  const twice = async (from, to) => {
    await brano(page, from).click();
    const where = await box(brano(page, to)), before = (await project(page)).selectedTakes;
    await brano(page, to).click();
    const under = await page.evaluate(([left, top, width, height]) => {
      const found = new Map();
      for (let y = 3; y < height; y += 3) for (let x = 3; x < width; x += 3) {
        const e = document.elementFromPoint(left + x, top + y)?.closest('button, label, summary');
        if (e && !e.matches('.active') && !found.has(e)) found.set(e, { x, y, what: e.classList[0] });
      }
      return [...found.values()];
    }, where);
    for (const { what, ...position } of under) {
      await brano(page, from).click();
      await brano(page, to).dblclick({ position });
      await page.waitForTimeout(80);
      await expect(page.locator('#hsRecWhere'), what).toContainText(`${to + 1}/3`);
      expect(await heard(page), what).toBeNull();
      expect((await project(page)).selectedTakes, what).toEqual(before);
      await expect(page.locator('.hs-take-menu[open], #hsDiary:visible'), what).toHaveCount(0);
    }
    return under.map(u => u.what);
  };
  expect(await twice(0, 1)).toContain('hs-rec-item'); // B non ha take: sotto il puntatore arriva C
  for (const name of ['seconda', 'terza']) await importVoice(page, 0, 500, 1, name + '.wav');
  for (const name of ['uno', 'due', 'tre']) await importVoice(page, 1, 700, 1, name + '.wav');
  const hit = await twice(0, 1);
  for (const what of ['hs-take-pick', 'hs-take-play', 'hs-menu-btn', 'hsw-linklike']) expect(hit).toContain(what); // l'ultimo è «Annota nel diario»
  await brano(page, 0).click(); // un clic solo funziona sempre
  await takeRow(page, 'terza').getByText('terza').click();
  await expect(takeRow(page, 'terza')).toContainText('in uso');
});

test('Nel contesto, Scarica, Elimina: dal menu della take', async ({ page }) => {
  await start(page);
  const voice = toneWav(440, 6);
  await page.locator('#hsImportAudio').setInputFiles({ name: 'voce di Anna.wav', mimeType: 'audio/wav', buffer: voice });
  await expect(takes(page)).toHaveCount(1);
  await importVoice(page, 0, 500, 1, 'altra.wav');
  const anna = takeRow(page, 'voce di Anna'), player = () => page.evaluate(() => !!window.HSW.studioApi.state.player);
  await (await takeItem(anna, 'Context')).click();
  await expect(page.locator('#hsRecStatus')).toContainText('Ascolto nel contesto');
  await expect.poll(player).toBe(true);
  await expect(main(page)).toContainText('Ferma');
  await expect(page.locator('.hs-take-seek:visible')).toHaveCount(0); // si ascolta la composizione, non la take
  await nowhere(page);
  await page.keyboard.press('Space');
  await expect.poll(player).toBe(false);
  expect(await heard(page)).toBeNull(); // si ferma, e non parte altro
  await expect(main(page)).toContainText("Ascolta l'ultima");
  await expect(page.locator('#hsRecStatus')).toHaveText('');
  // Dal contesto a una take, e viceversa: uno alla volta.
  await (await takeItem(anna, 'Context')).click();
  await expect.poll(player).toBe(true);
  await play(anna).click();
  await plays(page, 'voce di Anna');
  expect(await player()).toBe(false);
  await (await takeItem(anna, 'Context')).click();
  await expect.poll(player).toBe(true);
  expect(await heard(page)).toBeNull();
  await main(page).click();
  await expect.poll(player).toBe(false);

  const file = await download(page, async () => (await takeItem(anna, 'Save')).click());
  expect(file.name).toBe('una-mattina-in-piazza-esempio-a-voce-di-anna.wav');
  expect(Buffer.compare(file.buffer, voice)).toBe(0); // la registrazione com'è, non il montaggio

  await play(anna).click();
  await plays(page, 'voce di Anna');
  await (await takeItem(anna, 'Delete')).click();
  await page.locator('#confirmCancel').click();
  await expect(takes(page)).toHaveCount(2);
  await (await takeItem(anna, 'Delete')).click();
  await page.locator('#confirmOk').click();
  await expect(takes(page)).toHaveCount(1);
  expect(await heard(page)).toBeNull();
  await expect(takeRow(page, 'altra')).toContainText('in uso');
});

test('di una take si legge ciò che conviene sapere; i silenzi si tolgono e si rimettono dal menu', async ({ page }) => {
  await start(page);
  const quiet = toneWav(440, 5).fill(0, 44, 44 + 22050 * 2 * 1.5);
  await page.locator('#hsImportAudio').setInputFiles({ name: 'calma.wav', mimeType: 'audio/wav', buffer: quiet });
  await expect(page.locator('#hsRecStatus')).toContainText('puoi toglierlo dal menu «⋯» della take');
  await importVoice(page, 0, 500, 1, 'piano.wav');
  await page.locator('#hsImportAudio').setInputFiles({ name: 'sottovoce.wav', mimeType: 'audio/wav', buffer: toneWav(400, 1, 22050, 0.05) });
  await expect(takes(page)).toHaveCount(3);
  const calm = takeRow(page, 'calma'), note = take => take.locator('.hs-take-notes');
  await expect(note(takeRow(page, 'sottovoce'))).toHaveText('volume basso');
  await expect(note(calm)).toHaveCount(0);
  await (await takeItem(calm, 'Trim')).click();
  await expect(calm.locator('.hs-take-menu')).not.toHaveAttribute('open');
  await expect(note(calm)).toHaveText('Silenzi tolti nel montaggio');
  expect((await project(page)).edits['v-bdemoa'].trimIn).toBeCloseTo(1.25, 1);
  await expect(await takeItem(calm, 'Trim')).toContainText('Ripristina i silenzi');
  await calm.locator('[data-trim=restore]').click();
  await expect(note(calm)).toHaveCount(0);
  expect((await project(page)).edits['v-bdemoa']).toBeUndefined();
  await takeRow(page, 'piano').locator('.hs-take-menu > summary').click();
  await expect(takeRow(page, 'piano').locator('[data-trim]')).toHaveCount(0); // non ha silenzi da togliere
});

test('elenco chiuso, finestra stretta, Concentrazione: le take si trovano sempre', async ({ page }) => {
  await start(page, ['prima', 'seconda']);
  const under = page.locator('.hs-rec-extra .hs-take'), beside = page.locator('#hsRecList .hs-take');
  await page.locator('#hsSideToggle').click();
  await expect(under).toHaveCount(2);
  await expect(beside).toHaveCount(0);
  await page.locator('#hsSideToggle').click();
  await expect(beside).toHaveCount(2);
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(under).toHaveCount(2);
  await play(takeRow(page, 'seconda')).click();
  await plays(page, 'seconda');
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(beside).toHaveCount(2);
  await page.locator('#hsFocusBtn').click();
  await expect(takes(page)).toHaveCount(0);
  await expect(page.locator('.hs-rec-tools')).toHaveCount(0);
  await expect(page.locator('.hs-focus-hint')).toContainText('2 take per questo brano: le trovi con «Brani».');
  await page.locator('#hsSideToggle').click();
  await expect(beside).toHaveCount(2);
  await expect(page.locator('.hs-focus-hint')).toHaveText('');
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(page.locator('.hs-focus-hint')).toContainText('le trovi uscendo dalla concentrazione');
});

test('tante take e nomi lunghi: l’elenco scorre, l’ultima arrivata si vede, e ridisegnando resta dov’era', async ({ page }) => {
  await start(page, Array.from({ length: 14 }, (_, i) => `voce ${i + 1}`));
  const list = page.locator('#hsRecList');
  await expect.poll(() => seen(play(takeRow(page, 'voce 14')))).toBe(true); // l'ultima importata
  const long = 'Lettura con la pausa più lunga prima di «dodici anni», terza', row = takeRow(page, 'voce 13');
  await renameTake(row, long);
  const name = page.locator('.hs-take-name', { hasText: 'Lettura con la pausa' });
  expect(await name.evaluate(e => [e.title, e.scrollWidth <= e.clientWidth + 1, Math.round(e.offsetHeight / parseFloat(getComputedStyle(e).lineHeight))])).toEqual([long.slice(0, 60), true, 2]);
  const top = () => list.evaluate(e => Math.round(e.scrollTop));
  await list.evaluate(e => { e.scrollTop = 200; });
  await takeRow(page, 'voce 8').getByText('voce 8').click(); // la scelta ridisegna la pagina
  await expect(takeRow(page, 'voce 8')).toContainText('in uso');
  expect(await top()).toBe(200);
  // In fondo all'elenco si arriva, e l'ultima riga non finisce sotto la barra di stato.
  for (const size of [[1366, 768], [1366, 641], [1280, 593], [1920, 720]]) {
    await resize(page, ...size);
    await list.evaluate(e => { e.scrollTop = e.scrollHeight; });
    expect(await page.locator('#hsRecord').evaluate(e => { e.scrollTop = 0; return e.getBoundingClientRect().bottom - e.querySelector('#hsRecList > li:last-child').getBoundingClientRect().bottom; }), size.join('×')).toBeGreaterThanOrEqual(0);
  }
});

test('le righe delle take e i comandi si leggono in ogni tema', async ({ page }) => {
  await start(page);
  await page.locator('#hsImportAudio').setInputFiles({ name: 'calma.wav', mimeType: 'audio/wav', buffer: toneWav(440, 5, 22050, 0.05).fill(0, 44, 44 + 22050 * 2 * 1.5) });
  await expect(takes(page)).toHaveCount(1);
  await importVoice(page, 0, 500, 1, 'altra.wav');
  await (await takeItem(takeRow(page, 'calma'), 'Trim')).click();
  await page.locator('#hsConsecutive').check();
  await play(takeRow(page, 'altra')).click();
  for (const name of ['hi-storia', 'sepia', 'hi-storia-notte', 'cyberpunk']) {
    await theme(page, name);
    for (const area of ['#hsRecList', '.hs-rec-tools']) expect(await faint(page.locator(area), '.hs-rec-state'), `${name} ${area}`).toEqual([]); // il segno ✓ non è un testo
    const menu = takeRow(page, 'calma').locator('.hs-take-menu');
    await menu.locator('summary').click();
    expect(await faint(menu), name + ' menu').toEqual([]);
    await page.keyboard.press('Escape');
    await page.locator('#hsSideToggle').click();
    expect(await faint(page.locator('.hs-takes-box')), name + ' sotto la barra').toEqual([]);
    await page.locator('#hsSideToggle').click();
  }
});

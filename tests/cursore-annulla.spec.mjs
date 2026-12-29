// Annulla e Ripeti riportano anche il cursore (29/12/2026). La base riscrive tutto il foglio, e la sua cronologia ricorda i testi ma non dove
// si era: dopo Ctrl+Z il cursore finiva all'inizio del documento, la Partitura passava al primo brano, e la lettera dopo entrava in cima al
// testo. Ora Annulla rimette la selezione com'era prima della modifica e Ripeti com'era subito dopo, anche se intanto ci si è spostati.
import { test, expect } from '@playwright/test';
import { openApp, newDoc, setContent, editor, selectDocByTitle, PNG_4x4 } from './helpers.mjs';
import { openScore } from './studio-helpers.mjs';
import { clickAfter } from './cupolotta.mjs';
import { gates, hold, release, held } from './gates.mjs';

test.describe.configure({ timeout: 90_000 });

const VOLPE = 'La volpe corre nel bosco.', LUPO = 'Il lupo dorme nella tana.', NEVE = 'La neve scende piano.';
const html = (...lines) => lines.map(t => `<p>${t}</p>`).join('');
async function open(page, text = html(VOLPE, LUPO, NEVE)) {
  await openApp(page);
  await newDoc(page);
  await setContent(page, text);
}
/**
 * Il foglio, una riga dopo l'altra, con la selezione segnata: «il ga¦tto», «il [gatto]». Un a capo è ⏎, un'immagine ▣. Si segna una copia.
 * I paragrafi vuoti che il browser aggiunge intorno a un elenco non si contano.
 */
const sheet = page => editor(page).evaluate(ed => {
  const sel = getSelection(), r = sel.rangeCount ? sel.getRangeAt(0) : null, copy = ed.cloneNode(true);
  if (!r || !ed.contains(r.startContainer)) return 'il cursore non è nel foglio';
  const twin = n => { const way = []; for (; n !== ed; n = n.parentNode) way.unshift([...n.parentNode.childNodes].indexOf(n)); return way.reduce((x, i) => x.childNodes[i], copy); };
  const put = (n, at, mark) => { const q = document.createRange(); q.setStart(n, at); q.insertNode(document.createTextNode(mark)); };
  const [a, b] = [twin(r.startContainer), twin(r.endContainer)];
  if (r.collapsed) put(a, r.startOffset, '¦'); else { put(b, r.endOffset, ']'); put(a, r.startOffset, '['); }
  const rows = 'p, li, h1, h2, h3, blockquote, td';
  return [...copy.querySelectorAll(rows)].filter(x => !x.querySelector(rows)).map(x => x.innerHTML.replace(/<br>/g, '⏎').replace(/<img[^>]*>/g, '▣').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ')).filter(Boolean).join(' / ');
});
/** Mette la selezione dov'è segnata (¦, oppure [ e ]) nello stesso testo del foglio. */
async function select(page, marked) {
  await editor(page).evaluate((ed, marked) => {
    const box = document.createElement('div');
    box.innerHTML = marked;
    const at = mark => {
      const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const t = walk.currentNode, i = t.data.indexOf(mark);
        if (i < 0) continue;
        const way = [], own = t.data.replace(/[¦[\]]/g, ''); // un segno da solo sta fra due elementi, non in un testo
        for (let n = own ? t : t.parentNode; n !== box; n = n.parentNode) way.unshift([...n.parentNode.childNodes].filter(x => x.nodeType !== 3 || x.data.replace(/[¦[\]]/g, '')).indexOf(n));
        const node = way.reduce((x, k) => x.childNodes[k], ed);
        return own ? [node, t.data.slice(0, i).replace(/[¦[\]]/g, '').length] : [node, [...t.parentNode.childNodes].indexOf(t)];
      }
    };
    const [a, b] = marked.includes('¦') ? [at('¦'), at('¦')] : [at('['), at(']')];
    getSelection().setBaseAndExtent(...a, ...b);
  }, marked);
}
const times = async (page, key, n) => { for (let i = 0; i < n; i++) await page.keyboard.press(key); };

test('dopo Ctrl+Z e Ctrl+Y il cursore è dove il testo è cambiato, e si continua a scrivere lì; lo stesso dai pulsanti', async ({ page }) => {
  await open(page);
  await clickAfter(page, 'La volpe');
  await page.keyboard.type(' rossa');
  await clickAfter(page, 'Il lupo');
  await page.keyboard.type(' grigi');
  const place = () => Promise.all(['#lineNum', '#colNum'].map(n => page.locator(n).textContent())), was = await place(); // nella barra di stato
  await page.keyboard.type('o');
  await clickAfter(page, 'La neve'); // ci si è spostati

  await page.keyboard.press('Control+z');
  expect(await place()).toEqual(was);
  expect(await sheet(page)).toBe('La volpe rossa corre nel bosco. / Il lupo grigi¦ dorme nella tana. / La neve scende piano.');
  await times(page, 'Control+z', 6);
  expect(await sheet(page)).toBe('La volpe rossa corre nel bosco. / Il lupo¦ dorme nella tana. / La neve scende piano.');
  await times(page, 'Control+z', 2);
  expect(await sheet(page)).toBe('La volpe ros¦ corre nel bosco. / Il lupo dorme nella tana. / La neve scende piano.');
  await times(page, 'Control+y', 3);
  expect(await sheet(page)).toBe('La volpe rossa corre nel bosco. / Il lupo ¦ dorme nella tana. / La neve scende piano.');
  await page.keyboard.type('nero');
  expect(await sheet(page)).toBe('La volpe rossa corre nel bosco. / Il lupo nero¦ dorme nella tana. / La neve scende piano.');

  // Con il mouse, dai pulsanti della barra.
  for (let i = 0; i < 4; i++) await page.locator('#undoBtn').click();
  expect(await sheet(page)).toBe('La volpe rossa corre nel bosco. / Il lupo ¦ dorme nella tana. / La neve scende piano.');
  await page.locator('#redoBtn').click();
  await page.keyboard.type('Q');
  expect(await sheet(page)).toBe('La volpe rossa corre nel bosco. / Il lupo nQ¦ dorme nella tana. / La neve scende piano.');
});

const IMG = `<img src="${PNG_4x4}" alt="x">`, list = page => page.locator('#fmtBullet').click();
/** Che cosa si fa, il foglio con la selezione di partenza, i tasti; e, se serve, che cosa si è fatto un momento prima. */
const CHANGES = [
  ['una lettera doppia', '<p>be¦la giornata</p>', 'l'],
  ['uno spazio prima di uno spazio', '<p>ciao¦ mondo</p>', ' '],
  ['uno spazio dopo uno spazio', '<p>ciao ¦mondo</p>', ' '],
  ['Backspace', '<p>il ga¦tto</p>', 'Backspace'],
  ['Canc', '<p>il ga¦tto</p>', 'Delete'],
  ['una parola tolta', '<p>il gatto¦ nero</p>', 'Control+Backspace'],
  ['una parola scelta e sostituita', '<p>il [gatto] nero</p>', 'c'],
  ['taglia', '<p>il [gatto] nero</p>', 'Control+x'],
  ['incolla', '<p>il ¦ nero</p>', 'Control+v'], // la parola appena tagliata
  ['due paragrafi tolti in parte', '<p>il [gatto</p><p>nero] dorme</p>', 'Delete'],
  ['Invio in mezzo', '<p>il gatto¦ nero</p>', 'Enter'],
  ['Invio in fondo', '<p>il gatto¦</p>', 'Enter'],
  ['a capo', '<p>il gatto¦ nero</p>', 'Shift+Enter'],
  ['la prima lettera di un paragrafo vuoto', '<p>¦<br></p>', 'x'],
  ['un paragrafo svuotato', '<p>x¦</p>', 'Backspace'],
  ['due paragrafi uniti', '<p>il gatto</p><p>¦nero</p>', 'Backspace'],
  ['grassetto', '<p>il [gatto] nero</p>', 'Control+b'],
  ['in fondo a un grassetto', '<p>il <b>gatto¦</b> nero</p>', 'x'],
  ['titolo', '<p>il ga¦tto nero</p>', 'Control+Alt+1'],
  ['in un elenco appena creato', '<p>il ga¦tto nero</p>', 'x', list],
  ['sotto un elenco', '<ul><li>uno</li><li>due</li></ul><p>il ga¦tto</p>', 'x'],
  ['in una tabella', '<table><tbody><tr><td>uno</td><td>du¦e</td></tr></tbody></table>', 'x'],
  ['in una cella vuota', '<table><tbody><tr><td>uno</td><td>¦</td><td>tre</td></tr></tbody></table>', 'x'], // così arriva da un file
  ['accanto a una cella vuota', '<table><tbody><tr><td>uno</td><td></td><td>¦tre</td></tr></tbody></table>', 'x'],
  ['in una voce vuota', '<ul><li>uno</li><li>¦</li><li>tre</li></ul>', 'x'],
  ['dopo un’immagine', `<p>il gatto${IMG}¦</p>`, 'x'],
  ['prima di un’immagine', `<p>il gatto¦${IMG}</p>`, 'x'],
  ['tutto il testo', '<p>[il gatto</p><p>nero]</p>', 'Delete']
];
test('la selezione torna com’era prima della modifica, e con Ripeti com’era dopo, qualunque cosa si sia fatto e ovunque ci si sia spostati', async ({ page }) => {
  await openApp(page);
  await newDoc(page);
  for (const [name, start, key, first] of CHANGES) {
    await setContent(page, `<p>Prima.</p>${start}<p>Dopo.</p>`.replace(/[¦[\]]/g, ''));
    await page.keyboard.press('Control+Home');
    await page.keyboard.type('Q'); // il passo precedente, altrove
    await select(page, `<p>QPrima.</p>${start}<p>Dopo.</p>`);
    if (first) await first(page);
    const before = await sheet(page), text = await editor(page).innerHTML();
    await page.keyboard.press(key);
    const after = await sheet(page);
    expect(await editor(page).innerHTML(), name).not.toBe(text);
    for (const away of ['', ', da un altro punto']) {
      for (const [k, was] of [['Control+z', before], ['Control+y', after]]) {
        if (away) await page.keyboard.press('Control+Home');
        await page.keyboard.press(k);
        expect.soft(await sheet(page), `${name}: ${k}${away}`).toBe(was);
      }
    }
    // I comandi consegnano due volte lo stesso testo, ma il passo è uno: quello prima resta il suo.
    for (let i = 0; i < 4 && (await editor(page).textContent()).startsWith('Q'); i++) await page.keyboard.press('Control+z');
    expect.soft(await sheet(page), `${name}: il passo prima`).toMatch(/^¦Prima\. /);
  }
});

test('i tasti arrivati insieme, con la pagina occupata: il cursore torna dov’era davvero, non dove il browser aveva detto', async ({ page }) => {
  await open(page);
  await clickAfter(page, 'Il lupo');
  const busy = page.evaluate(() => { for (const end = performance.now() + 500; performance.now() < end;); });
  await Promise.all([busy, ...['Home', 'x'].map(key => page.keyboard.press(key))]);
  expect(await sheet(page)).toBe('La volpe corre nel bosco. / x¦Il lupo dorme nella tana. / La neve scende piano.');
  await page.keyboard.press('Control+z');
  expect(await sheet(page)).toBe('La volpe corre nel bosco. / ¦Il lupo dorme nella tana. / La neve scende piano.');
});

test('la cronologia piena, e ciò che non si può più ripetere: il cursore resta quello giusto', async ({ page }) => {
  await open(page);
  // La base tiene 80 testi: i primi passi si perdono.
  await clickAfter(page, 'La volpe');
  await page.keyboard.type('a'.repeat(50));
  await clickAfter(page, 'Il lupo');
  await page.keyboard.type('b'.repeat(50));
  await times(page, 'Control+z', 50);
  expect(await sheet(page)).toBe(`La volpe${'a'.repeat(50)} corre nel bosco. / Il lupo¦ dorme nella tana. / La neve scende piano.`);
  await times(page, 'Control+z', 60);
  expect(await sheet(page)).toMatch(/^La volpea+¦ corre nel bosco\. \/ Il lupo dorme/);
  await times(page, 'Control+y', 90);
  expect(await sheet(page)).toBe(`La volpe${'a'.repeat(50)} corre nel bosco. / Il lupo${'b'.repeat(50)}¦ dorme nella tana. / La neve scende piano.`);

  // Annullato qualcosa, si scrive altrove.
  await times(page, 'Control+z', 48);
  await clickAfter(page, 'La neve');
  await page.keyboard.type('XY');
  await times(page, 'Control+z', 3);
  expect(await sheet(page)).toContain('Il lupob¦ dorme nella tana. / La neve scende piano.');
  await times(page, 'Control+y', 9);
  expect(await sheet(page)).toContain('Il lupobb dorme nella tana. / La neveXY¦ scende piano.');
});

test('la modifica annullata si vede: se è fuori vista la pagina ci arriva, altrimenti non si muove', async ({ page }) => {
  await open(page, html(...Array.from({ length: 60 }, (_, i) => `Paragrafo ${i + 1}. ${'Il vento scende dalla collina e porta il suono delle campane. '.repeat(3)}`)));
  const scroll = page.locator('#paperScroll'), top = () => scroll.evaluate(s => s.scrollTop);
  /** Dove si vede il cursore rispetto alla pagina: 0 in alto, 1 in basso. */
  const caret = () => scroll.evaluate(s => { const b = s.getBoundingClientRect(), r = getSelection().getRangeAt(0).getClientRects()[0]; return (r.top - b.top) / b.height; });
  const seen = () => expect.poll(async () => { const y = await caret(); return y > 0 && y < 1; }).toBe(true);
  /** La pagina scorre gradualmente, e intanto non sente la rotella: si aspetta che sia ferma. */
  const settled = () => scroll.evaluate(async s => { for (let was = -1, n = 0; n < 5; await new Promise(requestAnimationFrame)) { n = s.scrollTop === was ? n + 1 : 0; was = s.scrollTop; } });
  await editor(page).locator('p').nth(39).evaluate(p => p.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await settled();
  await clickAfter(page, 'Paragrafo 40');
  await page.keyboard.type(' bis');
  await settled();
  const still = await top();
  await times(page, 'Control+z', 2);
  await times(page, 'Control+y', 1);
  await settled();
  expect(await top()).toBe(still);

  await scroll.hover();
  for (const [way, key] of [[-30_000, 'Control+z'], [30_000, 'Control+y']]) {
    await page.mouse.wheel(0, way);
    await expect.poll(async () => Math.abs(await caret() - 0.5)).toBeGreaterThan(2);
    await settled();
    await page.keyboard.press(key);
    await seen();
    await settled();
  }
  expect(await sheet(page)).toContain('Paragrafo 40 bi¦. Il vento');
});

test('dal pulsante premuto con la tastiera il fuoco resta lì, e tornando nel foglio il cursore è al suo posto', async ({ page }) => {
  await open(page);
  await clickAfter(page, 'Il lupo');
  await page.keyboard.type(' grigio');
  const undo = page.locator('#undoBtn');
  await undo.focus();
  for (const key of ['Enter', ' ', 'Enter']) { // Spazio e Invio, nel foglio, scriverebbero
    await page.keyboard.press(key);
    await expect(undo).toBeFocused();
  }
  expect(await sheet(page)).toBe('La volpe corre nel bosco. / Il lupo gri¦ dorme nella tana. / La neve scende piano.');
  await editor(page).focus();
  await page.keyboard.type('nta');
  expect(await sheet(page)).toBe('La volpe corre nel bosco. / Il lupo grinta¦ dorme nella tana. / La neve scende piano.');
});

test('la Partitura resta sul brano in cui si lavora; annullata una divisione, il cursore è dov’era il nuovo paragrafo', async ({ page }) => {
  await open(page);
  await openScore(page);
  await page.locator('#hsMarkAllBtn').click();
  const brani = page.locator('.hs-brano');
  await expect(brani).toHaveCount(3);
  await clickAfter(page, 'Il lupo');
  await expect(brani.nth(1)).toHaveClass(/current/);
  await page.keyboard.type(' grigio');
  await times(page, 'Control+z', 7);
  await page.waitForTimeout(300); // la Partitura segue il cursore poco dopo
  await expect(brani.nth(1)).toHaveClass(/current/);
  await expect(brani.nth(1)).toHaveClass(/expanded/);

  const split = async () => {
    await brani.nth(1).locator('.hs-brano-menu-btn').click();
    await page.locator('#hsBranoMenu [data-brano-op=split]').click();
    await clickAfter(page, 'Il lupo dorme');
    await page.locator('#hsSplitOk').click();
    await expect(brani).toHaveCount(4);
  };
  const whole = 'La volpe corre nel bosco. / Il lupo dorme¦ nella tana. / La neve scende piano.', halves = 'La volpe corre nel bosco. / Il lupo dorme / ¦nella tana. / La neve scende piano.';
  await split();
  expect(await sheet(page)).toBe(halves);
  await page.locator('#hsPanelUndoBtn').click();
  await expect(brani).toHaveCount(3);
  expect(await sheet(page)).toBe(whole);
  await editor(page).focus();
  for (const [key, n, is] of [['Control+y', 4, halves], ['Control+z', 3, whole]]) {
    await page.keyboard.press(key);
    await expect(brani).toHaveCount(n);
    expect(await sheet(page)).toBe(is);
  }
  // WebKit annuncia anche i comandi del programma, Chromium no: qui lo si finge. Gli spazi tolti dalla divisione non tornano scelti,
  // perché la prima lettera scritta li cancellerebbe.
  await editor(page).evaluate(ed => { const run = document.execCommand; document.execCommand = function () { ed.dispatchEvent(new InputEvent('beforeinput', { bubbles: true })); return run.apply(this, arguments); }; });
  await split();
  await page.locator('#hsPanelUndoBtn').click();
  await expect(brani).toHaveCount(3);
  await editor(page).focus();
  await page.keyboard.type(' beato');
  expect(await sheet(page)).toBe('La volpe corre nel bosco. / Il lupo dorme beato¦ nella tana. / La neve scende piano.');
  await expect(brani.nth(1)).toHaveClass(/current/);
});

test('un altro documento ha i suoi passi, anche mentre il suo progetto deve ancora arrivare', async ({ page }) => {
  await gates(page);
  await openApp(page);
  await newDoc(page);
  await setContent(page, html('Una riga sola.'));
  await page.locator('#hswTitle').fill('Il primo');
  await newDoc(page);
  await setContent(page, html(VOLPE, LUPO, NEVE));
  await page.locator('#hswTitle').fill('Il secondo');
  await clickAfter(page, 'La volpe');
  await page.keyboard.type(' rossa');
  await hold(page, 'project');
  await page.locator('#hswDocSel').click();
  await page.locator('#hswDocMenu [data-doc]', { hasText: 'Il primo' }).click();
  await expect(editor(page)).toContainText('Una riga sola.');
  await expect.poll(() => held(page, 'project')).toBeGreaterThan(0);
  await expect(editor(page)).toBeFocused(); // la base mette il cursore in fondo al testo, poco dopo
  await clickAfter(page, 'Una');
  await page.keyboard.type(' bella');
  await times(page, 'Control+z', 3);
  expect(await sheet(page)).toBe('Una be¦ riga sola.');
  await release(page, 'project');
  await times(page, 'Control+z', 5);
  expect(await sheet(page)).toBe('Una¦ riga sola.');
  await times(page, 'Control+y', 2);
  expect(await sheet(page)).toBe('Una b¦ riga sola.');
  await selectDocByTitle(page, 'Il secondo');
  await clickAfter(page, 'Il lupo');
  await page.keyboard.type('!');
  await page.keyboard.press('Control+z');
  expect(await sheet(page)).toBe('La volpe rossa corre nel bosco. / Il lupo¦ dorme nella tana. / La neve scende piano.');
});

test('quando il testo non cambia il cursore non si muove: niente da annullare, un brano tolto e rimesso', async ({ page }) => {
  await open(page);
  await page.evaluate(() => { const { docs, editorEl } = window.HSW.core; docs.resetHistory(editorEl.innerHTML); }); // come appena aperto
  await openScore(page);
  await clickAfter(page, 'Il lupo');
  const here = 'La volpe corre nel bosco. / Il lupo¦ dorme nella tana. / La neve scende piano.';
  for (const key of ['Control+z', 'Control+y']) { await times(page, key, 2); expect(await sheet(page), key).toBe(here); }
  await page.locator('#hsMarkBtn').click();
  await expect(page.locator('.hs-brano')).toHaveCount(1);
  for (const [key, n] of [['Control+z', 0], ['Control+y', 1]]) {
    await page.keyboard.press(key);
    await expect(page.locator('.hs-brano')).toHaveCount(n);
    expect(await sheet(page), key).toBe(here);
  }
});

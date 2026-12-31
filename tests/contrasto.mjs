// Quanto si legge ciò che è scritto in una finestra: contrasto fra un testo e ciò che ha dietro (WCAG 2: almeno 4,5).

/** Un tema, come dalle Impostazioni (che da una finestra aperta non si raggiungono). Finisce quando i colori sono arrivati. */
export const theme = (page, name) => page.evaluate(async name => {
  document.querySelector(`.theme-swatch.sw-${name}`).click();
  await Promise.all(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished.catch(() => {})));
}, name);

/** I testi che si leggono male, compresi quelli nei campi. except: ciò che ha un colore suo, da non guardare.
 * Un cursore non mostra il suo valore: su Linux il browser gli dà un grigio, ma non c'è niente da leggere. */
export const faint = (box, except = null) => box.evaluate((root, except) => {
  const numbers = color => color.match(/[\d.]+/g).map(Number);
  const light = color => numbers(color).slice(0, 3).map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const behind = e => { while (numbers(getComputedStyle(e).backgroundColor)[3] < 1) e = e.parentElement; return getComputedStyle(e).backgroundColor; };
  const found = [];
  const check = (text, e, part) => {
    if (!text.trim() || !e.getClientRects().length || (except && e.closest(except))) return;
    const [dark, bright] = [getComputedStyle(e, part).color, behind(e)].map(light).sort((a, b) => a - b);
    if ((bright + 0.05) / (dark + 0.05) < 4.5) found.push(text.trim());
  };
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) check(texts.currentNode.textContent, texts.currentNode.parentElement);
  for (const e of root.querySelectorAll('input:not([type=checkbox], [type=radio], [type=file], [type=range]), textarea')) check(e.value || e.placeholder, e, e.value ? null : '::placeholder');
  return found;
}, except);

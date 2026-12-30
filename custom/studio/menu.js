// Hi-Storia Studio — menu a discesa del Montaggio (riprogettazione del 07/12/2026) e dei dispositivi in Registrazione.
//
// Un <details> con il pulsante (summary) e un riquadro sopra la pagina: le operazioni
// occasionali escono dal pannello e restano a un clic. Il riquadro è in posizione fissa,
// così non è tagliato dal pannello inferiore e si apre verso l'alto quando sotto non c'è
// spazio. L'apertura sopravvive al ridisegno del Montaggio (S.montage.openMenu): un
// interruttore nel menu (anteprima, confronto) lo lascia aperto; un comando lo chiude.
// Si chiude con Esc (onMontageKey; in Registrazione devices.js), con un clic fuori o scegliendo un comando.

import { S, h } from './shared.js';

/** Posiziona il riquadro di un menu aperto rispetto al suo pulsante. */
export function place(d) {
  const pop = d.querySelector(':scope > .hs-menu-pop'), btn = d.querySelector(':scope > summary');
  if (!pop || !btn) return;
  const r = btn.getBoundingClientRect();
  pop.style.left = '0px'; pop.style.top = '0px';
  const w = pop.offsetWidth, hgt = pop.offsetHeight;
  const left = d.classList.contains('hs-menu-end') ? r.right - w : r.left;
  pop.style.left = Math.max(8, Math.min(left, innerWidth - w - 8)) + 'px';
  const below = r.bottom + 4;
  pop.style.top = (below + hgt <= innerHeight - 8 ? below : Math.max(8, r.top - hgt - 4)) + 'px';
}

/** Chiude i menu aperti (tranne uno). */
export function closeMenus(except = null) {
  for (const d of document.querySelectorAll('details.hs-menu[open]')) if (d !== except) d.open = false;
  if (!except) S.montage.openMenu = null;
}

/**
 * Menu a discesa. label: testo (o HTML con html) del pulsante; items: elementi già pronti
 * (pulsanti con data-close per chiudere il menu dopo il comando, caselle, note).
 */
export function dropdown({ id, html, label, title, cls = '', end = false }, ...items) {
  const d = h('details', { class: 'hs-menu' + (end ? ' hs-menu-end' : '') + (cls ? ' ' + cls : ''), id, open: S.montage.openMenu === id ? '' : null,
    ontoggle: () => {
      // Un menu già sostituito da un ridisegno (evento in ritardo) non tocca quello nuovo.
      if (!d.isConnected) return;
      if (d.open) { S.montage.openMenu = id; closeMenus(d); place(d); }
      else if (S.montage.openMenu === id) S.montage.openMenu = null;
    } },
    h('summary', { class: 'hs-menu-btn', title, 'aria-label': label || null, html }),
    h('div', { class: 'hs-menu-pop' }, ...items.filter(Boolean)));
  d.addEventListener('click', e => { if (e.target.closest('.hs-menu-pop button[data-close]')) { S.montage.openMenu = null; d.open = false; } });
  return d;
}

/** Voce di menu: un comando (chiude il menu). */
// desc: una riga visibile sotto il nome (che cosa fa davvero), letta anche dai lettori di schermo.
export const menuItem = (id, iconHtml, text, onclick, { desc, ...attrs } = {}) =>
  h('button', { type: 'button', class: 'hs-menu-item' + (desc ? ' hs-menu-item-desc' : ''), id, 'data-close': '', onclick,
    html: (iconHtml || '') + (desc ? `<span class="hs-menu-text"><span>${text}</span><small>${desc}</small></span>` : `<span>${text}</span>`), ...attrs });

if (!window.__hsMenus) {
  window.__hsMenus = true;
  // Un clic fuori chiude il menu aperto.
  document.addEventListener('pointerdown', e => {
    if (!document.querySelector('details.hs-menu[open]')) return;
    if (!e.target.closest('details.hs-menu[open]')) closeMenus();
  }, true);
  // La finestra cambia: il riquadro resta accanto al suo pulsante.
  window.addEventListener('resize', () => { for (const d of document.querySelectorAll('details.hs-menu[open]')) place(d); });
}

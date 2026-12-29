/* global HSW_CONFIG, HSW_I18N, Settings, DocumentStore, Editor, UI, ImageTools, PLACEHOLDER_TEXT,
          settings, docs, ui, editor, stats, pagination */
/*
 * Hi-Storia Writer — estensione di Typewriter Web.
 *
 * Questo file viene caricato DOPO app.js (upstream, non modificato) e PRIMA
 * che l'app si avvii (boot su DOMContentLoaded). Non modifica il core: lo
 * estende attraverso punti di aggancio espliciti, elencati in custom/compat.json
 * e verificati dalla build. Se un aggancio manca, la funzione corrispondente
 * viene saltata e il problema registrato in window.HSW.problems (visibile in
 * console e controllato dai test), senza bloccare l'editor.
 *
 * Sezioni:
 *   1. Utilità e traduzione
 *   2. Agganci al core (impostazioni predefinite, testi dinamici, nuove voci)
 *   3. Correzioni mirate (esportazione Markdown/TXT, nomi file, date)
 *   4. Layout e accessibilità (riorganizzazione della barra, icone, focus)
 *   5. Funzioni aggiunte (titolo, Apri file, pannello "I tuoi dati", aggiornamenti)
 */
(function () {
  'use strict';

  // ====================================================================
  // 1. UTILITÀ E TRADUZIONE
  // ====================================================================
  const CFG = HSW_CONFIG;
  const I18N = HSW_I18N;
  const interfaceKey = 'voceversa-interface';
  const writingKey = 'voceversa-spelling';
  const browserLanguage = /^en\b/i.test(navigator.language) ? 'en' : 'it';
  function preference(key, fallback) {
    try {
      const value = localStorage.getItem(key);
      if (value === 'it' || value === 'en') return value;
    } catch { /* Il browser può bloccare la memoria locale. */ }
    return fallback;
  }
  CFG.lang = preference(interfaceKey, browserLanguage);
  const english = CFG.lang === 'en';
  document.documentElement.lang = CFG.lang;
  // Solo il modello statico, prima dell'avvio del core. Le stringhe interpolate
  // sono dati: non vengono cercate nel dizionario né interpretate due volte.
  for (const element of document.querySelectorAll('[data-vv-en]')) {
    if (english) for (const [key, value] of Object.entries(JSON.parse(element.dataset.vvEn))) {
      if (/^\d+$/.test(key)) element.childNodes[Number(key)].nodeValue = value;
      else element.setAttribute(key, value);
    }
    element.removeAttribute('data-vv-en');
  }
  if (english) {
    for (const { selector, mode, html } of I18N.blocks) {
      const block = document.querySelector(selector);
      if (mode === 'outer') block.outerHTML = html;
      else block.innerHTML = html;
    }
    CFG.extraThemes.find(theme => theme.id === 'hi-storia-notte').label = 'Hi-Storia night';
    CFG.extraFonts[0][1] = 'Source Serif (serif, recommended)';
    document.querySelector('meta[name=description]').content = 'Write, record and edit audio stories in your browser.';
  }
  function uiText(parts, ...values) {
    if (typeof parts === 'string') return english ? I18N.english[parts] ?? parts : parts;
    if (!english) return parts.reduce((s, part, i) => s + values[i - 1] + part);
    const key = parts.reduce((s, part, i) => s + '{' + (i - 1) + '}' + part);
    return (I18N.english[key] ?? key).replace(/\{(\d+)\}/g, (_, i) => String(values[i]));
  }
  const problems = [];
  const HSW = (window.HSW = { config: CFG, problems, version: CFG.editionVersion,
    uiText, sampleLabels: english ? I18N.samples : null, writingLanguage: preference(writingKey, CFG.lang) });

  function problem(msg) {
    problems.push(msg);
    console.warn('[Hi-Storia Writer] ' + msg);
  }
  // Le classi del core sono dichiarazioni globali "class"/"const": visibili da
  // questo script per nome, ma non come proprietà di window. Niente eval (CSP).
  const CORE = {
    Settings: typeof Settings !== 'undefined',
    DocumentStore: typeof DocumentStore !== 'undefined',
    Editor: typeof Editor !== 'undefined',
    UI: typeof UI !== 'undefined',
    ImageTools: typeof ImageTools !== 'undefined',
    PLACEHOLDER_TEXT: typeof PLACEHOLDER_TEXT !== 'undefined'
  };
  const has = name => !!CORE[name];

  const PATTERNS = (I18N.patterns || []).map(p => ({ re: new RegExp(p.match), to: p.replace }));
  // In inglese i messaggi del core restano i suoi, tranne dove non dicono che cosa va perso o che cosa c'è nel file.
  const CORE_EN = {
    'This will permanently delete all your documents. This cannot be undone.': 'All documents in this browser will be permanently deleted, with their scores, recordings and journals. Only a .vove project or collection keeps everything: .html copies and .json backups contain text only.',
    'Are you sure you want to delete this document?': 'This document will be deleted from this browser, with its score, recordings and journal. Unless you exported its project (.vove), they will be lost.',
    'Exported all documents': 'Text backup downloaded: it does not include scores, recordings or journals'
  };
  function t(s) {
    if (s == null) return s;
    if (english) return Object.prototype.hasOwnProperty.call(CORE_EN, s) ? CORE_EN[s] : s;
    const str = String(s);
    if (Object.prototype.hasOwnProperty.call(I18N.runtime, str)) return I18N.runtime[str];
    for (const p of PATTERNS) if (p.re.test(str)) return str.replace(p.re, p.to);
    return str;
  }
  HSW.t = t;
  const UNTITLED = t('Untitled');
  const emit = (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail }));
  const UPSTREAM_WELCOME_TITLE = 'Welcome to Typewriter Web';

  /** Sostituisce un metodo dopo aver verificato che esista. */
  function wrap(owner, ownerName, name, factory) {
    if (!owner || typeof owner[name] !== 'function') {
      problem(uiText`Aggancio mancante: ${ownerName}.${name}`);
      return false;
    }
    const orig = owner[name];
    owner[name] = factory(orig);
    owner[name].hswOriginal = orig;
    return true;
  }
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  /** true se un modulo ha preso in carico il cambio di documento (lo farà dopo una decisione). */
  const docChangeGuarded = proceed => !!(HSW.docChangeGuard && HSW.docChangeGuard(proceed));
  let adding = Promise.resolve();
  /**
   * Un file che si è finito di leggere, o un esempio, si aggiunge quando il precedente è scritto e aperto. Due insieme no: finito
   * il primo si apre il documento che si vede, cioè il secondo, e il suo progetto, scritto a metà, si leggerebbe vuoto.
   */
  HSW.addInTurn = add => {
    const job = adding.then(add);
    adding = job.catch(() => {});
    return job;
  };
  /**
   * La domanda di prima, per un file (o più testi insieme) che si è finito di leggere: quando lo si è scelto poteva non esserci
   * nulla da decidere, ma intanto si può aver cominciato una modifica. Si fa subito prima di aggiungere il documento; la
   * risposta è false se si preferisce restare, e allora il file non si apre.
   */
  HSW.mayOpen = names => new Promise(go => {
    const what = names.length === 1 ? uiText`aprire «${names[0]}»` : uiText('aprire i file scelti');
    if (!(HSW.docChangeGuard && HSW.docChangeGuard(() => go(true), what, () => go(false)))) go(true);
  });
  function h(tag, attrs, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'html') e.innerHTML = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children) if (c != null) e.append(c);
    return e;
  }
  const escapeHtml = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // Icone SVG (tratto, 24×24). pointer-events:none in CSS: il clic arriva
  // sempre al pulsante, come si aspetta il codice upstream.
  const ICONS = {
    sidebar: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    open: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v5M9.5 13.5 12 16l2.5-2.5"/>',
    export: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
    stats: '<path d="M4 20V11M10 20V5M16 20v-6M21 20H3"/>',
    fullscreen: '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>',
    hide: '<path d="m18 15-6-6-6 6"/>',
    settings: '<path d="M3 6h11M18 6h3M3 12h3M10 12h11M3 18h13M20 18h1"/><circle cx="16" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
    focus: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.3 9.2a2.8 2.8 0 0 1 5.4 1c0 1.9-2.7 2.4-2.7 4"/><path d="M12 17.5h.01"/>',
    lock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
    prev: '<path d="m15 18-6-6 6-6"/>',
    next: '<path d="m9 18 6-6-6-6"/>',
    jump: '<path d="M4 12h12M12 6l6 6-6 6M20 5v14"/>',
    quote: '<path d="M10 7H6.5A1.5 1.5 0 0 0 5 8.5V12h5V7zM10 12c0 3-1.5 5-4 5.5M19 7h-3.5A1.5 1.5 0 0 0 14 8.5V12h5V7zM19 12c0 3-1.5 5-4 5.5"/>',
    alignLeft: '<path d="M4 6h16M4 12h10M4 18h13"/>',
    alignCenter: '<path d="M4 6h16M7 12h10M5.5 18h13"/>',
    alignRight: '<path d="M4 6h16M10 12h10M7 18h13"/>',
    alignJustify: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    bullet: '<path d="M10 6h10M10 12h10M10 18h10"/><circle cx="5" cy="6" r="1.2"/><circle cx="5" cy="12" r="1.2"/><circle cx="5" cy="18" r="1.2"/>',
    numbered: '<path d="M10 6h10M10 12h10M10 18h10M4 4.5l1.5-1v5M4 8.5h3M4 14.5c.3-.9 2.8-1 2.8.6 0 1.2-2.8 2-2.8 3.4h3"/>',
    outdent: '<path d="M21 6H3M21 12h-9M21 18h-9M7 9l-3 3 3 3"/>',
    indent: '<path d="M21 6H3M21 12h-9M21 18h-9M4 9l3 3-3 3"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
    table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16M15 4v16"/>',
    clear: '<path d="M5 7V5h14v2M9 19h5M12.5 5 10 19M15 14l5 5M20 14l-5 5"/>',
    docs: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
    edit: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/>',
    shield: '<path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z"/>',
    computer: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    transfer: '<path d="M4 8h13l-3-3M20 16H7l3 3"/>',
    download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
    print: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
    share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="m8.2 10.8 7.6-4.4M8.2 13.2l7.6 4.4"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    markdown: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 15V9l2.5 3L12 9v6M16.5 9v6M14.5 13l2 2 2-2"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    scissors: '<circle cx="6" cy="6" r="2.6"/><circle cx="6" cy="18" r="2.6"/><path d="M8.2 7.6 20 17M8.2 16.4 20 7M12.6 12h.01"/>',
    more: '<circle cx="12" cy="5" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="12" cy="19" r="1.3"/>',
    install: '<path d="M12 3v11M7.5 9.5 12 14l4.5-4.5"/><rect x="4" y="16" width="16" height="5" rx="1.5"/>',
    palette: '<path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.8 1.8-1.7 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.8-1.7 1.7-1.7H16a5 5 0 0 0 5-5c0-4-4-7.2-9-7.2Z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.01"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 3 2.5 15 0 18M12 3c-2.5 3-2.5 15 0 18"/>'
  };
  function icon(name) {
    return `<svg class="hsw-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg>`;
  }
  HSW.icon = icon;

  // ====================================================================
  // 2. AGGANCI AL CORE
  // ====================================================================

  // 2.1 Impostazioni predefinite dell'edizione (prima esecuzione e "Ripristina").
  if (has('Settings')) {
    wrap(Settings.prototype, 'Settings', 'load', orig => function () {
      Object.assign(this.defaults, CFG.defaults);
      this.data = { ...this.defaults };
      return orig.apply(this, arguments);
    });
    // «Ripristina le impostazioni» vale anche per quelle aggiunte da Studio nello stesso pannello.
    wrap(Settings.prototype, 'Settings', 'reset', orig => function () {
      const r = orig.apply(this, arguments);
      emit('hsw:settingsreset', {});
      return r;
    });
  } else problem(uiText('Classe Settings non trovata'));

  // 2.2 Documenti: titolo predefinito e documento di benvenuto nella lingua scelta.
  const WELCOME_TITLE = uiText('Benvenuto in VoceVersa');
  const WELCOME_HTML =
    uiText('<p>Con VoceVersa <strong>scrivi un testo</strong>, lo <strong>interpreti con la tua voce</strong> e ne fai una <strong>composizione sonora</strong>. Puoi fermarti alla scrittura oppure arrivare fino al racconto sonoro finito.</p>') +
    uiText('<p>Questa pagina è una breve guida. Puoi cancellarla e cominciare qui, oppure creare un <strong>nuovo documento</strong> dall\'elenco dei documenti (il logo in alto a sinistra, o il titolo accanto).</p>') +
    uiText('<h2>I tre ambienti</h2>') +
    uiText('<ol><li><p><strong>Scrittura.</strong> Scrivi e rivedi il testo. Il pulsante <em>Partitura</em>, a destra nella barra degli strumenti, apre un pannello con due schede:</p>') +
    uiText('<ul><li><em>Partitura</em>: dividi il testo in <strong>brani</strong>, le parti da leggere e registrare una alla volta, e aggiungi le <strong>indicazioni di regia</strong>: come leggere, pause, effetti sonori, ambienti;</li>') +
    uiText('<li><em>Appunti</em>: dubbi, verifiche, termini e pronuncia, per capire il testo e prepararne la lettura.</li></ul>') +
    uiText('<p>Brani, indicazioni e appunti non entrano nel testo né nelle sue esportazioni.</p></li>') +
    uiText('<li><p><strong>Registrazione.</strong> Leggi un brano alla volta dal copione, con le indicazioni di regia accanto al testo. Registri con il microfono (oppure importi un file audio), riascolti le take e scegli quella da tenere.</p></li>') +
    uiText('<li><p><strong>Montaggio.</strong> Voci, effetti e ambienti si dispongono sulla linea del tempo seguendo la Partitura. Ascolti, sposti, regoli volumi e dissolvenze, poi esporti l\'audio in MP3 o WAV.</p></li></ol>') +
    uiText('<p>Per vedere come funziona prima di cominciare: apri la <em>Partitura</em> e scegli <em>Apri un esempio con tre brani</em>.</p>') +
    uiText('<h2>I tuoi dati restano qui</h2>') +
    uiText('<ul><li><strong>Salvataggio automatico.</strong> Testo, partitura e registrazioni vengono salvati mentre lavori, in questo browser e su questo computer. Niente viene inviato a un server.</li>') +
    uiText('<li><strong>Esporta.</strong> Dal pulsante in alto a destra: il documento (Word, PDF, Markdown, testo semplice, copia .html), l\'audio finito, oppure il <em>progetto</em> (.vove), da riaprire con <em>Apri</em> su un altro computer per continuare a lavorarci, oppure una <em>raccolta</em> con più progetti in un solo file.</li>') +
    uiText('<li><strong>Computer condivisi.</strong> Quando hai finito, esporta il tuo lavoro ed eliminalo da questo browser dal pannello <em>I tuoi dati</em>, in basso.</li></ul>') +
    uiText('<p>La guida completa è nel menu in alto a destra.</p>');

  if (has('DocumentStore')) {
    wrap(DocumentStore.prototype, 'DocumentStore', 'create', orig => function (title, html) {
      if (title === UPSTREAM_WELCOME_TITLE) { title = WELCOME_TITLE; html = WELCOME_HTML; }
      // «Elimina tutti i documenti» svuota l'elenco e ne crea uno vuoto senza toccare `currentId`: così si
      // distingue dalla prima apertura, dall'ultimo documento eliminato e da un backup senza documenti.
      if (!this.docs.length && this.currentId) emit('hsw:alldeleted', {});
      const d = orig.call(this, title || UNTITLED, html);
      // Ogni cambio del documento corrente viene segnalato (anche "Nuovo",
      // che nel core non passa da loadCurrentDoc).
      queueMicrotask(() => emit('hsw:doc', { id: this.currentId }));
      return d;
    });
    // Eventi per i moduli che conservano dati legati ai documenti (Studio).
    // Il core salva i documenti in localStorage e, se fallisce, lo segnala solo
    // con una notifica. Verifichiamo che la scrittura sia davvero avvenuta.
    wrap(DocumentStore.prototype, 'DocumentStore', 'save', orig => function () {
      if (left) return; // pagina ripristinata dalla cache, in attesa del reload
      const r = orig.apply(this, arguments);
      let ok = false;
      try {
        const cur = this.current;
        const stored = localStorage.getItem('tw-docs') || '';
        ok = !cur || stored.includes(`"modified":${cur.modified}`);
      } catch (e) { ok = false; }
      saveState.doc = ok ? 'saved' : 'failed';
      renderSaveStatus();
      return r;
    });
    wrap(DocumentStore.prototype, 'DocumentStore', 'select', orig => function (id) {
      const before = this.currentId;
      const r = orig.apply(this, arguments);
      if (this.currentId !== before) queueMicrotask(() => emit('hsw:doc', { id: this.currentId }));
      return r;
    });
    // Eliminando il documento aperto il core ne mostra un altro senza passare da `select`: anche qui la storia
    // di Annulla riparte dal testo che compare (altrimenti vi scriverebbe quello eliminato) e il cambio viene
    // segnalato, appena il foglio lo mostra.
    wrap(DocumentStore.prototype, 'DocumentStore', 'delete', orig => function (id) {
      const before = this.currentId;
      const r = orig.apply(this, arguments);
      emit('hsw:docdeleted', { id });
      if (this.currentId !== before) {
        this.resetHistory(this.current.content);
        queueMicrotask(() => emit('hsw:doc', { id: this.currentId }));
      }
      return r;
    });
    // Lo stesso per un backup che sostituisce tutti i documenti: senza avviso Studio resterebbe sul progetto di prima.
    wrap(DocumentStore.prototype, 'DocumentStore', 'importAll', orig => function () {
      const r = orig.apply(this, arguments);
      this.resetHistory(this.current.content);
      queueMicrotask(() => emit('hsw:doc', { id: this.currentId }));
      return r;
    });
    // Riaprendo la pagina il core legge i documenti e lascia vuota la storia di Annulla: la prima modifica ne diventava l'inizio, e non si
    // annullava più nemmeno se era tutto il testo cancellato. Anche qui parte dal testo che compare.
    wrap(DocumentStore.prototype, 'DocumentStore', 'load', orig => function () {
      const r = orig.apply(this, arguments);
      this.resetHistory(this.current.content);
      return r;
    });
    wrap(DocumentStore.prototype, 'DocumentStore', 'rename', orig => function (id, title) {
      const tt = (title || '').trim();
      return orig.call(this, id, tt && tt !== 'Untitled' ? tt : UNTITLED);
    });
  } else problem(uiText('Classe DocumentStore non trovata'));

  // 2.3 Editor: segnaposto, lingua del correttore, etichetta accessibile.
  if (has('Editor')) {
    wrap(Editor.prototype, 'Editor', 'render', orig => function () {
      const r = orig.apply(this, arguments);
      const c = this.editorEl;
      if (c) {
        c.setAttribute('data-placeholder', t(has('PLACEHOLDER_TEXT') ? PLACEHOLDER_TEXT : c.getAttribute('data-placeholder')));
        c.setAttribute('lang', HSW.writingLanguage);
        c.setAttribute('spellcheck', 'true');
        c.setAttribute('aria-label', uiText('Testo del documento'));
      }
      emit('hsw:render', {});
      return r;
    });
    // Il core porta il fuoco sul foglio con dei timer (700 ms dopo l'avvio,
    // 100 ms dopo un cambio di documento) e mette il cursore in fondo al testo:
    // serve a chi apre e comincia a scrivere. Ma se la persona l'ha già messo nel
    // testo, resta dov'è: altrimenti le lettere che sta scrivendo finirebbero in
    // fondo al documento.
    let placed = false;
    const inText = e => { const text = editor && editor.editorEl; if (text && text.contains(e.target)) placed = true; };
    for (const type of ['pointerdown', 'keydown', 'beforeinput']) document.addEventListener(type, inText, true);
    document.addEventListener('focusin', e => { if (e.target.closest('#settingsPanel')) placed = true; }); // o nelle Impostazioni, appena aperte
    document.addEventListener('hsw:doc', () => { placed = false; }); // un altro testo (ogni timer del core è seguito da questo avviso)
    // Lo stesso se l'utente sta scrivendo in un altro campo (titolo, ricerca,
    // moduli di Studio, il Diario che aspetta il progetto): le lettere finirebbero nel documento.
    // E se davanti c'è una finestra o un menu: «aperto con suoni mancanti» compare da sola, proprio in quei 100 ms.
    wrap(Editor.prototype, 'Editor', 'focus', orig => function () {
      if (placed) return;
      const a = document.activeElement;
      const typingElsewhere = a && a !== document.body && a !== this.editorEl &&
        (a.matches('input:not([type=button]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]), textarea, select, #hsDiary') ||
         (a.isContentEditable && !(this.editorEl && this.editorEl.contains(a))));
      if (typingElsewhere || $('.modal.open, .hsw-pop')) return;
      const r = orig.apply(this, arguments);
      emit('hsw:caret', {}); // questo cursore non l'ha messo la persona: chi lo segue (la Partitura) deve saperlo
      return r;
    });
    // Annulla/ripeti e cambio di documento sostituiscono il contenuto tramite
    // il setter "value", senza passare da _onInput.
    const valueDesc = Object.getOwnPropertyDescriptor(Editor.prototype, 'value');
    if (valueDesc && valueDesc.set) {
      Object.defineProperty(Editor.prototype, 'value', {
        ...valueDesc,
        set(v) { valueDesc.set.call(this, v); emit('hsw:input', { replaced: true }); }
      });
    } else problem(uiText('Aggancio mancante: Editor.value'));
    // Lo stato di salvataggio è gestito da renderSaveStatus (scritture verificate),
    // non dal timer del core che dichiarava "Saved" dopo 800 ms.
    wrap(Editor.prototype, 'Editor', 'updateSaveStatus', () => function () {});
    wrap(Editor.prototype, 'Editor', '_onInput', orig => function () {
      const r = orig.apply(this, arguments);
      if (!this._suspendInput) emit('hsw:input', {});
      return r;
    });
  } else problem(uiText('Classe Editor non trovata'));

  // 2.3 bis Annulla e Ripeti: il cursore. Il core riscrive tutto il foglio, e la sua cronologia ricorda i testi ma non dove si era: il
  //     cursore finiva all'inizio del documento, con ciò che si scriveva dopo. Ogni passo ricorda ora la selezione prima e dopo la modifica.
  //     Un punto è ciò che lo precede (lettere, a capo, immagini), non un nodo: nel foglio riscritto i nodi sono altri, e non sempre gli
  //     stessi (intorno a un elenco appena creato compaiono due paragrafi vuoti, dove non si scrive).
  if (has('DocumentStore') && has('UI')) {
    const steps = []; // uno per ogni testo di docs.history: { before, after }
    let seen = null;  // la selezione del foglio, l'ultima volta che c'era: mentre arriva una modifica è ancora quella di prima
    const BOX = 'td, th, li', PLACE = `br, hr, img, :is(${BOX}):empty`; // senza testo, ma occupano un posto; in una cella o voce vuota si scrive
    /** Quanto c'è fra l'inizio di box e un punto. */
    const count = (box, node, offset) => {
      const r = document.createRange();
      r.setStart(box, 0); r.setEnd(node, offset);
      return r.toString().length + [...box.querySelectorAll(PLACE)].filter(x => r.intersectsNode(x)).length;
    };
    /** Un punto del foglio: quanto lo precede, e se sta con ciò che segue (l'inizio di una riga non è la fine di quella sopra). */
    const measure = (node, offset) => ({ n: count(editor.editorEl, node, offset), next: node.nodeType === 3 ? !offset : !node.matches(PLACE) && !count(node, node, offset) });
    /** Lo stesso punto nel foglio com'è adesso. */
    const point = ({ n, next }) => {
      const root = editor.editorEl, walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      while (walk.nextNode()) {
        const x = walk.currentNode, text = x.nodeType === 3, size = text ? x.length : +x.matches(PLACE);
        if (size && (next ? n < size : n <= size)) return text ? [x, n] : x.matches(BOX) ? [x, 0] : [x.parentNode, [...x.parentNode.childNodes].indexOf(x) + n];
        n -= size;
      }
      return [root, root.childNodes.length];
    };
    const look = () => {
      const root = editor && editor.editorEl, g = getSelection();
      const r = g.rangeCount ? g.getRangeAt(0) : null; // non anchorOffset: in WebKit, appena riscritto il foglio, può indicare un punto che non c'è
      if (root && r && root.contains(r.startContainer) && root.contains(r.endContainer)) seen = [measure(r.startContainer, r.startOffset), measure(r.endContainer, r.endOffset)];
      return seen;
    };
    document.addEventListener('selectionchange', look);
    document.addEventListener('beforeinput', look, true); // il cursore può essersi appena spostato: selectionchange arriva dopo
    wrap(DocumentStore.prototype, 'DocumentStore', 'pushHistory', orig => function () {
      const at = this.historyIndex, was = this.history[at], before = seen;
      const r = orig.apply(this, arguments);
      if (this.history[this.historyIndex] === was) return r; // lo stesso testo non è un passo
      steps.length = at + 1; // ciò che si poteva ripetere non c'è più
      steps.push({ before, after: look() });
      if (steps.length > this.history.length) steps.shift(); // la cronologia è piena: il core ha tolto il primo testo
      return r;
    });
    for (const [name, side] of [['undo', 'before'], ['redo', 'after']]) {
      wrap(UI.prototype, 'UI', name, orig => function () {
        const from = docs.historyIndex, r = orig.apply(this, arguments), to = docs.historyIndex;
        const spot = from !== to && steps[Math.max(from, to)] && steps[Math.max(from, to)][side];
        if (!spot) return r;
        const active = document.activeElement, [a, b] = spot.map(point);
        getSelection().setBaseAndExtent(...a, ...b);
        if (document.activeElement !== active) active.focus({ preventScroll: true }); // la selezione si porta dietro il fuoco: chi ha premuto un pulsante resta lì
        // Se la modifica è fuori vista ci si arriva: altrimenti non si vedrebbe né che cosa è cambiato né dov'è il cursore.
        const caret = document.createRange(), scroll = $('#paperScroll'), box = scroll.getBoundingClientRect();
        caret.setStart(...b);
        const line = caret.getClientRects()[0] || (b[0].nodeType === 1 ? b[0] : b[0].parentNode).getBoundingClientRect();
        if (line.bottom < box.top || line.top > box.bottom) scroll.scrollTop += (line.top + line.bottom - box.top - box.bottom) / 2;
        editor.updatePosition();
        return r;
      });
    }
  }

  // 2.4 Interfaccia: messaggi, temi, caratteri, suoni, elenchi dei documenti.
  if (has('UI')) {
    const P = UI.prototype;
    // Il core (Editor.updateSaveStatus) chiama ui.updateDocTabs() e
    // ui.updateDocList(), metodi che non esistono: TypeError a ogni pausa
    // di scrittura. Li definiamo come alias, solo se ancora assenti.
    if (typeof P.updateDocTabs !== 'function') P.updateDocTabs = function () { return this.renderDocTabs(); };
    if (typeof P.updateDocList !== 'function') P.updateDocList = function () { return this.renderDocList(); };

    // Esc chiude una cosa per volta, e il core comincia dalle Impostazioni. Ma una finestra sta sempre davanti, anche quando l'ha aperta un
    // loro comando: si chiude prima lei, come con ✕, e il fuoco torna a quel comando.
    wrap(P, 'UI', 'handleShortcuts', orig => function (e) {
      const front = e.key === 'Escape' && $$('.modal.open').pop();
      if (!front) return orig.call(this, e);
      front.querySelector('.modal-header button').click();
    });

    // Cambio di documento: un modulo aggiuntivo (Studio) può chiedere prima
    // una decisione all'utente (es. una modifica non salvata). Se la chiede,
    // il cambio avviene solo dopo, chiamando di nuovo l'operazione.
    wrap(P, 'UI', 'handleTabClick', orig => function (e) {
      const t = e.target.closest && e.target.closest('.doc-tab');
      if (t && !e.target.classList.contains('doc-tab-close') && t.dataset.id !== docs.currentId && docChangeGuarded(() => orig.call(this, e))) return;
      return orig.call(this, e);
    });
    wrap(P, 'UI', 'handleDocListClick', orig => function (e) {
      const it = e.target.closest && e.target.closest('.doc-item');
      if (it && e.target.title !== 'Delete' && e.target.title !== 'Rename' && it.dataset.id !== docs.currentId && docChangeGuarded(() => orig.call(this, e))) return;
      return orig.call(this, e);
    });
    wrap(P, 'UI', 'createNewDoc', orig => function () {
      if (docChangeGuarded(() => orig.apply(this, arguments))) return;
      return orig.apply(this, arguments);
    });
    // Un backup che sostituisce tutto cambia anche il documento aperto.
    wrap(P, 'UI', 'importJson', orig => function (file) {
      if (file && docChangeGuarded(() => orig.call(this, file))) { $('#importFile').value = ''; return; } // lo stesso file si può scegliere di nuovo
      return orig.call(this, file);
    });

    wrap(P, 'UI', 'notify', orig => function (type, message) {
      return orig.call(this, type, t(message));
    });

    wrap(P, 'UI', 'populateThemes', orig => function () {
      const r = orig.apply(this, arguments);
      const grid = $('#themeGrid');
      if (!grid) return r;
      grid.setAttribute('role', 'radiogroup');
      grid.setAttribute('aria-label', uiText('Tema della superficie di scrittura'));
      for (const th of CFG.extraThemes.slice().reverse()) {
        const sw = h('div', { class: `theme-swatch sw-${th.id}`, title: th.label, onclick: () => this.setTheme(th.id) });
        sw.innerHTML = '<div class="theme-swatch-bg"></div><div class="theme-swatch-preview">Aa</div>';
        grid.prepend(sw);
      }
      for (const sw of grid.querySelectorAll('.theme-swatch')) {
        const id = [...sw.classList].find(c => c.startsWith('sw-')).slice(3);
        const extra = CFG.extraThemes.find(x => x.id === id);
        const label = extra ? extra.label : t(id);
        sw.title = label;
        sw.setAttribute('aria-label', label);
        sw.setAttribute('role', 'radio');
        sw.setAttribute('tabindex', '0');
        sw.dataset.hswActivate = '';
        sw.setAttribute('aria-checked', String(settings.get('theme') === id));
      }
      return r;
    });

    wrap(P, 'UI', 'setTheme', orig => function (theme) {
      const r = orig.apply(this, arguments);
      const extra = CFG.extraThemes.find(x => x.id === theme);
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta && extra) meta.content = extra.metaColor;
      const DARK_DESKS = ['hi-storia-notte', 'dark', 'midnight', 'forest', 'retro', 'blueprint', 'cyberpunk'];
      document.body.dataset.hswChrome = DARK_DESKS.includes(theme) ? 'dark' : 'light';
      for (const sw of $$('#themeGrid .theme-swatch')) sw.setAttribute('aria-checked', String(sw.classList.contains('sw-' + theme)));
      return r;
    });

    wrap(P, 'UI', 'populateFontSelects', orig => function () {
      const r = orig.apply(this, arguments);
      for (const sel of [$('#fontSelect'), $('#fontSelectS')]) {
        if (!sel) continue;
        for (const o of sel.options) o.textContent = t(o.textContent);
        for (const [value, label] of CFG.extraFonts.slice().reverse()) {
          if (![...sel.options].some(o => o.value === value)) sel.prepend(h('option', { value }, label));
        }
        sel.value = settings.get('fontFamily');
        if (sel.selectedIndex < 0) sel.selectedIndex = 0;
      }
      return r;
    });

    wrap(P, 'UI', 'populateSoundSelects', orig => function () {
      const r = orig.apply(this, arguments);
      for (const sel of [$('#soundSelect'), $('#soundSelectS')]) {
        if (sel) for (const o of sel.options) o.textContent = t(o.textContent);
      }
      return r;
    });

    // Schede e lista documenti: traduzione, accessibilità da tastiera.
    wrap(P, 'UI', 'renderDocTabs', orig => function () {
      const r = orig.apply(this, arguments);
      const tabs = $('#docTabs');
      if (tabs) {
        tabs.setAttribute('role', 'tablist');
        tabs.setAttribute('aria-label', uiText('Documenti aperti'));
        for (const tab of tabs.querySelectorAll('.doc-tab')) {
          const name = tab.querySelector('.doc-tab-name');
          if (name && name.textContent === 'Untitled') name.textContent = UNTITLED;
          const active = tab.classList.contains('active');
          tab.setAttribute('role', 'tab');
          tab.setAttribute('aria-selected', String(active));
          tab.setAttribute('tabindex', active ? '0' : '-1');
          tab.dataset.hswActivate = '';
          const close = tab.querySelector('.doc-tab-close');
          if (close) { close.title = uiText('Elimina documento'); close.setAttribute('aria-hidden', 'true'); }
        }
      }
      syncTitleField();
      return r;
    });

    wrap(P, 'UI', 'renderDocList', orig => function () {
      const r = orig.apply(this, arguments);
      for (const item of $$('#docList .doc-item')) {
        const title = item.querySelector('.doc-item-title');
        if (title && title.textContent === 'Untitled') title.textContent = UNTITLED;
        const meta = item.querySelector('.doc-item-meta');
        if (meta) meta.textContent = t(meta.textContent);
        item.setAttribute('role', 'button');
        item.setAttribute('tabindex', '0');
        item.setAttribute('aria-current', String(item.classList.contains('active')));
        item.dataset.hswActivate = '';
        for (const b of item.querySelectorAll('.doc-item-action')) {
          const up = b.getAttribute('title');
          if (!up || b.dataset.hswUpstreamTitle) continue;
          // Il core riconosce l'azione dal title inglese ("Rename"/"Delete"):
          // lo conserviamo in data-* e lo ripristiniamo durante il clic.
          b.dataset.hswUpstreamTitle = up;
          b.title = t(up);
          b.setAttribute('aria-label', `${t(up)}: ${title ? title.textContent : ''}`);
          b.innerHTML = icon(up === 'Delete' ? 'trash' : 'edit');
        }
      }
      return r;
    });

    wrap(P, 'UI', 'loadCurrentDoc', orig => function () {
      const r = orig.apply(this, arguments);
      syncTitleField();
      emit('hsw:doc', { id: docs.currentId });
      return r;
    });

    // Esportazione TXT: elenchi e tabelle leggibili (vedi sezione 3).
    wrap(P, 'UI', 'exportTxt', () => function () {
      if (!docs.current) return;
      downloadFile(slugify(docs.current.title) + '.txt', htmlToPlainText(docs.current.content), 'text/plain;charset=utf-8');
      this.closeExport();
      this.notify('success', 'Exported as TXT');
    });
  } else problem(uiText('Classe UI non trovata'));

  // 2.5 Strumenti immagine: etichette.
  if (has('ImageTools')) {
    wrap(ImageTools, 'ImageTools', 'buildUI', orig => function () {
      const r = orig.apply(this, arguments);
      if (this.toolbarEl) {
        const aria = { S: uiText('Piccola'), M: uiText('Media'), L: uiText('Grande') };
        this.toolbarEl.setAttribute('role', 'toolbar');
        this.toolbarEl.setAttribute('aria-label', uiText('Immagine'));
        for (const b of this.toolbarEl.querySelectorAll('button')) {
          const k = b.textContent;
          b.textContent = t(k);
          if (aria[k]) { b.title = aria[k]; b.setAttribute('aria-label', aria[k]); }
        }
      }
      return r;
    });
  } else problem(uiText('Oggetto ImageTools non trovato'));

  // 2.6 Finestre di dialogo native usate dal core (collegamento, rinomina).
  const nativePrompt = window.prompt.bind(window);
  window.prompt = (message, def) => nativePrompt(t(message), def);

  // 2.7 Testi impostati dal core su elementi dell'interfaccia (non sul
  //     documento): osservati e tradotti puntualmente.
  function localizeLive(sel) {
    const node = $(sel);
    if (!node) { problem(uiText`Elemento non trovato: ${sel}`); return; }
    const apply = () => {
      const cur = node.textContent;
      const tr = t(cur);
      if (tr !== cur) node.textContent = tr;
    };
    new MutationObserver(apply).observe(node, { childList: true, characterData: true, subtree: true });
    apply();
  }

  // ====================================================================
  // 2.8 STATO DI SALVATAGGIO
  //   Un unico indicatore per il documento (localStorage, sincrono, verificato)
  //   e per i moduli che scrivono altrove (Studio: IndexedDB, asincrono).
  //   Priorità: non riuscito > in corso > da salvare > salvato.
  // ====================================================================
  const saveState = { doc: 'saved', sources: new Map() }; // nome → { pending, dirty, error }
  const source = name => { if (!saveState.sources.has(name)) saveState.sources.set(name, { pending: 0, dirty: false, error: null }); return saveState.sources.get(name); };
  function aggregate() {
    const all = [...saveState.sources.values()];
    if (saveState.doc === 'failed') return { state: 'failed', detail: uiText('Il documento non è stato salvato: lo spazio del browser potrebbe essere esaurito.') };
    const failed = [...saveState.sources.entries()].find(([, v]) => v.error);
    if (failed) return { state: 'failed', detail: `${failed[0]}: ${failed[1].error.message || failed[1].error}`.replace(/\.?$/, '.') };
    if (all.some(v => v.pending > 0)) return { state: 'saving' };
    const dirty = [...saveState.sources.entries()].find(([, v]) => v.dirty);
    if (dirty) return { state: 'dirty', detail: typeof dirty[1].dirty === 'string' ? dirty[1].dirty : '' };
    return { state: 'saved' };
  }
  function renderSaveStatus() {
    const el = $('#saveStatus');
    if (!el) return;
    const a = aggregate();
    const text = { saved: uiText('✓ Salvato nel browser'), saving: uiText('● Salvataggio…'), dirty: uiText('● Modifiche da salvare'), failed: uiText('⚠ Salvataggio non riuscito') }[a.state];
    if (el.textContent !== text) el.textContent = text;
    el.dataset.state = a.state;
    el.classList.toggle('saving', a.state === 'saving' || a.state === 'dirty');
    el.title = a.state === 'saved' ? uiText('Documento e progetto sono salvati in questo browser')
      : a.state === 'saving' ? uiText('Scrittura in corso: attendi prima di chiudere la pagina')
        : a.state === 'dirty' ? (a.detail || uiText('Ci sono modifiche non ancora salvate'))
          : a.detail + uiText(' Esporta il lavoro per non perderlo.');
  }
  /** Registra una scrittura asincrona: lo stato torna "salvato" solo quando è confermata. */
  HSW.trackSave = (name, promise) => {
    const s = source(name);
    s.pending++; renderSaveStatus();
    return Promise.resolve(promise).then(v => { s.error = null; return v; }, e => { s.error = e || new Error(uiText('errore')); throw e; })
      .finally(() => { s.pending--; renderSaveStatus(); });
  };
  /** Modifiche esistenti ma non ancora affidate al salvataggio (es. registrazione in corso). */
  HSW.setDirty = (name, dirty) => { source(name).dirty = dirty; renderSaveStatus(); };
  /**
   * L'errore di trackSave finisce quando la stessa fonte salva qualcosa, qualunque cosa sia. Chi sa che cosa non si è salvato lo
   * dice qui: error finché è da salvare, null quando non lo è più (si è scaricato, buttato via, eliminato con il suo documento).
   */
  HSW.setFailed = (name, error) => { source(name).error = error; renderSaveStatus(); };
  HSW.saveStatus = () => aggregate();
  // Avviso di uscita solo quando qualcosa non è confermato: nessuna scrittura
  // viene avviata alla chiusura (non sarebbe garantita).
  window.addEventListener('beforeunload', e => {
    const a = aggregate();
    if (a.state !== 'saved') { e.preventDefault(); e.returnValue = ''; }
  });

  // ====================================================================
  // 3. CORREZIONI MIRATE A FUNZIONI GLOBALI DEL CORE
  //    (sostituzioni intere di funzioni piccole e autonome, dichiarate con
  //    "function" in app.js e quindi sovrascrivibili da window)
  // ====================================================================

  // 3.1 Nomi dei file: conserva le lettere accentate ("città" → "citta").
  window.slugify = function (str) {
    return (str || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || uiText('documento');
  };

  // 3.2 Date relative nella lingua scelta.
  window.formatDate = function (ts) {
    const diff = Date.now() - ts;
    if (diff < 60000) return uiText('adesso');
    if (diff < 3600000) return uiText`${Math.floor(diff / 60000)} min fa`;
    if (diff < 86400000) return uiText`${Math.floor(diff / 3600000)} h fa`;
    return new Date(ts).toLocaleDateString(uiText('it-IT'));
  };

  // 3.3 Nomi e intestazioni dei file di backup.
  if (typeof window.downloadFile === 'function') {
    const origDownload = window.downloadFile;
    window.downloadFile = function (filename, content, mime) {
      const today = new Date().toISOString().slice(0, 10);
      if (filename === 'typewriter-web-export.json') filename = `hi-storia-writer-backup-${today}.json`;
      if (filename === 'typewriter-web-all.txt') {
        filename = `hi-storia-writer-tutti-i-testi-${today}.txt`;
        if (typeof content === 'string') {
          content = content
            .replace(/^Typewriter Web Export - /, uiText('VoceVersa — esportazione del '))
            .replace(/\((\d+) words · modified ([^)]*)\)/g, uiText('($1 parole · modificato $2)'));
        }
      }
      if (/\.(txt|md)$/.test(filename) && typeof content === 'string' && !/charset/.test(mime || '')) {
        mime = (mime || 'text/plain') + ';charset=utf-8';
      }
      return origDownload.call(this, filename, content, mime);
    };
  } else problem(uiText('Funzione downloadFile non trovata'));

  // 3.4 Esportazione Markdown. L'originale trasforma il sottolineato in
  //     __testo__ (che in Markdown significa grassetto), numera gli elenchi
  //     come puntati e ignora citazioni, barrato e tabelle.
  function htmlToMarkdownHSW(html) {
    const root = document.createElement('div');
    root.innerHTML = html || '';
    const esc = s => s.replace(/\\/g, '\\\\').replace(/([*_`[\]])/g, '\\$1');

    function inline(node) {
      let out = '';
      node.childNodes.forEach(n => {
        if (n.nodeType === Node.TEXT_NODE) { out += esc(n.textContent.replace(/[\s ]+/g, ' ')); return; }
        if (n.nodeType !== Node.ELEMENT_NODE) return;
        const tag = n.tagName.toLowerCase();
        const mark = (a, b = a) => {
          const inner = inline(n);
          const m = inner.match(/^(\s*)([\s\S]*?)(\s*)$/);
          out += m[2] ? `${m[1]}${a}${m[2]}${b}${m[3]}` : inner;
        };
        if (tag === 'br') out += '  \n';
        else if (tag === 'strong' || tag === 'b') mark('**');
        else if (tag === 'em' || tag === 'i') mark('*');
        else if (tag === 'u') mark('<u>', '</u>');
        else if (tag === 's' || tag === 'strike' || tag === 'del') mark('~~');
        else if (tag === 'code') out += '`' + n.textContent + '`';
        else if (tag === 'a') out += `[${inline(n)}](${n.getAttribute('href') || ''})`;
        else if (tag === 'img') out += `![${esc(n.getAttribute('alt') || '')}](${n.getAttribute('src') || ''})`;
        else if (['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'blockquote', 'table'].includes(tag)) out += ' ' + inline(n) + ' ';
        else out += inline(n);
      });
      return out;
    }
    const clean = s => s.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();

    function list(node, depth) {
      const ordered = node.tagName.toLowerCase() === 'ol';
      const pad = '   '.repeat(depth);
      let i = 1, out = '';
      for (const li of node.children) {
        if (li.tagName.toLowerCase() !== 'li') continue;
        const marker = ordered ? `${i++}. ` : '- ';
        let text = '', nested = '';
        li.childNodes.forEach(c => {
          const tg = c.nodeType === 1 ? c.tagName.toLowerCase() : '';
          if (tg === 'ul' || tg === 'ol') nested += list(c, depth + 1);
          else if (c.nodeType === 1) { const tmp = document.createElement('span'); tmp.append(c.cloneNode(true)); text += inline(tmp); }
          else if (c.nodeType === 3) text += esc(c.textContent.replace(/[\s ]+/g, ' '));
        });
        out += pad + marker + clean(text).replace(/\n/g, '\n' + pad + '   ') + '\n' + nested;
      }
      return out;
    }
    function table(node) {
      const rows = [...node.querySelectorAll('tr')].map(tr => [...tr.children].map(td => clean(inline(td)).replace(/\|/g, '\\|').replace(/\n/g, ' ') || ' '));
      if (!rows.length) return '';
      const cols = Math.max(...rows.map(r => r.length));
      const line = r => '| ' + Array.from({ length: cols }, (_, i) => r[i] || ' ').join(' | ') + ' |';
      return [line(rows[0]), '| ' + Array(cols).fill('---').join(' | ') + ' |', ...rows.slice(1).map(line)].join('\n');
    }
    function blocks(container) {
      const out = [];
      let buf = '';
      const flush = () => { if (clean(buf)) out.push(clean(buf)); buf = ''; };
      container.childNodes.forEach(n => {
        if (n.nodeType === Node.TEXT_NODE) { buf += esc(n.textContent.replace(/[\s ]+/g, ' ')); return; }
        if (n.nodeType !== Node.ELEMENT_NODE) return;
        const tag = n.tagName.toLowerCase();
        const hm = /^h([1-6])$/.exec(tag);
        if (hm) { flush(); const tx = clean(inline(n)); if (tx) out.push('#'.repeat(+hm[1]) + ' ' + tx); }
        else if (tag === 'p' || tag === 'div') { flush(); const inner = n.querySelector('p,div,ul,ol,table,blockquote,h1,h2,h3') ? blocks(n) : clean(inline(n)); if (inner) out.push(inner); }
        else if (tag === 'ul' || tag === 'ol') { flush(); out.push(list(n, 0).replace(/\n$/, '')); }
        else if (tag === 'blockquote') { flush(); const inner = n.querySelector('p,div,ul,ol,h1,h2,h3') ? blocks(n) : clean(inline(n)); out.push(inner.split('\n').map(l => '> ' + l).join('\n').replace(/> $/gm, '>')); }
        else if (tag === 'table') { flush(); out.push(table(n)); }
        else if (tag === 'hr') { flush(); out.push('---'); }
        else if (tag === 'pre') { flush(); out.push('```\n' + n.textContent.replace(/\n$/, '') + '\n```'); }
        else { const tmp = document.createElement('span'); tmp.append(n.cloneNode(true)); buf += inline(tmp); }
      });
      flush();
      return out.join('\n\n');
    }
    return blocks(root).replace(/ /g, ' ').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }
  if (typeof window.htmlToMarkdown === 'function') window.htmlToMarkdown = htmlToMarkdownHSW;
  else problem(uiText('Funzione htmlToMarkdown non trovata'));
  HSW.htmlToMarkdown = htmlToMarkdownHSW;

  // 3.5 Testo semplice: righe vuote fra paragrafi, trattini negli elenchi,
  //     celle di tabella separate da tabulazioni (l'originale le incolla).
  function htmlToPlainText(html) {
    const root = document.createElement('div');
    root.innerHTML = html || '';
    const out = [];
    const txt = n => n.textContent.replace(/[\s ]+/g, ' ');
    function inline(node) {
      let s = '';
      node.childNodes.forEach(c => {
        if (c.nodeType === 3) s += txt(c);
        else if (c.nodeType === 1) {
          const tg = c.tagName.toLowerCase();
          if (tg === 'br') s += '\n';
          else if (tg === 'img') s += c.getAttribute('alt') ? `[${c.getAttribute('alt')}]` : '';
          else if (tg === 'a' && c.getAttribute('href') && c.textContent.trim() !== c.getAttribute('href')) s += inline(c) + ` (${c.getAttribute('href')})`;
          else s += inline(c);
        }
      });
      return s;
    }
    const trimLines = s => s.split('\n').map(l => l.trim()).join('\n').trim();
    function list(node, depth) {
      const ordered = node.tagName.toLowerCase() === 'ol';
      let i = 1;
      for (const li of node.children) {
        if (li.tagName.toLowerCase() !== 'li') continue;
        const copy = li.cloneNode(true);
        copy.querySelectorAll('ul,ol').forEach(x => x.remove());
        out.push('  '.repeat(depth) + (ordered ? `${i++}. ` : '- ') + trimLines(inline(copy)));
        li.querySelectorAll(':scope > ul, :scope > ol').forEach(x => list(x, depth + 1));
      }
      out.push('');
    }
    function walk(container) {
      let buf = '';
      const flush = () => { if (buf.trim()) out.push(trimLines(buf), ''); buf = ''; };
      container.childNodes.forEach(n => {
        if (n.nodeType === 3) { buf += txt(n); return; }
        if (n.nodeType !== 1) return;
        const tg = n.tagName.toLowerCase();
        if (tg === 'ul' || tg === 'ol') { flush(); list(n, 0); }
        else if (tg === 'table') {
          flush();
          n.querySelectorAll('tr').forEach(tr => out.push([...tr.children].map(td => trimLines(inline(td)).replace(/\n/g, ' ')).join('\t')));
          out.push('');
        } else if (tg === 'blockquote') { flush(); const s = trimLines(n.querySelector('p,div') ? n.innerText || n.textContent : inline(n)); out.push(s.split('\n').map(l => '    ' + l).join('\n'), ''); }
        else if (/^(p|div|h[1-6]|pre)$/.test(tg)) { flush(); if (n.querySelector('p,div,ul,ol,table')) walk(n); else { const s = trimLines(inline(n)); if (s) out.push(s, ''); } }
        else if (tg === 'br') buf += '\n';
        else buf += inline(n);
      });
      flush();
    }
    walk(root);
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }
  HSW.htmlToPlainText = htmlToPlainText;

  // ====================================================================
  // 4. LAYOUT E ACCESSIBILITÀ
  //    Riorganizza il markup upstream SPOSTANDO gli elementi (mai
  //    ricreandoli): id e gestori di eventi del core restano validi.
  // ====================================================================
  function setIcon(id, name, label, opts = {}) {
    const b = document.getElementById(id);
    if (!b) { problem(uiText`Pulsante non trovato: #${id}`); return null; }
    const tip = label || b.title;
    b.innerHTML = icon(name) + (opts.text ? `<span class="hsw-btn-label">${opts.text}</span>` : '');
    if (tip) { b.title = tip; b.setAttribute('aria-label', opts.text && !opts.ariaOnlyTip ? opts.text : tip); }
    if (opts.cls) b.classList.add(...opts.cls.split(' '));
    b.type = 'button';
    return b;
  }
  function restructure() {
    document.documentElement.classList.add('hsw');

    // --- Barra superiore: documento · ambienti · file e menu --------------
    // Tre gruppi: a sinistra il logo (apre e chiude l'elenco dei documenti)
    // e il selettore del documento corrente; al centro gli ambienti di
    // lavoro (li aggiunge Studio in #hswNavSlot); a destra Apri, Esporta e
    // il menu generale. I comandi originali restano nel DOM, fuori dalla
    // barra, perché il core vi collega i suoi gestori (e le scorciatoie).
    const bar = $('.top-bar'), left = $('.top-bar-left'), right = $('.top-bar-right');
    const parking = h('div', { id: 'hswParking', hidden: true, 'aria-hidden': 'true' });
    document.body.append(parking);
    for (const id of ['docListBtn', 'newDocBtn', 'exportBtn', 'statsBtn', 'hideHeaderBtn', 'fullscreenBtn', 'settingsBtn']) {
      const b = document.getElementById(id);
      if (b) { b.tabIndex = -1; parking.append(b); } else problem(uiText`Pulsante non trovato: #${id}`);
    }
    const [nameTop, ...nameRest] = CFG.appName.split(' ');
    const brandBtn = h('button', { type: 'button', class: 'hsw-brand', id: 'hswBrand', 'aria-controls': 'panelLeftCollapse', 'aria-expanded': 'false' });
    brandBtn.innerHTML = `<img src="custom/assets/voceversa-mark.svg" alt="" width="52" height="25" class="hsw-mark" />` +
      `<span class="hsw-wordmark">${nameRest.length ? `<span class="hsw-wordmark-top">${nameTop}</span>` : ''}<span class="brand-name">${nameRest.join(' ') || nameTop}</span></span>` +
      `<span class="hsw-brand-chev" aria-hidden="true">${icon('chevron')}</span>`;
    brandBtn.addEventListener('click', () => { const b = $('#docListBtn'); if (b) b.click(); });
    const oldBrand = $('.brand');
    if (oldBrand) oldBrand.replaceWith(brandBtn); else left && left.prepend(brandBtn);
    const panel = $('#panelLeftCollapse');
    const syncBrand = () => {
      const open = !!panel && !panel.classList.contains('collapsed');
      brandBtn.setAttribute('aria-expanded', String(open));
      brandBtn.classList.toggle('hsw-brand-open', open);
      brandBtn.title = open ? uiText('Chiudi documenti') : uiText('Apri documenti');
      brandBtn.setAttribute('aria-label', uiText`${CFG.appName}: ${open ? uiText('chiudi') : uiText('apri')} l'elenco dei documenti`);
    };
    if (panel) new MutationObserver(syncBrand).observe(panel, { attributes: true, attributeFilter: ['class'] });
    syncBrand();

    const docSel = h('button', { type: 'button', class: 'hsw-docsel', id: 'hswDocSel', 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
      h('span', { class: 'hsw-docsel-label', id: 'hswDocSelLabel' }), h('span', { class: 'hsw-docsel-chev', 'aria-hidden': 'true', html: icon('chevron') }));
    docSel.addEventListener('click', () => openDocMenu(docSel));
    brandBtn.after(docSel);

    // Al centro gli ambienti di lavoro (Studio); vuoto nel Writer senza Studio.
    const navSlot = h('div', { class: 'hsw-navslot', id: 'hswNavSlot' });
    left && left.after(navSlot);

    // Ciò che resta a destra (pulsanti futuri dell'upstream compresi) esce
    // dalla barra ma resta nel DOM; annulla e ripeti vanno nella formattazione.
    for (const c of [...right.children]) if (c.id !== 'undoBtn' && c.id !== 'redoBtn') parking.append(c);
    const openBtn = h('button', { class: 'icon-btn', id: 'hswOpenBtn', type: 'button' });
    const exportBtn = h('button', { class: 'icon-btn hsw-btn-primary hsw-icon-primary', id: 'hswExportBtn', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' });
    const menuBtn = h('button', { class: 'icon-btn', id: 'hswMenuBtn', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' });
    right.append(openBtn, exportBtn, h('span', { class: 'hsw-sep', 'aria-hidden': 'true' }), menuBtn);
    setIcon('hswOpenBtn', 'open', uiText('Apri un file dal computer: documento, copia .html, backup, progetto o raccolta .vove (Ctrl+O)'), { text: uiText('Apri'), ariaOnlyTip: true });
    setIcon('hswExportBtn', 'download', uiText('Esporta e scarica sul computer: documento, audio, progetto (Ctrl+E)'), { text: uiText('Esporta'), ariaOnlyTip: true });
    setIcon('hswMenuBtn', 'more', uiText('Altre azioni: impostazioni, aspetto, guida, i tuoi dati'), { text: 'Menu', ariaOnlyTip: true });
    for (const b of [openBtn, exportBtn, menuBtn]) { const l = b.querySelector('.hsw-btn-label'); if (l) l.classList.add('hsw-sr'); }
    openBtn.setAttribute('aria-label', uiText('Apri un file dal computer'));
    exportBtn.setAttribute('aria-label', uiText('Esporta'));
    menuBtn.setAttribute('aria-label', uiText('Menu generale'));
    exportBtn.addEventListener('click', () => openExportMenu(exportBtn));
    menuBtn.addEventListener('click', () => openGeneralMenu(menuBtn));
    // Ctrl+E apre lo stesso menu di Esporta (non più la finestra originale).
    window.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'e') {
        e.preventDefault(); e.stopImmediatePropagation();
        openExportMenu(exportBtn);
      }
    }, true);
    if (bar) bar.setAttribute('aria-label', uiText('Barra principale'));

    const focusBtn = h('button', { class: 'fmt-btn', id: 'hswFocusBtn', type: 'button', title: uiText('Modalità concentrazione (Ctrl+.)'), 'aria-label': uiText('Modalità concentrazione (Ctrl+.)'), html: icon('focus') });
    focusBtn.addEventListener('click', () => {
      // Usa la stessa scorciatoia gestita dal core.
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '.', ctrlKey: true, bubbles: true }));
    });
    const expand = $('#headerExpandBtn');
    if (expand) { expand.innerHTML = icon('hide'); expand.setAttribute('aria-label', uiText('Mostra le barre')); }

    // --- Barra di formattazione -----------------------------------------
    const tb = $('#formatToolbar');
    if (tb) {
      tb.setAttribute('role', 'toolbar');
      tb.setAttribute('aria-label', uiText('Formattazione del testo'));
      const groups = [
        [uiText('Annulla e ripeti'), ['undoBtn', 'redoBtn']],
        [uiText('Stile del paragrafo'), ['fmtP', 'fmtH1', 'fmtH2', 'fmtH3', 'fmtQuote']],
        [uiText('Stile del carattere'), ['fmtBold', 'fmtItalic', 'fmtUnderline', 'fmtStrike']],
        [uiText('Elenchi'), ['fmtBullet', 'fmtNumbered', 'fmtOutdent', 'fmtIndent']],
        [uiText('Allineamento'), ['fmtAlignLeft', 'fmtAlignCenter', 'fmtAlignRight', 'fmtAlignJustify']],
        [uiText('Inserisci'), ['fmtLink', 'fmtImage', 'fmtTable', 'fmtClear']]
      ];
      const oldChildren = [...tb.children];
      const frag = document.createDocumentFragment();
      groups.forEach(([label, ids], gi) => {
        if (gi) frag.append(h('div', { class: 'fmt-divider', 'aria-hidden': 'true' }));
        const g = h('div', { class: 'fmt-group', role: 'group', 'aria-label': label });
        for (const id of ids) { const b = document.getElementById(id); if (b) g.append(b); else problem(uiText`Pulsante non trovato: #${id}`); }
        frag.append(g);
      });
      // Eventuali pulsanti aggiunti in futuro dall'upstream restano visibili.
      for (const old of oldChildren) {
        const leftovers = old.querySelectorAll ? old.querySelectorAll('button') : [];
        if (leftovers.length) {
          const g = h('div', { class: 'fmt-group', role: 'group' });
          leftovers.forEach(b => g.append(b));
          frag.append(h('div', { class: 'fmt-divider', 'aria-hidden': 'true' }), g);
        }
        old.remove();
      }
      // Strumenti di visualizzazione del foglio (concentrazione; Studio aggiunge la Partitura).
      frag.append(h('div', { class: 'fmt-divider', 'aria-hidden': 'true' }), h('div', { class: 'fmt-group hsw-view-tools', id: 'hswViewTools', role: 'group', 'aria-label': uiText('Visualizzazione') }, focusBtn));
      tb.append(frag);
      for (const b of tb.querySelectorAll('button')) b.classList.add('fmt-btn');
      $('#undoBtn') && $('#undoBtn').classList.remove('icon-btn');
      $('#redoBtn') && $('#redoBtn').classList.remove('icon-btn');
      setIcon('undoBtn', 'undo');
      setIcon('redoBtn', 'redo');
      setIcon('fmtQuote', 'quote');
      setIcon('fmtAlignLeft', 'alignLeft');
      setIcon('fmtAlignCenter', 'alignCenter');
      setIcon('fmtAlignRight', 'alignRight');
      setIcon('fmtAlignJustify', 'alignJustify');
      setIcon('fmtBullet', 'bullet');
      setIcon('fmtNumbered', 'numbered');
      setIcon('fmtOutdent', 'outdent');
      setIcon('fmtIndent', 'indent');
      setIcon('fmtLink', 'link');
      setIcon('fmtImage', 'image');
      setIcon('fmtTable', 'table');
      setIcon('fmtClear', 'clear');
      const fmtP = $('#fmtP'); if (fmtP) fmtP.textContent = uiText('Testo');
      for (const [id, txt] of [['fmtBold', english ? 'B' : 'G'], ['fmtItalic', english ? 'I' : 'C'], ['fmtUnderline', english ? 'U' : 'S'], ['fmtStrike', 'abc']]) {
        const b = document.getElementById(id);
        if (b) { b.innerHTML = `<span class="hsw-glyph hsw-glyph-${id}" aria-hidden="true">${txt}</span>`; b.setAttribute('aria-label', b.title); }
      }
      for (const b of tb.querySelectorAll('button')) {
        b.type = 'button';
        if (!b.getAttribute('aria-label') && b.title) b.setAttribute('aria-label', b.title);
        // Non sottrarre il focus al foglio: la selezione resta dov'è.
        b.addEventListener('mousedown', e => e.preventDefault());
      }
    }

    // --- Finestra Esporta: icone coerenti al posto delle emoji ---------
    for (const [id, ic] of [['exportDocxBtn', 'docs'], ['exportHtmlBtn', 'globe'], ['exportMdBtn', 'markdown'], ['exportTxtBtn', 'alignLeft'],
      ['copyTextBtn', 'copy'], ['printDocBtn', 'print'], ['shareDocBtn', 'share']]) {
      const span = document.querySelector('#' + id + ' .export-option-icon');
      if (span) { span.innerHTML = icon(ic); span.setAttribute('aria-hidden', 'true'); }
    }

    // --- Barra di stato --------------------------------------------------
    const sr = $('.status-right'), sc = $('.status-center'), sl = $('.status-left');
    const nav = $('#pageNavTop');
    if (nav && sr) {
      sr.prepend(nav);
      nav.setAttribute('role', 'group');
      nav.setAttribute('aria-label', uiText('Pagine'));
      setIcon('pagePrevBtn', 'prev');
      setIcon('pageNextBtn', 'next');
      setIcon('pageJumpBtn', 'jump');
      const inp = $('#pageJumpInput'); if (inp) inp.setAttribute('aria-label', uiText('Numero di pagina'));
      const pct = $('#pageProgressText'); if (pct) pct.setAttribute('aria-hidden', 'true');
    }
    if (sl) {
      const pills = sl.querySelectorAll('.status-pill');
      // Riga/colonna: informazione secondaria.
      if (pills[0]) pills[0].classList.add('hsw-secondary');
      if (pills[1]) pills[1].classList.add('hsw-secondary');
    }
    if (sc) {
      const priv = h('button', { class: 'hsw-privacy-btn', id: 'hswPrivacyBtn', type: 'button', title: uiText('Dove sono salvati i miei documenti?') });
      priv.innerHTML = icon('lock') + uiText('<span>I tuoi dati</span>');
      sc.append(priv);
      const ss = $('#saveStatus');
      if (ss) { ss.setAttribute('role', 'status'); ss.title = uiText('Il documento è salvato automaticamente in questo browser'); }
    }
    const ver = $('.status-version');
    if (ver) ver.title = uiText('Versione di Typewriter Web su cui si basa questa edizione');

    // --- Titolo del documento sopra il foglio ---------------------------
    const scroll = $('#paperScroll');
    if (scroll) {
      const bar = h('div', { class: 'hsw-docbar' },
        h('label', { for: 'hswTitle', class: 'hsw-kicker' }, uiText('Titolo del documento')),
        h('input', { id: 'hswTitle', class: 'hsw-title-input', type: 'text', autocomplete: 'off', spellcheck: 'true', lang: CFG.lang, maxlength: '140', placeholder: uiText('Scrivi qui il titolo…') }));
      scroll.prepend(bar);
    }

    // --- Pannello documenti ---------------------------------------------
    const sideBody = $('#panelLeftCollapse .side-panel-body');
    const newSide = $('#newDocSidebarBtn');
    if (sideBody && newSide) {
      newSide.innerHTML = icon('plus') + uiText('<span>Nuovo documento</span>');
      const openSide = h('button', { class: 'btn btn-secondary btn-full', id: 'hswOpenSideBtn', type: 'button' });
      openSide.innerHTML = icon('open') + uiText('<span>Apri un file…</span>');
      newSide.after(openSide);
      openSide.addEventListener('click', () => openFilePicker());
      const note = h('p', { class: 'hsw-side-note' });
      note.innerHTML = uiText('I documenti sono salvati solo in questo browser. ');
      const more = h('button', { type: 'button', class: 'hsw-linklike' }, uiText('Come portarli altrove?'));
      more.addEventListener('click', () => openPrivacy());
      note.append(more);
      sideBody.append(note);
    }
    const sideClose = $('#panelLeftToggle'); if (sideClose) { sideClose.innerHTML = icon('prev'); sideClose.setAttribute('aria-label', uiText('Nascondi l\'elenco dei documenti')); }
    const statClose = $('#panelRightToggle'); if (statClose) { statClose.innerHTML = icon('next'); statClose.setAttribute('aria-label', uiText('Nascondi le statistiche')); }

    // --- Impostazioni ----------------------------------------------------
    const dataBtn = $('#exportAllBtn');
    if (dataBtn) {
      dataBtn.textContent = uiText('Backup dei soli testi (.json)');
      const privBtn = h('div', { class: 'setting-row' });
      const b = h('button', { class: 'btn btn-primary btn-full', type: 'button', id: 'hswPrivacySettingsBtn' });
      b.innerHTML = icon('lock') + uiText('<span>Dove sono i miei documenti?</span>');
      b.addEventListener('click', () => { ui && ui.toggleSettings(false); openPrivacy(); });
      privBtn.append(b);
      dataBtn.closest('.setting-row').before(privBtn);
    }
    const ev = $('.hsw-edition-version'); if (ev) ev.textContent = CFG.editionVersion;
    const settingsPanel = $('#settingsPanel');
    if (settingsPanel) {
      settingsPanel.setAttribute('aria-label', uiText('Impostazioni')); settingsPanel.setAttribute('role', 'dialog');
      settingsPanel.tabIndex = -1; // con un clic su un punto vuoto il fuoco resta qui, e con lui i tasti
    }
    for (const m of $$('.modal')) {
      const h3 = m.querySelector('.modal-header h3');
      if (h3) { if (!h3.id) h3.id = m.id + 'Title'; m.setAttribute('aria-labelledby', h3.id); }
    }

    buildPrivacyModal();
    buildOpenInput();
  }

  // Attivazione da tastiera di elementi non nativi (schede, lista, temi).
  document.addEventListener('keydown', e => {
    const tgt = e.target;
    if ((e.key === 'Enter' || e.key === ' ') && tgt && tgt.hasAttribute && tgt.hasAttribute('data-hsw-activate')) {
      e.preventDefault();
      tgt.click();
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      openFilePicker();
    }
  });

  // Il core usa il title inglese per riconoscere Rinomina/Elimina.
  function bridgeUpstreamTitles(container) {
    container.addEventListener('click', e => {
      const b = e.target.closest && e.target.closest('[data-hsw-upstream-title]');
      if (!b) return;
      const shown = b.title;
      b.title = b.dataset.hswUpstreamTitle;
      setTimeout(() => { if (b.isConnected) b.title = shown; }, 0);
    }, true);
  }

  // Pannelli chiusi: non raggiungibili con Tab (inert) e gestione del focus. Entra nella finestra nel momento in cui si apre: un tasto
  // premuto prima agirebbe su ciò che sta dietro. Può farlo perché è già visibile, anche se compare in dissolvenza (.modal.open in hi-storia.css).
  function manageFocus() {
    const panels = [
      ['#settingsPanel', el => el.classList.contains('open')],
      ['#panelLeftCollapse', el => !el.classList.contains('collapsed')],
      ['#panelRightCollapse', el => !el.classList.contains('collapsed')]
    ];
    for (const [sel, isOpen] of panels) {
      const el = $(sel);
      if (!el) continue;
      let wasOpen = isOpen(el);
      const sync = () => {
        const open = isOpen(el);
        el.inert = !open;
        if (open && !wasOpen && sel === '#settingsPanel') {
          el._hswReturn = document.activeElement;
          const f = el.querySelector('.panel-header button');
          f && f.focus();
        }
        if (!open && wasOpen && el._hswReturn && el.contains(document.activeElement)) el._hswReturn.focus();
        wasOpen = open;
      };
      new MutationObserver(sync).observe(el, { attributes: true, attributeFilter: ['class'] });
      sync();
    }
    for (const m of $$('.modal')) {
      let wasOpen = false;
      new MutationObserver(() => {
        const open = m.classList.contains('open');
        if (open && !wasOpen) {
          m._hswReturn = document.activeElement;
          const f = m.querySelector('.modal-body button, .modal-body input, .modal-footer .btn-primary, .modal-footer .btn-danger, .modal-header button');
          f && !m.contains(document.activeElement) && f.focus();
        } else if (!open && wasOpen && m._hswReturn && document.contains(m._hswReturn) && !document.activeElement.closest('.modal.open')) { // se ne ha aperta un'altra, il fuoco è già lì
          try { m._hswReturn.focus({ preventScroll: true }); } catch (e) { /* elemento non più focalizzabile */ }
        }
        wasOpen = open;
      }).observe(m, { attributes: true, attributeFilter: ['class'] });
    }
  }

  // ====================================================================
  // 5. FUNZIONI AGGIUNTE
  // ====================================================================

  // 5.1 Titolo del documento ------------------------------------------
  let titleTimer = null, titleDoc = null;
  /** Mentre ci si scrive il campo resta com'è; se intanto cambia il documento no, o il titolo di prima passerebbe a quello nuovo. */
  function syncTitleField() {
    const input = $('#hswTitle');
    if (!input || typeof docs === 'undefined' || !docs || !docs.current) return;
    const same = titleDoc === docs.currentId, tt = docs.current.title, value = !tt || tt === UNTITLED || tt === 'Untitled' ? '' : tt;
    if (same && (document.activeElement === input || input.value === value)) return;
    titleDoc = docs.currentId;
    input.type = 'search'; input.type = 'text'; // il campo dimentica: o Ripeti, in Chromium e WebKit, vi rimetterebbe ciò che vi si era scritto prima
    input.value = value;
  }
  /** Il titolo appena scritto compare nell'elenco dei documenti; non mentre se ne preme una voce, o rifatta sotto il puntatore perderebbe il clic. */
  function listTitle() {
    if ($('#docList:active')) { titleTimer = setTimeout(listTitle, 250); return; }
    ui.renderDocTabs(); ui.renderDocList();
  }
  /** Fuoco al foglio su richiesta esplicita dell'utente (non soggetto al controllo sui timer del core). */
  function focusEditorNow() {
    const f = Editor.prototype.focus.hswOriginal || Editor.prototype.focus;
    f.call(editor);
  }
  function wireTitleField() {
    const input = $('#hswTitle');
    if (!input) return;
    input.addEventListener('input', () => {
      if (!docs.current) return;
      docs.rename(docs.currentId, input.value);
      clearTimeout(titleTimer);
      titleTimer = setTimeout(listTitle, 250);
    });
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); focusEditorNow(); }
    });
    input.addEventListener('blur', syncTitleField); // l'elenco no: si esce dal campo anche premendo una sua voce
    syncTitleField();
  }

  // 5.2 Apri un file -----------------------------------------------------
  const ALLOWED_TAGS = new Set(['p', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del',
    'blockquote', 'ul', 'ol', 'li', 'a', 'img', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'div', 'span', 'code', 'pre',
    'hr', 'sub', 'sup']);
  const DROP_TAGS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'noscript', 'template', 'svg', 'math',
    'form', 'input', 'button', 'select', 'textarea', 'video', 'audio', 'canvas', 'title', 'head']);
  /** Conserva solo la formattazione supportata dall'editor. */
  function sanitizeHtml(html) {
    const doc = new DOMParser().parseFromString(`<body>${html || ''}</body>`, 'text/html');
    const clean = node => {
      for (const child of [...node.childNodes]) {
        if (child.nodeType === Node.COMMENT_NODE) { child.remove(); continue; }
        if (child.nodeType !== Node.ELEMENT_NODE) continue;
        const tag = child.tagName.toLowerCase();
        if (DROP_TAGS.has(tag)) { child.remove(); continue; }
        clean(child);
        if (!ALLOWED_TAGS.has(tag)) { child.replaceWith(...child.childNodes); continue; }
        const keep = {};
        const align = child.style && child.style.textAlign;
        if (align && /^(left|center|right|justify)$/.test(align)) keep.style = `text-align:${align};`;
        if (tag === 'a') {
          const href = child.getAttribute('href') || '';
          if (/^(https?:|mailto:)/i.test(href)) keep.href = href;
        }
        if (tag === 'img') {
          const src = child.getAttribute('src') || '';
          if (!/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(src)) { child.replaceWith(document.createTextNode(child.getAttribute('alt') ? `[${child.getAttribute('alt')}]` : '')); continue; }
          keep.src = src;
          if (child.getAttribute('alt')) keep.alt = child.getAttribute('alt');
          const w = child.style.width, hh = child.style.height;
          if (/^\d+(\.\d+)?px$/.test(w)) keep.style = (keep.style || '') + `width:${w};` + (/^\d+(\.\d+)?px$/.test(hh) ? `height:${hh};` : '');
        }
        if (tag === 'td' || tag === 'th') {
          for (const a of ['colspan', 'rowspan']) if (/^\d+$/.test(child.getAttribute(a) || '')) keep[a] = child.getAttribute(a);
          keep.style = (keep.style || '') + 'border:1px solid var(--paper-line);padding:8px;min-width:40px;';
        }
        if (tag === 'table') keep.style = 'border-collapse:collapse;width:100%;margin:8px 0;';
        // Marcatori d'inizio brano di Hi-Storia Studio.
        const brano = child.getAttribute('data-hs-brano');
        if (brano && /^[a-z0-9]{4,40}$/i.test(brano)) keep['data-hs-brano'] = brano;
        for (const a of [...child.attributes]) child.removeAttribute(a.name);
        for (const [k, v] of Object.entries(keep)) child.setAttribute(k, v);
      }
    };
    clean(doc.body);
    return doc.body.innerHTML.trim();
  }
  HSW.sanitizeHtml = sanitizeHtml;

  /** Markdown → HTML (sottoinsieme: quello prodotto dall'esportazione). */
  function markdownToHtml(md) {
    const lines = md.replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    const inlineMd = s => {
      let x = escapeHtml(s);
      const codes = [];
      x = x.replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
      x = x.replace(/&lt;u&gt;([\s\S]*?)&lt;\/u&gt;/g, '<u>$1</u>');
      x = x.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, a, src) => `<img alt="${a}" src="${src}">`);
      x = x.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
      x = x.replace(/\*\*([^*]+?)\*\*|__([^_]+?)__/g, (_, a, b) => `<strong>${a || b}</strong>`);
      x = x.replace(/(^|[^*\\])\*([^*\s][^*]*?)\*/g, '$1<em>$2</em>').replace(/(^|[^\w\\])_([^_\s][^_]*?)_(?!\w)/g, '$1<em>$2</em>');
      x = x.replace(/~~([^~]+)~~/g, '<s>$1</s>');
      x = x.replace(/ {2,}$/g, '<br>').replace(/\\([\\*_`[\]#>|~-])/g, '$1');
      x = x.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[+i]}</code>`);
      return x;
    };
    let i = 0;
    const isBlank = l => !l.trim();
    const listRe = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
    while (i < lines.length) {
      const line = lines[i];
      if (isBlank(line)) { i++; continue; }
      let m;
      if ((m = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line))) { out.push(`<h${m[1].length}>${inlineMd(m[2])}</h${m[1].length}>`); i++; continue; }
      if (/^```/.test(line)) {
        const buf = []; i++;
        while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
        i++; out.push(`<pre>${escapeHtml(buf.join('\n'))}</pre>`); continue;
      }
      if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
      if (/^>/.test(line)) {
        const buf = [];
        while (i < lines.length && /^>/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ''));
        out.push(`<blockquote>${markdownToHtml(buf.join('\n'))}</blockquote>`); continue;
      }
      if (/^\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\|?\s*:?-{3,}/.test(lines[i + 1])) {
        const row = l => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => inlineMd(c.trim().replace(/\\\|/g, '|')));
        const head = row(line); i += 2;
        let html = '<table><tbody><tr>' + head.map(c => `<td><strong>${c}</strong></td>`).join('') + '</tr>';
        while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) html += '<tr>' + row(lines[i++]).map(c => `<td>${c}</td>`).join('') + '</tr>';
        out.push(html + '</tbody></table>'); continue;
      }
      if (listRe.test(line)) {
        // Elenchi, anche annidati (rientro di almeno 2 spazi).
        const parseList = (indent) => {
          const first = listRe.exec(lines[i]);
          const ordered = /\d/.test(first[2]);
          let html = ordered ? '<ol>' : '<ul>';
          while (i < lines.length) {
            const lm = listRe.exec(lines[i]);
            if (!lm) {
              if (!isBlank(lines[i]) && /^\s+/.test(lines[i]) && html.endsWith('</li>')) { html = html.slice(0, -5) + ' ' + inlineMd(lines[i].trim()) + '</li>'; i++; continue; }
              break;
            }
            const ind = lm[1].length;
            if (ind < indent) break;
            if (ind > indent) { html = html.replace(/<\/li>$/, '') + parseList(ind) + '</li>'; continue; }
            html += `<li>${inlineMd(lm[3])}</li>`; i++;
          }
          return html + (ordered ? '</ol>' : '</ul>');
        };
        out.push(parseList(listRe.exec(line)[1].length)); continue;
      }
      const buf = [];
      while (i < lines.length && !isBlank(lines[i]) && !/^(#{1,6}\s|>|```|\|)/.test(lines[i]) && !listRe.test(lines[i])) buf.push(lines[i++]);
      out.push(`<p>${buf.map(l => inlineMd(l.replace(/\s+$/, m => m.length >= 2 ? '  ' : ''))).join('\n').replace(/<br>\n/g, '<br>').replace(/\n/g, ' ')}</p>`);
    }
    return out.join('');
  }
  HSW.markdownToHtml = markdownToHtml;

  function textToHtml(txt) {
    return txt.replace(/\r\n?/g, '\n').split(/\n{2,}/).filter(p => p.trim())
      .map(p => `<p>${escapeHtml(p.trim()).replace(/\n/g, '<br>')}</p>`).join('');
  }
  const baseName = name => name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();

  function addDocument(title, html) {
    const d = docs.create((title || '').trim() || UNTITLED, sanitizeHtml(html));
    // Il testo importato non conta come "scritto oggi" nelle statistiche.
    if (typeof stats !== 'undefined' && stats && stats.wordCounts) stats.wordCounts[d.id] = d.wordCount || 0;
    return d;
  }
  function afterImport() {
    ui.loadCurrentDoc();
    ui.renderDocTabs();
    ui.renderDocList();
    ui.updateStats();
  }

  /** Converte il contenuto di un file in documenti. Restituisce il numero di documenti aggiunti. */
  function importFileContent(name, text) {
    const ext = (name.split('.').pop() || '').toLowerCase();
    if (ext === 'json') {
      let data;
      try { data = JSON.parse(text); } catch (e) { throw new Error(uiText('il file .json non è valido')); }
      const list = Array.isArray(data && data.docs) ? data.docs : null;
      if (!list) throw new Error(uiText('il file .json non è un backup di VoceVersa'));
      let n = 0;
      for (const d of list.slice().reverse()) {
        if (!d || typeof d.content !== 'string') continue;
        addDocument(typeof d.title === 'string' ? d.title : UNTITLED, d.content);
        n++;
      }
      return n;
    }
    if (ext === 'html' || ext === 'htm') {
      const parsed = new DOMParser().parseFromString(text, 'text/html');
      const title = (parsed.querySelector('title') && parsed.querySelector('title').textContent.trim()) || baseName(name);
      const first = parsed.body.firstElementChild;
      // L'esportazione HTML aggiunge il titolo come primo <h1>: lo togliamo.
      if (first && first.tagName === 'H1' && first.textContent.trim() === title) first.remove();
      addDocument(title, parsed.body.innerHTML);
      return 1;
    }
    if (ext === 'md' || ext === 'markdown') {
      addDocument(baseName(name), markdownToHtml(text));
      return 1;
    }
    if (ext === 'txt' || ext === 'text') {
      addDocument(baseName(name), textToHtml(text));
      return 1;
    }
    throw new Error(uiText('formato non supportato. Puoi aprire file .html, .md, .txt, un backup .json o un progetto .vove'));
  }
  HSW.importFileContent = importFileContent;

  function buildOpenInput() {
    const input = h('input', { type: 'file', id: 'hswOpenFile', accept: '.html,.htm,.md,.markdown,.txt,.json,.vove,.zip,text/html,text/markdown,text/plain,application/json', multiple: true, hidden: true, 'aria-hidden': 'true', tabindex: '-1' });
    document.body.append(input);
    input.addEventListener('change', () => {
      const files = [...(input.files || [])];
      input.value = '';
      if (files.length && docChangeGuarded(() => openFiles(files))) return;
      openFiles(files);
    });
    const isArchive = f => /\.(vove|zip)$/i.test(f.name) && !!HSW.openArchive;
    async function openFiles(files) {
      const failed = (f, err) => ui.notify('error', uiText`Impossibile aprire «${f.name}»: ${err.message}`);
      let added = 0, left = [], texts = [];
      const addTexts = async () => {
        const names = texts.map(([f]) => f.name);
        if (!await HSW.mayOpen(names)) { left = names; return; }
        let n = 0;
        for (const [f, text] of texts) { try { n += importFileContent(f.name, text); } catch (err) { failed(f, err); } }
        if (n) afterImport();
        added += n; texts = [];
      };
      for (const [i, f] of files.entries()) {
        try {
          if (isArchive(f)) left = await HSW.openArchive(f) || [];
          else {
            if (f.size > 25 * 1024 * 1024) throw new Error(uiText('il file è troppo grande'));
            texts.push([f, await f.text()]);
          }
        } catch (err) { failed(f, err); }
        // I testi di seguito si aggiungono insieme, letti tutti: fino ad allora il documento aperto è quello che si vede, e ciò
        // che vi si scrive è suo.
        if (texts.length && (i + 1 === files.length || isArchive(files[i + 1]))) await HSW.addInTurn(addTexts);
        if (left.length) { left = left.concat(files.slice(i + 1).map(x => x.name)); break; } // si è preferito restare
      }
      if (added) ui.notify('success', added === 1 ? uiText('Documento aperto') : uiText`Aperti ${added} documenti`);
      if (left.length) ui.notify('info', left.length === 1 ? uiText`«${left[0]}» non è stato aperto: resti in questo documento.`
        : uiText`${left.map(n => uiText`«${n}»`).join(', ')} non sono stati aperti: resti in questo documento.`);
    }
  }
  function openFilePicker() {
    const input = $('#hswOpenFile');
    if (input) input.click();
  }
  HSW.openFilePicker = openFilePicker;
  HSW.sanitizeHtml = sanitizeHtml;

  // 5.5 Adattatore per i moduli aggiuntivi (Hi-Storia Studio). Espone il
  //     minimo indispensabile del core, così i moduli non dipendono dai suoi
  //     nomi interni: se il core cambia, si aggiorna solo questo punto.
  HSW.core = {
    get docs() { return docs; },
    get editorEl() { return editor && editor.editorEl; },
    get ui() { return ui; },
    /** Registra una modifica fatta dal modulo nel documento (salva e crea un passo di annullamento). */
    commit() { editor._onInput(); },
    /** Salva il documento senza creare un passo di annullamento. */
    saveSilently() { if (editor.editorEl && docs.current) { docs.update(editor.editorEl.innerHTML); editor.textarea.value = editor.editorEl.innerHTML; } },
    notify: (type, msg) => ui.notify(type, msg),
    focusEditor: () => focusEditorNow(),
    /** Una domanda dei moduli riguarda il documento che si vede: se se ne apre un altro si chiude, e la risposta è no. */
    confirm: (title, msg, ok) => { showConfirm(title, msg, ok); document.addEventListener('hsw:doc', closeConfirm, { once: true }); },
    addDocument(title, html) { const d = addDocument(title, html); afterImport(); return d; },
    selectDocument(id) {
      const go = () => { docs.select(id); ui.loadCurrentDoc(); ui.renderDocTabs(); ui.renderDocList(); };
      if (id !== docs.currentId && docChangeGuarded(go)) return;
      go();
    },
    /** Elimina un documento (usato per annullare un'importazione non riuscita). */
    deleteDocument(id) { docs.delete(id); editor.refresh(); ui.loadCurrentDoc(); ui.renderDocTabs(); ui.renderDocList(); ui.updateStats(); },
    slugify: s => window.slugify(s)
  };

  // 5.6 Menu a comparsa della barra: documento corrente, Esporta, menu generale.
  //     Un solo componente: tastiera (frecce, Home/Fine, Esc, Tab), clic
  //     fuori per chiudere, ritorno del fuoco al pulsante.
  let openPop = null;
  function closePopover(focusBack = true) {
    if (!openPop) return;
    const { el, anchor, outside } = openPop;
    openPop = null;
    el.remove();
    anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    if (focusBack) anchor.focus();
  }
  HSW.closePopover = closePopover;
  document.addEventListener('hsw:doc', () => closePopover(false)); // un menu aperto parla ancora del documento di prima
  function popover(anchor, { id, label, cls = '', align = 'left', build }) {
    const wasOpen = openPop && openPop.anchor === anchor;
    closePopover(false);
    if (wasOpen) { anchor.focus(); return null; }
    const el = h('div', { class: 'hsw-pop ' + cls, id, role: 'menu', 'aria-label': label });
    build(el, () => closePopover());
    document.body.append(el);
    const r = anchor.getBoundingClientRect();
    const w = el.offsetWidth, vw = document.documentElement.clientWidth;
    const x = align === 'right' ? r.right - w : r.left;
    el.style.left = Math.max(8, Math.min(vw - w - 8, x)) + 'px';
    // Sotto il pulsante se c'è spazio; altrimenti sopra (menu dei brani in fondo al pannello).
    const vh = document.documentElement.clientHeight, hgt = el.offsetHeight;
    if (r.bottom + 6 + hgt > vh - 8 && r.top - 6 - hgt >= 8) {
      el.style.top = (r.top - 6 - hgt) + 'px';
    } else {
      el.style.top = (r.bottom + 6) + 'px';
      el.style.maxHeight = `calc(100vh - ${Math.round(r.bottom + 16)}px)`;
    }
    anchor.setAttribute('aria-expanded', 'true');
    const outside = e => { if (!el.contains(e.target) && !anchor.contains(e.target)) closePopover(false); };
    document.addEventListener('pointerdown', outside, true);
    openPop = { el, anchor, outside };
    const items = () => [...el.querySelectorAll('[role^=menuitem]')].filter(i => i.offsetParent !== null);
    el.addEventListener('keydown', e => {
      const list = items(), i = list.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePopover(); }
      else if (e.key === 'Tab') closePopover(false);
      else if (e.key === 'ArrowDown') { e.preventDefault(); (list[i + 1] || list[0]).focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); (i <= 0 ? list[list.length - 1] : list[i - 1]).focus(); }
      else if (e.key === 'Home') { e.preventDefault(); list[0] && list[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); list[list.length - 1] && list[list.length - 1].focus(); }
    });
    const first = el.querySelector('[data-hsw-autofocus]') || el.querySelector('[role^=menuitem][aria-checked=true]') || items()[0];
    if (first) first.focus();
    return el;
  }
  /** Voce di menu: { label, hint, icon, run, disabled (motivo), checked, attrs }. */
  function menuItem(it, close) {
    const b = h('button', { type: 'button', role: it.checked != null ? 'menuitemradio' : 'menuitem', class: 'hsw-pop-item', ...(it.attrs || {}) });
    if (it.checked != null) b.setAttribute('aria-checked', String(!!it.checked));
    b.innerHTML = (it.icon ? `<span class="hsw-pop-ic" aria-hidden="true">${icon(it.icon)}</span>` : '') +
      `<span class="hsw-pop-txt"><span class="hsw-pop-label"></span>${it.hint || it.disabled ? '<small></small>' : ''}</span>`;
    b.querySelector('.hsw-pop-label').textContent = it.label;
    if (it.title) b.title = it.title;
    const small = b.querySelector('small');
    if (small) small.textContent = typeof it.disabled === 'string' ? it.disabled : it.hint;
    if (it.disabled) { b.setAttribute('aria-disabled', 'true'); b.classList.add('is-disabled'); }
    b.addEventListener('click', () => { if (it.disabled) return; close(); it.run(); });
    return b;
  }
  // Lo stesso componente serve ai menu dei moduli aggiuntivi (menu del brano nella Partitura).
  HSW.popover = popover;
  HSW.menuItem = menuItem;
  const docLabel = d => (d && d.title && d.title.trim()) || uiText('Senza titolo');

  // Selettore del documento corrente: identificare e cambiare rapidamente.
  // La gestione (nuovo, rinomina, elimina) resta nell'elenco laterale.
  function updateDocSel() {
    const l = $('#hswDocSelLabel'), b = $('#hswDocSel');
    if (!l || !docs || !docs.current) return;
    const t = docLabel(docs.current);
    if (l.textContent !== t) l.textContent = t;
    b.title = uiText`Documento corrente: ${t}. Clic per passare a un altro documento`;
    b.setAttribute('aria-label', uiText`Documento corrente: ${t}. Cambia documento`);
    b.classList.toggle('hsw-untitled', !(docs.current.title && docs.current.title.trim()));
  }
  HSW.updateDocSel = updateDocSel;
  function openDocMenu(anchor) {
    popover(anchor, {
      id: 'hswDocMenu', label: uiText('Documenti'), cls: 'hsw-pop-docs',
      build(el, close) {
        const list = h('div', { class: 'hsw-pop-list' });
        const all = docs.docs;
        let filter = null;
        if (all.length > 8) {
          filter = h('input', { type: 'search', class: 'hsw-pop-filter', placeholder: uiText('Cerca fra i documenti…'), 'aria-label': uiText('Cerca fra i documenti'), 'data-hsw-autofocus': '' });
          filter.addEventListener('input', () => fill(filter.value));
          filter.addEventListener('keydown', e => { if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); const f = list.querySelector('[role^=menuitem]'); if (f) f.focus(); } });
          el.append(filter);
        }
        el.append(list);
        const fill = (q = '') => {
          list.innerHTML = '';
          const words = q.toLowerCase().split(/\s+/).filter(Boolean);
          const shown = all.filter(d => words.every(w => docLabel(d).toLowerCase().includes(w)));
          for (const d of shown) {
            const wc = d.wordCount != null ? d.wordCount : 0;
            const it = menuItem({ label: docLabel(d), hint: `${wc} ${wc === 1 ? uiText('parola') : uiText('parole')}${d.modified ? ' · ' + new Date(d.modified).toLocaleDateString(uiText('it-IT'), { day: 'numeric', month: 'short' }) : ''}`,
              checked: d.id === docs.currentId, title: docLabel(d), attrs: { 'data-doc': d.id },
              run: () => { if (d.id !== docs.currentId) HSW.core.selectDocument(d.id); } }, close);
            list.append(it);
          }
          if (!shown.length) list.append(h('p', { class: 'hsw-pop-empty' }, uiText('Nessun documento trovato.')));
        };
        fill();
        el.append(h('div', { class: 'hsw-pop-sep', role: 'separator' }),
          menuItem({ label: uiText('Gestisci i documenti…'), hint: uiText('Nuovo, rinomina, elimina: nell\'elenco laterale'), icon: 'sidebar', attrs: { id: 'hswDocManage' },
            run: () => { const p = $('#panelLeftCollapse'); if (p && p.classList.contains('collapsed')) $('#docListBtn').click(); } }, close));
      }
    });
  }

  // Esporta: sezioni registrate dai moduli. «Documento» è del Writer; Studio
  // aggiunge produzione sonora e progetto modificabile.
  HSW.exportSections = HSW.exportSections || [];
  HSW.exportSections.unshift(() => ({
    id: 'documento', title: uiText('Documento'), hint: uiText('Il testo finito, da consegnare o stampare.'),
    items: [
      ['exportDocxBtn', uiText('Word (.docx)'), uiText('Da aprire con Word, LibreOffice o Google Documenti'), 'docs'],
      ['printDocBtn', 'PDF', uiText('Si apre la stampa: scegli «Salva come PDF»'), 'print'],
      ['exportMdBtn', uiText('Markdown (.md)'), uiText('Testo con la formattazione essenziale'), 'markdown'],
      ['exportTxtBtn', uiText('Testo semplice (.txt)'), uiText('Solo il testo, senza formattazione'), 'alignLeft'],
      ['exportHtmlBtn', uiText('Pagina HTML (.html)'), uiText('Solo il testo, con immagini e tabelle: si riapre con «Apri»'), 'globe'],
      ['copyTextBtn', uiText('Copia il testo'), uiText('Negli appunti, per incollarlo altrove'), 'copy']
    ].filter(([id]) => document.getElementById(id)).map(([id, label, hint, ic]) => ({ label, hint, icon: ic, attrs: { 'data-export': id }, run: () => document.getElementById(id).click() }))
  }));
  function openExportMenu(anchor) {
    popover(anchor, {
      id: 'hswExportMenu', label: uiText('Esporta'), cls: 'hsw-pop-export', align: 'right',
      build(el, close) {
        el.append(h('p', { class: 'hsw-pop-intro' }, uiText('I file vengono preparati in questo browser e salvati sul tuo computer.')));
        for (const make of HSW.exportSections) {
          let sec;
          try { sec = make(); } catch (e) { problem(uiText('Sezione di esportazione non disponibile: ') + e.message); continue; }
          if (!sec || !sec.items.length) continue;
          const box = h('section', { class: 'hsw-pop-section', 'data-section': sec.id, 'aria-label': sec.title },
            h('h3', {}, sec.title), sec.hint ? h('p', {}, sec.hint) : null);
          for (const it of sec.items) box.append(menuItem(it, close));
          el.append(box);
        }
      }
    });
  }
  HSW.openExportMenu = () => openExportMenu($('#hswExportBtn'));

  // Menu generale: azioni meno frequenti, tutte già esistenti nel Writer.
  function openSettingsAt(sel) {
    const p = $('#settingsPanel');
    if (!p) return;
    if (!p.classList.contains('open')) $('#settingsBtn').click();
    const target = sel && p.querySelector(sel);
    if (target) setTimeout(() => target.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60);
  }
  function openGeneralMenu(anchor) {
    const view = document.body.dataset.hsStudioView || 'scrittura';
    const standalone = window.matchMedia && matchMedia('(display-mode: standalone)').matches;
    const canInstall = !!(ui && ui.installPromptEvent);
    const item = (label, ic, run, extra = {}) => ({ label, icon: ic, run, ...extra });
    const groups = [
      [item(uiText('Impostazioni'), 'settings', () => openSettingsAt(), { attrs: { id: 'hswMenuSettings' }, hint: uiText('Suoni, scrittura, diario, dati') }),
        item(uiText('Aspetto e visualizzazione'), 'palette', () => openSettingsAt('#themeGrid'), { attrs: { id: 'hswMenuLook' }, hint: uiText('Tema del foglio, carattere, dimensioni') }),
        item(uiText('Statistiche di scrittura'), 'stats', () => $('#statsBtn').click(), { attrs: { id: 'hswMenuStats' }, disabled: view !== 'scrittura' && uiText('Disponibili in Scrittura') }),
        item(uiText('Nascondi le barre'), 'hide', () => $('#hideHeaderBtn').click(), { attrs: { id: 'hswMenuHide' }, hint: uiText('Solo il foglio; si riaprono dalla freccia in alto'), disabled: view !== 'scrittura' && uiText('Disponibile in Scrittura') }),
        item(document.fullscreenElement ? uiText('Esci dallo schermo intero') : uiText('Schermo intero'), 'fullscreen', () => $('#fullscreenBtn').click(), { attrs: { id: 'hswMenuFullscreen' } })],
      [item(uiText('Installa l\'applicazione'), 'install', () => $('#installAccept').click(), { attrs: { id: 'hswMenuInstall' },
        disabled: standalone ? uiText('È già installata su questo dispositivo') : !canInstall && uiText('Il browser non la propone ora: cerca «Installa» nel suo menu'), hint: uiText('Funziona anche senza connessione') }),
        item(uiText('I tuoi dati'), 'lock', () => openPrivacy(), { attrs: { id: 'hswMenuData' }, hint: uiText('Dove sono salvati, come portarli altrove') })],
      [item(uiText('Aiuto e guida'), 'help', () => $('#helpBtn').click(), { attrs: { id: 'hswMenuHelp' } }),
        item(uiText('Informazioni e licenze'), 'info', () => openSettingsAt('.settings-about'), { attrs: { id: 'hswMenuAbout' }, hint: `${CFG.appName} ${CFG.editionVersion}` })]
    ];
    popover(anchor, {
      id: 'hswMenu', label: uiText('Menu generale'), cls: 'hsw-pop-menu', align: 'right',
      build(el, close) { groups.forEach((g, i) => { if (i) el.append(h('div', { class: 'hsw-pop-sep', role: 'separator' })); g.forEach(it => el.append(menuItem(it, close))); }); }
    });
  }

  // 5.3 Pannello "I tuoi dati" --------------------------------------------
  function buildPrivacyModal() {
    const m = h('div', { class: 'modal hsw-privacy-modal', id: 'hswPrivacyModal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'hswPrivacyTitle' });
    m.innerHTML = uiText`
      <div class="modal-backdrop" data-hsw-close></div>
      <div class="modal-content">
        <div class="modal-header">
          <h3 id="hswPrivacyTitle">I tuoi documenti</h3>
          <button class="icon-btn" type="button" data-hsw-close aria-label="Chiudi">✕</button>
        </div>
        <div class="modal-body">
          <p class="hsw-privacy-summary" id="hswPrivacySummary"></p>
          <div class="hsw-copies" id="hswFullCopies">
            <h4>Tutto il lavoro</h4>
            <p>Un file .vove contiene testo, brani, indicazioni, appunti, registrazioni, suoni e montaggio. Se c'è un diario, scegli tu se includerlo.</p>
            <div class="hsw-copies-row">
              <button class="btn btn-primary" type="button" id="hswProjectBtn">${icon('download')}<span>Progetto di questo documento (.vove)</span></button>
              <button class="btn btn-primary" type="button" id="hswCollectionBtn">${icon('docs')}<span>Raccolta di più documenti (.vove)…</span></button>
            </div>
          </div>
          <div class="hsw-copies hsw-copies-text" id="hswTextCopies">
            <h4>Solo il testo</h4>
            <p>Titolo, testo, immagini e tabelle. <strong>Non contengono brani, indicazioni, appunti, registrazioni, montaggio e diario.</strong></p>
            <div class="hsw-copies-row">
              <button class="btn btn-secondary" type="button" id="hswSaveCopyBtn">${icon('globe')}<span>Testo di questo documento (.html)</span></button>
              <button class="btn btn-secondary" type="button" id="hswBackupBtn">${icon('docs')}<span>Testi di tutti i documenti (.json)</span></button>
            </div>
          </div>
          <div class="hsw-privacy-grid">
            <section>${icon('computer')}<div><h4>Salvati solo qui</h4><p>Il lavoro viene salvato automaticamente <strong>in questo browser, su questo computer</strong>. Non viene inviato a nessun server, nemmeno a chi ha creato l'applicazione.</p></div></section>
            <section>${icon('download')}<div><h4>Salvataggio automatico ≠ esportazione</h4><p>Il salvataggio automatico conserva il lavoro solo qui. Per averne una copia sicura scarica il <strong>progetto .vove</strong>. Per consegnare il testo finito usa <strong>Esporta</strong>: Word o PDF.</p></div></section>
            <section>${icon('transfer')}<div><h4>Su un altro computer</h4><p>Scarica il progetto, o la raccolta se i documenti sono più di uno. Porta con te il file .vove e usa <strong>Apri</strong> in VoceVersa sull'altro computer.</p></div></section>
            <section>${icon('shield')}<div><h4>Computer condiviso?</h4><p>Prima di lasciare la postazione scarica i tuoi lavori in formato .vove, controlla di avere il file con te e poi eliminali da questo browser. Niente viene cancellato automaticamente. In una finestra in incognito i documenti spariscono quando la chiudi.</p></div></section>
          </div>
        </div>
        <div class="modal-footer hsw-privacy-actions">
          <button class="btn btn-danger" type="button" id="hswClearBtn">${icon('trash')}<span>Elimina i documenti da questo browser</span></button>
        </div>
      </div>`;
    document.getElementById('app').append(m);
    m.querySelectorAll('[data-hsw-close]').forEach(b => b.addEventListener('click', closePrivacy));
    // Le due copie complete le prepara Studio, con le sue domande (diario, documenti da scegliere): questa finestra gli lascia il posto.
    for (const [sel, name] of [['#hswProjectBtn', 'exportProject'], ['#hswCollectionBtn', 'exportCollection']]) {
      m.querySelector(sel).addEventListener('click', () => {
        if (!HSW[name]) { ui.notify('warning', uiText('Partitura e registrazioni non sono ancora pronte: riprova fra un momento.')); return; }
        closePrivacy();
        HSW[name]();
      });
    }
    m.querySelector('#hswSaveCopyBtn').addEventListener('click', () => { const b = $('#exportHtmlBtn'); b && b.click(); });
    m.querySelector('#hswBackupBtn').addEventListener('click', () => { const b = $('#exportAllBtn'); b && b.click(); });
    m.querySelector('#hswClearBtn').addEventListener('click', () => { closePrivacy(); const b = $('#clearAllBtn'); b && b.click(); });
  }
  function storageSummary() {
    let bytes = 0;
    try { bytes = ((localStorage.getItem('tw-docs') || '').length) * 2; } catch (e) { /* storage non accessibile */ }
    const n = docs ? docs.docs.length : 0;
    const size = bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
    return uiText`In questo browser ${n === 1 ? uiText('è salvato <strong>1 documento</strong>') : uiText`sono salvati <strong>${n} documenti</strong>`} (circa ${size}).`;
  }
  function openPrivacy() {
    const m = $('#hswPrivacyModal');
    if (!m) return;
    $('#hswPrivacySummary').innerHTML = storageSummary();
    // Moduli aggiuntivi (Studio) possono completare il riepilogo.
    if (typeof HSW.privacyExtra === 'function') {
      HSW.privacyExtra().then(extra => { if (extra) $('#hswPrivacySummary').insertAdjacentHTML('beforeend', ' ' + extra); }).catch(() => {});
    }
    privacyOpener = document.activeElement;
    m.classList.add('open'); // il fuoco vi entra con manageFocus
  }
  let privacyOpener = null;
  function closePrivacy() {
    const m = $('#hswPrivacyModal');
    if (!m || !m.classList.contains('open')) return;
    m.classList.remove('open');
    if (privacyOpener && privacyOpener.isConnected && privacyOpener.focus) privacyOpener.focus();
    privacyOpener = null;
  }
  HSW.openPrivacy = openPrivacy;

  // 5.4 Aggiornamenti dell'applicazione ------------------------------------
  function watchUpdates() {
    if (!('serviceWorker' in navigator)) return;
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || $('#hswUpdateToast')) return;
      const toast = h('div', { class: 'hsw-toast', id: 'hswUpdateToast', role: 'status' });
      toast.innerHTML = uiText('<span>È disponibile una nuova versione di VoceVersa. I tuoi documenti restano salvati.</span>');
      const b = h('button', { class: 'btn btn-primary btn-sm', type: 'button' }, uiText('Aggiorna ora'));
      b.addEventListener('click', () => { docs && docs.save(); location.reload(); });
      const later = h('button', { class: 'btn btn-secondary btn-sm', type: 'button' }, uiText('Più tardi'));
      later.addEventListener('click', () => toast.remove());
      toast.append(b, later);
      document.body.append(toast);
    });
  }

  // ====================================================================
  // AVVIO
  // ====================================================================
  try {
    restructure();
    ['#statusPageInfo', '#statReading', '#exportTitle', '#confirmTitle', '#confirmMessage'].forEach(localizeLive);
    renderSaveStatus();
  } catch (err) {
    problem(uiText('Riorganizzazione dell\'interfaccia non riuscita: ') + err.message);
  }

  // Il correttore ha una preferenza propria. Cambiare interfaccia richiede
  // un riavvio esplicito, mai durante una registrazione o con bozze aperte.
  function languageSettings() {
    const section = h('div', { class: 'settings-section' });
    const row = (id, label, value, change) => {
      const select = h('select', { id, class: 'setting-select' },
        h('option', { value: 'it', lang: 'it' }, 'Italiano'), h('option', { value: 'en', lang: 'en' }, 'English'));
      select.value = value;
      select.addEventListener('change', () => change(select));
      section.append(h('div', { class: 'setting-row' }, h('label', { for: id }, label), select));
      return select;
    };
    const notice = h('p', { role: 'status', class: 'hsw-lang-notice' });
    const saveError = () => { notice.textContent = uiText('Impossibile salvare la lingua in questo browser.'); };
    const lang = row('hswLanguage', uiText('Lingua dell’interfaccia'), CFG.lang, select => {
      apply.hidden = select.value === CFG.lang;
      notice.textContent = apply.hidden ? '' : uiText('La pagina verrà ricaricata. La cronologia di Annulla si azzererà.');
    });
    row('hswSpelling', uiText('Lingua del correttore'), HSW.writingLanguage, select => {
      try { localStorage.setItem(writingKey, select.value); }
      catch { select.value = HSW.writingLanguage; saveError(); return; }
      HSW.writingLanguage = select.value;
      for (const el of [HSW.core.editorEl, $('#hswTitle'), $('.hs-reading-text')]) if (el) el.lang = select.value;
    });
    const apply = h('button', { type: 'button', id: 'hswApplyLanguage', class: 'btn btn-secondary btn-full',
      hidden: true, onclick: () => {
        if (lang.value === CFG.lang) return;
        if (aggregate().state !== 'saved' || HSW.languageChangeBlocked?.()) {
          notice.textContent = uiText('Concludi le modifiche o la registrazione e attendi il salvataggio prima di cambiare lingua.');
          return;
        }
        try {
          localStorage.setItem(writingKey, HSW.writingLanguage);
          localStorage.setItem(interfaceKey, lang.value);
        } catch { saveError(); return; }
        location.reload();
      } }, uiText('Applica e ricarica'));
    section.append(notice, apply);
    $('#settingsPanel .panel-body').prepend(section);
    $('#hswTitle').lang = HSW.writingLanguage;
  }

  // Il core salva tutto tw-docs anche per un solo documento, a intervalli
  // e in beforeunload. Il lock deve precedere la lettura iniziale e coprire
  // anche Studio. Stesso nome per tutte le installazioni sulla stessa origine.
  const writerKey = 'voceversa:tw-docs';
  const bootWriter = window.boot;
  let releaseWriter, waitTimer;
  let left = false;
  window.addEventListener('pagehide', () => {
    left = true;
    clearTimeout(waitTimer);
    releaseWriter?.();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) location.reload();
  });
  function showWait(message) {
    const splash = $('#splash .splash-content');
    splash.querySelector('.splash-loader, #hswTabWait')?.remove();
    splash.append(h('p', { id: 'hswTabWait', role: 'status' }, message));
  }
  function startWriter(release) {
    clearTimeout(waitTimer);
    if (left) { release(); return; }
    releaseWriter = release;
    $('#hswTabWait')?.remove();
    bootWriter();
    setupWriter();
    if (HSW.core.ui) emit('hsw:ready', {});
  }
  function lockError() {
    clearTimeout(waitTimer);
    showWait(uiText('Impossibile accedere all’archivio locale. Controlla le autorizzazioni del browser e ricarica la pagina.'));
  }
  // Senza Web Locks (ad esempio HTTP), usiamo una connessione IndexedDB
  // dedicata, senza dati. Solo chi ottiene l'upgrade entra. L'upgrade
  // successivo aspetta la chiusura della connessione precedente.
  function reserveDatabase(version) {
    if (left) return;
    let request;
    try { request = indexedDB.open(writerKey, version); }
    catch { lockError(); return; }
    let upgraded = false;
    request.onupgradeneeded = () => { upgraded = true; };
    request.onerror = () => {
      if (request.error.name === 'VersionError') reserveDatabase();
      else lockError();
    };
    request.onsuccess = () => {
      const db = request.result;
      if (upgraded) startWriter(() => db.close());
      else {
        db.close();
        reserveDatabase(db.version + 1);
      }
    };
  }
  window.boot = function () {
    waitTimer = setTimeout(() => showWait(uiText('VoceVersa è già aperto in un’altra scheda. Chiudila per continuare qui. I documenti aggiornati si apriranno automaticamente.')), 250);
    if (navigator.locks?.request) {
      navigator.locks.request(writerKey, () => new Promise(startWriter)).catch(lockError);
    } else {
      reserveDatabase();
    }
  };

  function setupWriter() {
    try {
      if (typeof ui === 'undefined' || !ui) { problem(uiText('Avvio del core non riuscito')); return; }
      wireTitleField();
      languageSettings();
      manageFocus();
      const list = $('#docList'); if (list) bridgeUpstreamTitles(list);
      $('#hswPrivacyBtn') && $('#hswPrivacyBtn').addEventListener('click', openPrivacy);
      $('#hswOpenBtn') && $('#hswOpenBtn').addEventListener('click', openFilePicker);
      // Selettore del documento: segue cambi, titolo e rinomina dall'elenco.
      updateDocSel();
      document.addEventListener('hsw:doc', () => setTimeout(updateDocSel, 0));
      const titleIn = $('#hswTitle'); if (titleIn) titleIn.addEventListener('input', () => setTimeout(updateDocSel, 0));
      if (list) new MutationObserver(() => updateDocSel()).observe(list, { childList: true, subtree: true, characterData: true });
      // Le statistiche si aprono dal conteggio delle parole.
      const words = $('#wordCount') && $('#wordCount').closest('.status-pill');
      if (words) {
        words.classList.add('hsw-words');
        words.setAttribute('role', 'button'); words.tabIndex = 0;
        words.title = uiText('Statistiche di scrittura');
        const openStats = () => $('#statsBtn') && $('#statsBtn').click();
        words.addEventListener('click', openStats);
        words.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openStats(); } });
      }
      // Scorciatoia del manifest "Nuovo documento" (?new=1), non gestita dal core.
      const params = new URLSearchParams(location.search);
      if (params.has('new')) {
        ui.createNewDoc();
        history.replaceState(null, '', location.pathname);
      }
      watchUpdates();
      document.documentElement.classList.add('hsw-ready');
    } catch (err) {
      problem(uiText('Inizializzazione non riuscita: ') + err.message);
    }
  }
})();

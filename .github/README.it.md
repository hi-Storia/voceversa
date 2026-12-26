<p align="center">
  <img src="../custom/assets/voceversa-mark.svg" width="136" alt="">
</p>
<h1 align="center">VoceVersa</h1>
<p align="center"><strong>Scrivi una storia. Dalle voce. Riascoltala e riscrivila.</strong></p>
<p align="center">
  <a href="README.md">English</a> · Italiano &nbsp; / &nbsp;
  <a href="#prova-in-classe">Prova in classe</a> · <a href="#avvio-locale">Avvio locale</a> · <a href="#architettura">Architettura</a>
</p>

VoceVersa è uno studio di scrittura e montaggio audio nel browser. Puoi usarlo per scrivere un testo, preparare un’audioguida, registrare un podcast o mettere in scena un radiodramma. Il copione, le prove di lettura e il montaggio restano nello stesso progetto.

**Italiano e inglese** · Senza account · Editor disponibile offline dopo il primo caricamento

![La Partitura di Una mattina in piazza. Al brano B sono legati i passi sul selciato, il tono della voce e una pausa.](images/partitura.png)

## Prima si sentono i passi o prima li raccontiamo?

> Verso mezzogiorno, dal fondo della strada, arrivò un rumore di passi: tanti, pesanti, tutti allo stesso ritmo. Le voci si abbassarono.

Se i passi si sentono prima che la voce li nomini, chi ascolta sa già che qualcosa sta per cambiare. Se arrivano dopo, per un momento è la voce a farceli immaginare. E se, riascoltando, ci accorgessimo che la parola *pesanti* è di troppo?

VoceVersa nasce nei laboratori di [Hi-Storia](https://www.hi-storia.it/) dedicati al patrimonio culturale, con il team di [Schola Fabra](https://www.scholafabra.com/). Quando una classe scrive un’audioguida, decide dove dirigere l’attenzione di chi visita un luogo. A volte basta un rumore per far voltare lo sguardo. Tornare al testo dopo l’ascolto è parte del lavoro di scrittura.

## Prova in classe

1. In **Scrittura**, apri **Partitura → Apri un esempio con tre brani**. In *Una mattina in piazza* scegli il brano B. Accanto alle parole trovi le indicazioni per la voce e i suoni.
2. In **Registrazione**, leggi due volte il brano. Nella seconda prova allunga la pausa dopo «Le voci si abbassarono». La pausa la fai tu. Conserva entrambe le letture e scegli quale usare.
3. In **Montaggio**, ascolta i passi prima della voce, poi spostali sotto la frase. Fai ascoltare le due versioni a chi non ha letto il testo. **In quale momento ha capito che la piazza stava cambiando?**

| Il copione durante la lettura | La voce, gli effetti e gli ambienti |
|:---:|:---:|
| [![Registrazione del brano B con le indicazioni a margine](images/registrazione.png)](images/registrazione.png) | [![Tre tracce con i passi prima della voce e la campana alla fine](images/montaggio.png)](images/montaggio.png) |

*La scena è inventata. La schermata del montaggio usa voci di prova sintetiche.*

**Se lavori offline**, ascolta prima i suoni della Biblioteca con una connessione attiva. Il browser li memorizza al primo ascolto.

## Cosa portare a casa

| Per… | Scegli in **Esporta** |
|---|---|
| Continuare su un altro computer | **Progetto (.vove)** con testo, partitura, registrazioni, suoni e montaggio. Si riapre con **Apri**, anche per i vecchi archivi `.hsproject.zip`. |
| Riunire i lavori di un laboratorio | **Raccolta di progetti (.vove)**. All’apertura scegli quali progetti aggiungere. |
| Condividere l’ascolto | **MP3 narrazione**, **MP3 voce** o **WAV master**. Controlla i crediti dei suoni usati. |
| Leggere su carta | **Partitura narrativa stampabile** oppure il solo documento. |

**Nel Diario** puoi documentare le scelte di lavoro con testi, immagini e note vocali. In Impostazioni puoi attivare le schede con domande. Quando esporti un progetto o una raccolta puoi deselezionare **Includi il diario** per condividere una copia senza questi dati. Il diario resta nel browser.

**Se apri più schede**, solo una alla volta può usare l’archivio locale, anche per documenti diversi. Attendi la conferma del salvataggio e chiudi la scheda attiva. La successiva aprirà automaticamente i dati aggiornati.

**Su un computer condiviso** chi usa lo stesso profilo del browser può riaprire i lavori. Prima di lasciare la postazione esporta il progetto, verifica la copia e gestisci i dati locali da **I tuoi dati**. Il salvataggio automatico resta nel browser.

## Avvio locale

Servono Git e Node.js con npm. Per sviluppo e test consigliamo Node.js 24.

```sh
git clone --recurse-submodules https://github.com/hi-Storia/voceversa.git
cd voceversa
npm ci
npm start
```

Apri [localhost:8080/scrittura/](http://localhost:8080/scrittura/). Se hai già clonato il progetto senza il sottomodulo, esegui `git submodule update --init` prima di avviarlo.

- **Test** — `npx playwright install chromium`, poi `npm test`. La suite comprende registrazioni con microfono simulato. Per le prove audio un processo Node separato genera parlato italiano in locale con [eSpeak NG](https://github.com/echogarden-project/espeak-ng-emscripten) (GPL-3.0). Il sintetizzatore e le voci di prova restano fuori dall’app.
- **Pubblicazione web** — `npm run build` genera `dist/`. Servi il contenuto via HTTPS per abilitare microfono e uso offline. Su Apache includi `.htaccess`.

## Architettura

**Lingue.** VoceVersa si apre in inglese se il browser ha l’inglese come prima lingua, altrimenti in italiano. In **Menu → Impostazioni** puoi scegliere separatamente la lingua dell’interfaccia e quella del correttore. Il cambio di interfaccia ricarica la pagina e azzera la cronologia di Annulla. Testi, indicazioni e registrazioni restano come li hai creati. Per l’editor originale c’è il [dizionario italiano](../custom/i18n/it.json). Partitura, Registrazione, Montaggio ed esempi hanno un [dizionario inglese](../custom/i18n/en.json).

| Scelta | Come funziona |
|---|---|
| Testo e regia separati | Il documento vive in `localStorage`. [Brani e indicazioni](../custom/studio/anchors.js) si riferiscono a intervalli del testo. Il [progetto](../custom/studio/store.js) e le registrazioni vivono in IndexedDB. L’HTML esportato resta pulito. |
| Un motore per ascolto ed esportazione | [Web Audio](../custom/studio/audio.js) programma la stessa sequenza di clip in entrambi i casi. Chi monta regola a orecchio il rapporto tra una parola e un suono. |
| Applicazione statica | La [build](../scripts/build.mjs) combina Typewriter con [le estensioni locali](../custom/studio/), verifica i [punti di aggancio](../custom/compat.json) e include font e librerie. I contenuti restano nel browser. |

<details>
<summary>Aggiornare Typewriter</summary>

Il sottomodulo `upstream/` fissa la versione dell’editor. Mantieni le modifiche in `custom/`.
Con `npm run upstream:status` puoi vedere le novità. Prova il nuovo riferimento in una copia di lavoro, esegui `npm test` e verifica eventuali variazioni di markup, traduzioni e API prima di aggiornare il riferimento. La build si ferma se mancano gli agganci previsti.

</details>

## Crediti e licenze

Sviluppato da [Stefano Colarelli](https://github.com/colarelli) con Schola Fabra, a partire da [Typewriter Web](https://github.com/tasmon/Typewriter) di Tasmon Islam. Il codice originale è distribuito con [licenza MIT](../LICENSE). Per nomi e grafiche consulta le [condizioni d’uso dei marchi](../TRADEMARKS.md).

I due copioni di esempio e i sei suoni sintetici sono CC0. Il laboratorio e le guide didattiche originali sono CC BY 4.0. Le tre registrazioni di terzi hanno [crediti e condizioni individuali](../LICENSING.md). In Montaggio, apri **Composizione → Crediti sonori** per controllare i materiali usati prima di condividere il lavoro.

Dopo la build trovi le attribuzioni e i testi delle licenze in `dist/LICENSE.txt`.

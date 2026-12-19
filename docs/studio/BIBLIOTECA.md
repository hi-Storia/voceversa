# Biblioteca sonora: acquisizione, licenze, metadati

Questa procedura serve ad aggiungere un suono alla biblioteca distribuita con Hi-Storia Studio. I suoni che gli utenti importano da sé restano nel loro browser e nei loro progetti, e questa procedura non li riguarda.

## 1. Criteri di scelta

**Licenze ammesse**, in ordine di preferenza:

| Licenza | Ammessa | Obblighi per chi usa la composizione |
|---|---|---|
| CC0, pubblico dominio (anche *Public Domain Mark*) | sì, preferita | nessuno; il credito si dà comunque per correttezza |
| CC BY 3.0 / 4.0 | sì | citare autore, licenza, fonte e modifiche |
| CC BY-SA 3.0 / 4.0 | sì, ma segnalata | come CC BY. Se si condivide un adattamento, rispettare la clausola Condividi allo stesso modo della versione indicata |
| NC (non commerciale), ND (non opere derivate) | **no** | — |
| «royalty free», licenze proprietarie, senza licenza chiara | **no** | — |

Sulla CC BY-SA:
- **Quando si applica.** La qualificazione di un montaggio audio come adattamento dipende dall’uso e dalla legge applicabile. Chi condivide un adattamento deve rispettare le condizioni della specifica licenza. Vedi [CC BY-SA 4.0, sezioni 1 e 3](https://creativecommons.org/licenses/by-sa/4.0/legalcode.it).
- **Come lo si rende visibile.** La biblioteca lo indica con «condividi allo stesso modo». La finestra di esportazione lo avverte prima di esportare. Il file dei crediti riporta l'avvertenza completa.
- **Scelta per i laboratori.** Per semplificare il riuso, preferire effetti CC0. Per le nuove registrazioni documentarie originali di Stefano Colarelli usare CC BY 4.0 dopo la verifica dei diritti, con luogo, data e credito espliciti. Questo criterio non assegna automaticamente una licenza ai materiali importati dalle persone.

**Contenuto.** Si preferiscono suoni:
- con luogo e data noti, e un contesto descritto dall'autore;
- senza voci riconoscibili di persone private;
- senza musica protetta in sottofondo.

Un suono «di campana» registrato in Polonia è accettabile. Va però dichiarato come tale: non deve passare per una campana medievale italiana.

## 2. Natura e uso: i metadati

Ogni voce del catalogo (`custom/studio/samples/catalog.json`, formato 2) ha questi campi:

| Campo | Valori | Significato |
|---|---|---|
| `origin` | `sintetico`, `registrazione` (`tuo` per i suoni importati dagli utenti) | chi l'ha fatto: determina autore e licenza |
| `nature` | `sintetico`, `documentaria`, `ricostruzione` (`propria` per gli utenti) | che cosa documenta |
| `loopable` | `true` / `false` | ripetibile in ciclo (ambienti) o puntuale (effetti) |
| `place`, `year` | testo, numero o `null` | dove e quando, se noti |
| `context` | testo | che cosa si sente e che cosa non va attribuito al suono |
| `author`, `license`, `licenseUrl`, `source` | — | credito e pagina originale |
| `licenseChecked` | data ISO | ultima verifica della licenza sulla pagina originale |
| `modifications` | testo | adattamenti fatti (richiesti da CC BY e CC BY-SA) |

I tre valori di `nature`:
- **documentaria**: registrazione di un evento reale, per esempio la campana di una chiesa precisa, ripresa sul posto.
- **ricostruzione**: un suono reale fatto apposta per rappresentarne un altro, come nella tecnica degli effetti di scena. Un esempio è un'anta d'armadio sbattuta che fa da «porta».
- **sintetico**: generato al computer. Evoca l'atmosfera, non documenta niente.

La distinzione conta in una scuola di storia: solo una registrazione documentaria può essere una fonte, e anche allora va contestualizzata.

## 3. Procedura riproducibile

1. **Trovare il suono** su una fonte che dichiara la licenza file per file. Finora si è usato Wikimedia Commons, che ha pagine di licenza stabili e una cronologia.
2. **Verificare la licenza sulla pagina del file**, non solo sui metadati dell'archivio. Annotare autore, licenza, data della verifica, ed eventuali fonti intermedie (es. «via PDSounds»).
3. **Aggiungere la voce a `custom/studio/samples/sources.json`**:
   - campi descrittivi: `id`, `title`, `category`, `tags`;
   - origine e verifica: `url` (il file), `page` (la pagina della licenza), `bytes` (dimensione attesa);
   - licenza e contesto: `author`, `license`, `licenseUrl`, `licenseChecked`, `nature`, `place`, `year`, `context`;
   - estrazione: `start`/`length`, oppure `auto` con `maxLength`; `loop` per gli ambienti; `peak`.
4. **Eseguire** `node scripts/import-real-samples.mjs`. Lo script:
   - rifiuta licenze non ammesse e voci senza natura, contesto, data di verifica o autore;
   - scarica l'originale in `.tmp/real/` e ne controlla la dimensione;
   - lo decodifica in locale (Chromium);
   - converte in WAV mono a 22 050 Hz ed estrae il tratto;
   - normalizza il picco;
   - aggiunge una dissolvenza incrociata agli ambienti ripetibili e brevi dissolvenze agli effetti;
   - scrive il WAV e la voce di catalogo con la descrizione delle modifiche.
5. **Ascoltare il risultato**, in particolare il punto di ripetizione degli ambienti e l'attacco degli effetti. Controllare che non ci siano voci riconoscibili.
6. **Eseguire i test** con `npx playwright test --project=build tests/catalog.spec.mjs`. Verificano:
   - campi presenti;
   - licenze ammesse;
   - corrispondenza fra catalogo e fonti;
   - durata dei file;
   - assenza di picchi oltre il fondo scala;
   - volume udibile.
7. Alla build, il file `LICENSE` di `dist/` elenca automaticamente le registrazioni di terzi con autore, licenza, originale e modifiche.

I suoni sintetici si rigenerano con `node scripts/make-samples.mjs`, che conserva le registrazioni reali già presenti nel catalogo.

## 4. I crediti accompagnano l'audio esportato

All'esportazione (finestra «Esporta…», opzione attiva per impostazione predefinita) i crediti viaggiano in due posti:
- **nei metadati del file**: ID3 `COMM` per l'MP3, `LIST/INFO ICMT` per il WAV;
- **in un file di testo** `<titolo>-<profilo>-crediti.txt`.

Il file di testo contiene, per ogni suono di biblioteca usato e non escluso:
- titolo;
- autore e licenza con collegamento;
- natura, luogo e anno;
- pagina originale;
- modifiche;
- l'avvertenza CC BY-SA, quando serve.

I metadati non includono mai dati personali aggiunti in automatico: il titolo è modificabile e l'autore della composizione non viene inserito.

## 5. Stato attuale

| Suono | Natura | Licenza | Luogo |
|---|---|---|---|
| 6 suoni sintetici (passi, porta, campana, vento, piazza, pioggia) | sintetico | CC0 | — |
| Pioggia sulla veranda | documentaria | pubblico dominio | non indicato |
| Anta che sbatte | ricostruzione | CC BY 4.0 | — |
| Campana della chiesa di Lutero | documentaria | **CC BY-SA 4.0** | Chorzów (Polonia), 2021 |

**Da fare con una persona:**
- ampliare la biblioteca con registrazioni documentarie italiane (campane, mercati, porti);
- per ciascuna, decidere se il contesto è adeguato all'uso didattico.

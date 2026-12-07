# App appunti personale — ricerca e piano di sviluppo

Aggiornato al 7 dicembre 2026 · Matteo Perello

## Sintesi

La proposta è una **web app installabile (PWA) per iPad con Apple Pencil**, scritta in TypeScript: si sviluppa dal portatile Linux/Windows, si installa dalla schermata Home senza Mac né account sviluppatore Apple, e i quaderni restano salvati sul dispositivo. Niente pubblicità, niente abbonamenti, niente login.

- **Ipotesi di partenza:** CollaNote e Noteful sono app per iPad, quindi si assume che si scriva su iPad con Apple Pencil. Su un tablet Android o Windows la PWA funziona lo stesso.
- **Base tecnica:** canvas 2D + Pointer Events (pressione della penna), libreria `perfect-freehand` per i tratti, IndexedDB per il salvataggio, PDF.js per importare le slide.
- **Prima versione utile (MVP):** quaderni, pagine a righe/quadretti, penna, evidenziatore, gomma, lazo, zoom, salvataggio automatico, export PDF. Import di PDF subito dopo.
- **Confronto onesto:** Noteful Pro costa circa 5 $ una tantum. Costruirla ha senso come progetto da portfolio e per avere un'app su misura, non per risparmiare.
- **Con Claude Code:** una funzionalità per sessione, `/clear` tra un compito e l'altro, agenti solo per lavori paralleli o per la revisione finale.

## Panorama delle app per appunti

Le app commerciali si dividono tra acquisto una tantum (Noteful, CollaNote) e abbonamento (Notability, Goodnotes); le open source (Saber, Xournal++, Rnote) dimostrano che un'app a penna gratuita è fattibile e sono il miglior codice da studiare.

| App | Prezzo | Piattaforme | Punti forti | Cosa prendere per la nostra app |
| --- | --- | --- | --- | --- |
| [Noteful](https://apps.apple.com/app/id1587904334) | Gratis con limiti; Pro una tantum (circa 5 $) | iPad, iPhone, Mac M1+ | Motore d'inchiostro proprio (InfiniteStroke), livelli, sidebar con cartelle e tag, audio | Livelli, sidebar, interfaccia pulita. I recensori chiedono la ricerca su tutti i documenti |
| [CollaNote](https://apps.apple.com/app/id1540956268) | Gratis con limiti; Lifetime Premium 11,90–14,90 $ | iPad, iPhone | 25+ penne, riconoscimento forme, flashcard, file nell'app File | Forme perfette, flashcard. Da evitare: formato proprietario e limite di pagine nel piano gratuito |
| [Goodnotes](https://www.goodnotes.com/blog/best-note-taking-app-for-ipad) | Abbonamento o una tantum | iPad, iPhone, Mac, Web, Windows, Android | Organizzazione per quaderni, riconoscimento della grafia | Ricerca nel testo scritto a mano (fase avanzata) |
| [Notability](https://templacity.com/es/goodnotes/goodnotes-vs-notability/) | Abbonamento (Lite 14,99 $, Plus 19,99 $ l'anno) o una tantum | Solo Apple | Audio sincronizzato con gli appunti, presa rapida a lezione | Registrazione audio legata ai tratti (fase avanzata) |
| [Freenotes](https://www.goodnotes.com/blog/best-note-taking-app-for-ipad) | Gratis con pubblicità; Plus 9,99 $ l'anno | iPad | Quaderni, lavagna, import PDF | Esempio di ciò che vogliamo evitare: pubblicità nel piano gratuito |
| [Saber](https://github.com/saber-notes/saber) | Gratis, open source (GPL-3.0) | iOS, Android, Windows, Linux, macOS | App Flutter per la scrittura a mano, sync su server proprio | Riferimento principale: struttura dei dati, gestione della penna, uso di perfect-freehand |
| [Xournal++](https://flathub.org/apps/com.github.xournalpp.xournalpp) | Gratis, open source | Linux, macOS, Windows | Annotazione PDF, LaTeX, pressione della penna | Come gestire lo sfondo PDF e l'export |
| [Rnote](https://itsfoss.com/rnote) | Gratis, open source | Linux (Rust + GTK4) | Disegno vettoriale, forme | Tratti salvati come vettori, non come pixel |

Prezzi dall'App Store e dalle pagine collegate, consultate il 7 dicembre 2026; variano per paese.

## Funzionalità

L'MVP copre quello che si usa davvero a lezione; tutto il resto aspetta che la scrittura sia fluida, perché è l'unica cosa che decide se l'app verrà usata.

**MVP — da avere per smettere di usare CollaNote/Noteful**

- Libreria con cartelle e quaderni, copertina e titolo
- Pagine A4 con sfondo bianco, a righe, a quadretti o a puntini
- Penna con pressione, evidenziatore trasparente, gomma a tratto intero
- Lazo per selezionare, spostare, ridimensionare, cambiare colore
- Annulla/ripeti, tavolozza di 6–8 colori e 3 spessori preferiti
- Solo la Pencil disegna; un dito scorre, due dita zoomano (rifiuto del palmo)
- Salvataggio automatico locale, funzionamento offline
- Export di un quaderno in PDF

**Seconda fase**

- Import di PDF (slide del corso) e scrittura sopra
- Immagini e caselle di testo digitato
- Livelli, come in Noteful
- Forme perfette (linea, rettangolo, cerchio) tenendo premuto a fine tratto
- Ricerca per titolo e tag; backup completo in un file .zip

**Terza fase, se serve**

- Riconoscimento della grafia per cercare nel testo scritto a mano
- Registrazione audio collegata ai tratti, come in Notability
- Sincronizzazione tra dispositivi

**Da non fare:** account e login, funzioni di intelligenza artificiale, monetizzazione.

## Scelta della piattaforma

La PWA è l'unica strada che non richiede un Mac: un'app iPad nativa o Flutter si compila solo con Xcode, e con un ID Apple gratuito va reinstallata ogni 7 giorni.

| Opzione | Serve un Mac | Qualità della penna | Installazione su iPad | Costo | Verdetto |
| --- | --- | --- | --- | --- | --- |
| PWA (TypeScript + Canvas) | No | Buona: [Pointer Events](https://www.w3.org/TR/pointerevents/latest/) danno pressione e inclinazione; latenza un po' più alta del nativo | Safari → Condividi → Aggiungi a Home | 0 € (hosting statico gratuito) | **Scelta** |
| Nativa Swift + PencilKit | Sì, con Xcode | Ottima | Con ID gratuito: app che [scadono dopo 7 giorni](https://developer.apple.com/support/compare-memberships/kr/), massimo 3 per dispositivo | 0 € o 99 $ l'anno | Solo con un Mac |
| Flutter, partendo da Saber | Sì, per compilare per iOS | Buona | Stessi vincoli Apple della nativa | 0 €; un fork resta GPL-3.0 | Alternativa con un Mac |

**Cosa sapere della PWA su iPad**

- I dati stanno in IndexedDB. Le app aggiunte alla schermata Home sono [esenti dalla cancellazione dopo 7 giorni](https://developer.apple.com/forums/thread/710157) che Safari applica ai siti visitati. Chiedere comunque `navigator.storage.persist()`.
- L'app aperta da Home [non condivide lo spazio dati con Safari](https://bugs.webkit.org/show_bug.cgi?id=181849): usarla sempre dall'icona e prevedere un backup esportabile.
- Per non perdere campioni della Pencil si leggono gli eventi con `getCoalescedEvents()`; per ridurre la latenza il canvas si crea con [`{desynchronized: true}`](https://developer.apple.com/forums/thread/689375).
- Scribble di iPadOS può [intercettare tratti veloci](https://dev.to/skyjinxx/ipados-scribble-interfering-with-apple-pencil-canvas-drawing-in-web-browsers-3ba7) sul canvas: va gestito dal primo giorno e provato sull'iPad vero.
- Il codice si pubblica su un hosting statico con HTTPS (GitHub Pages o Cloudflare Pages); gli appunti non lasciano mai l'iPad.

## Architettura

Ogni tratto nasce dai punti della Pencil, viene levigato dal motore, disegnato subito e salvato nel modello dati; archivio, import ed export lavorano tutti su quel modello.

```
Input penna ──▶ Strumenti ──▶ MOTORE TRATTI ──▶ Rendering
(Pointer Events,  (penna,        (perfect-freehand,  (canvas a due livelli:
 disegna solo     evidenziatore, punti x, y,          live + pagina;
 pointerType pen) gomma, lazo,   pressione)           zoom e pan a 2 dita)
                  undo)               │
                                      │ tratto finito
                                      ▼
Archivio locale ◀──────────▶ MODELLO DATI ◀────────── Import PDF
(IndexedDB con Dexie,        (quaderno → pagina      (PDF.js: le slide
 salvataggio automatico)      → livello → tratto)     diventano sfondo)
                                      │
                                      ▼
                                   Export
                              (PDF del quaderno con pdf-lib,
                               backup .zip)
```

Un service worker (`vite-plugin-pwa`) tiene in cache il codice, così l'app si apre anche senza rete.

**Stack:** Vite + TypeScript (strict), perfect-freehand, Dexie (IndexedDB), PDF.js (`pdfjs-dist`), pdf-lib, vite-plugin-pwa, Vitest. Per libreria e menu un framework leggero (Svelte, oppure React); il canvas resta TypeScript puro.

**Modello dati**

- **Quaderno:** id, titolo, cartella, colore della copertina, data di modifica
- **Pagina:** id, quaderno, posizione, sfondo (bianco, righe, quadretti, puntini o pagina di un PDF)
- **Livello:** id, pagina, posizione, visibile sì/no
- **Tratto:** id, livello, strumento, colore, spessore, punti `[x, y, pressione]`

Si salvano i punti grezzi, non un'immagine: così un tratto si può ricolorare, spostare col lazo ed esportare in vettoriale.

## Roadmap a fasi

Quattro fasi, ciascuna chiusa da una prova reale sull'iPad. Non si passa alla fase successiva finché il controllo non è superato: la qualità della scrittura conta più di qualunque funzione aggiunta. Ogni fase si chiude con `/code-review`.

1. **Fase 1 — Motore di scrittura:** canvas + pressione, pan e zoom a 2 dita, annulla e ripeti, salvataggio in IndexedDB.
   - Controllo: scrivo una pagina sull'iPad, chiudo l'app e ritrovo la pagina.
2. **Fase 2 — Quaderni (MVP):** libreria e cartelle, sfondi delle pagine, evidenziatore, gomma, lazo e colori, export PDF.
   - Controllo: una settimana di lezioni usando solo questa app. Superato questo, CollaNote e Noteful non servono più.
3. **Fase 3 — PDF e ordine:** import PDF, immagini e testo, livelli e forme, ricerca, backup .zip.
   - Controllo: annoto le slide di un corso intero.
4. **Fase 4 — Extra, se servono:** ricerca nella grafia, audio sui tratti, sincronizzazione.

## Strumenti di Claude Code per questo progetto

| Cosa | Tipo | Come si installa | Quando usarla |
| --- | --- | --- | --- |
| `frontend-design` | Plugin ufficiale | `/plugin install frontend-design@claude-plugins-official` | Libreria, barre degli strumenti, impostazioni |
| `feature-dev` | Plugin ufficiale | `/plugin install feature-dev@claude-plugins-official` | Solo per le funzionalità grosse (import PDF, livelli): consuma di più |
| `webapp-testing` | Skill di anthropics/skills | Copiare `skills/webapp-testing` del repository in `.claude/skills/` | Aprire l'app con Playwright, screenshot, errori in console |
| `/code-review` | Inclusa | Già presente | A fine fase, revisione del diff da parte di un agente nuovo |
| `/verify`, `/debug` | Incluse | Già presenti | Controllare una modifica; indagare un bug |
| `/prova-ipad` | Skill del progetto | `.claude/skills/prova-ipad/SKILL.md` | Avvia il server in rete locale e dice cosa provare con la Pencil |
| `/rilascio` | Skill del progetto, solo manuale | `.claude/skills/rilascio/SKILL.md` con `disable-model-invocation: true` | Test, build e pubblicazione su hosting |

**Agenti del progetto (`.claude/agents/`)**

- `revisore.md` con `tools: Read, Grep, Glob`: non modifica nulla, confronta il codice con questo SPEC.md e segnala solo problemi di correttezza.
- `cercatore.md` con `model: haiku` e strumenti di sola lettura: per domande semplici sul codice.

**Regole di lavoro**

1. Una sessione, una funzionalità; `/clear` tra compiti scollegati.
2. Per le fasi grosse, plan mode e piano approvato prima di scrivere codice.
3. `/effort low` per bozze e ritocchi grafici, `medium` per il lavoro normale, `/effort high` per bug difficili (latenza della penna).
4. Dopo due correzioni fallite: `/clear` e un prompt nuovo.
5. Ogni funzionalità ha un controllo: test Vitest su modello dati e salvataggio, screenshot per l'interfaccia, prova sull'iPad.
6. Subagenti solo per lavori indipendenti in parallelo, output lunghi o revisione; sempre con riassunti brevi.

## Fonti

- [Noteful su App Store](https://apps.apple.com/app/id1587904334)
- [CollaNote su App Store](https://apps.apple.com/bw/app/id1540956268?l=en-gb)
- [Goodnotes: le migliori app per iPad 2026](https://www.goodnotes.com/blog/best-note-taking-app-for-ipad)
- [Templacity: Goodnotes vs Notability](https://templacity.com/es/goodnotes/goodnotes-vs-notability/)
- [Saber su GitHub](https://github.com/saber-notes/saber)
- [perfect-freehand](https://github.com/steveruizok/perfect-freehand)
- [W3C Pointer Events](https://www.w3.org/TR/pointerevents/latest/)
- [Apple: confronto tra account sviluppatore](https://developer.apple.com/support/compare-memberships/kr/)
- [Apple Developer Forums: dati delle PWA oltre 7 giorni](https://developer.apple.com/forums/thread/710157)
- [Claude Code: best practices](https://code.claude.com/docs/en/best-practices.md), [subagenti](https://code.claude.com/docs/en/sub-agents.md), [skill](https://code.claude.com/docs/en/skills.md)

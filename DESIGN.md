# Prefyre — Sistema di Design (`DESIGN.md`)

Nome: **Prefyre** (*prefill + fire*, si legge *prifàier*), CLI `prefyre`, cartella dati `%USERPROFILE%\.prefyre`.
Direzione visiva: app desktop Windows (Tauri 2 + Rust + WebView2) minimalista e nativa, con barra laterale opaca, barra strumenti superiore traslucida, capsula centrale del modello acceso e flusso dei token integrato a tutta larghezza.

---

## 1. Principi visivi

Finestra di progetto `1440×900`, finestra minima `1024×680`.

- **Il modello acceso al centro della barra in alto**: una capsula (`400×36px`, `384px` sotto `1180px`) mostra stato, nome, fase, velocità live e barra di avanzamento. Da lì si apre il cambio modello in qualsiasi schermata, sostituendo colonna destra e badge laterale.
- **Due materiali**: barra laterale piena (`--m-side`) e barra strumenti traslucida (`--m-bar` con `backdrop-filter: blur(24px) saturate(1.5)` fuori dal Monitoraggio; trasparente sul Monitoraggio). Ombre morbide solo per i livelli che galleggiano (menu, popover, fogli, notifiche, ispettore flottante).
- **Colore riservato a dati e stati**: VRAM blu (`--vram`), RAM magenta (`--ram`), SSD arancione (`--ssd`); verde (`--ok`) per acceso/pronto, ambra (`--warn`) per caricamento/avviso, rosso (`--err`) per errori. Il comando principale usa il colore del testo (`--ink` con testo `--on-ink`).
- **Gerarchia e contenitori**: elenchi raggruppati (`.grp` con righe `.li`), mai riquadri annidati dentro riquadri; i dettagli tecnici vivono nell'ispettore laterale destro (`InspectorPane`), chiuso all'apertura e richiamabile con `Ctrl+I`.
- **Finestra Windows integrata**: `decorations: false`, area di trascinamento (`data-tauri-drag-region`), doppio clic per ingrandire/ripristinare, controlli Windows nativi (Riduci a icona, Ingrandisci/Ripristina, Chiudi collegato al percorso di chiusura in `docs/CHIUSURA.md`), scorciatoie con `Ctrl`.
- **Onestà sui dati (`src/lib/contract.ts`)**: ogni dato `null` è dichiarato (`Non disponibile da questo motore`, `Nessun motore in esecuzione`, `GPU NVIDIA non rilevata`); ogni dato calcolato riporta `calcolato`; un motore esterno resta sempre in sola lettura con `Scollega`.

---

## 2. Token, raggi e movimento (`src/app.css` e `src/lib/themes.ts`)

- **Spazi**: `--s1` (`4px`), `--s2` (`8px`), `--s3` (`12px`), `--s4` (`16px`), `--s5` (`24px`), `--s6` (`32px`), `--s7` (`48px`).
- **Raggi continui**: `--r-ctl` (`9px`), `--r-group` (`14px`), `--r-pop` (`16px`), `--r-sheet` (`22px`). Dove il motore web supporta `corner-shape: squircle`, i raggi salgono a `14 / 26 / 30 / 42px` con curva continua.
- **Dimensioni strutturali**: `--bar` (`52px`), `--side` (`232px`, `64px` in `data-side="mini"`), `--insp` (`400px`). Soglie: sotto `1240px` l'ispettore galleggia sopra il contenuto; sotto `1180px` la barra laterale parte ridotta; sotto `760px` di altezza `--t-hero` scende da `104px` a `80px`.
- **Movimento**: molla `--spring` scritta con `linear(...)`, curva `--ease` (`cubic-bezier(0.22, 1, 0.36, 1)`), pressioni `120ms`, spostamenti `420ms`, popover/fogli `340ms`, ingresso tramite `@starting-style`. Con `prefers-reduced-motion: reduce` o `motion === 'reduced'` (`data-moto="reduced"` / `data-reduced-motion="true"`) le transizioni si azzerano. Le cifre live cambiano senza animazione e usano `tabular-nums`.

---

## 3. Tipografia (bundling locale SIL OFL 1.1)

Inclusa in `src/assets/fonts/` senza richieste di rete (licenze in `public/fonts/LICENZA-Inter-OFL.txt` e `public/fonts/LICENZA-JetBrainsMono-OFL.txt`):
- **UI e flusso**: `'Inter Prefyre', 'Segoe UI Variable', 'Segoe UI', sans-serif` (variabile, `font-optical-sizing: auto`). Scala: `--t-min` `11.5px`, `--t-sub` `12.5px`, `--t-body` `13.5px`, `--t-lead` `15px`, `--t-title` `22px`, `--t-page` `28px`, `--t-hero` `104px` (`80px` sotto `760px` di altezza).
- **Percorsi, comandi, log e terminali**: `'JetBrains Prefyre', 'Cascadia Mono', Consolas, monospace` (`font-variant-ligatures: none`).

---

## 4. Viste, componenti condivisi e flusso

- **Shell (`src/App.svelte`)**: `.app-shell` con `SidebarRail` (6 viste, `Preferiti` con play su hover, `Terminali aperti`, GPU/VRAM, `Dati simulati` solo fuori da `__APP_BUILD__`), `TopToolbar` (toggle sidebar `Ctrl+B`, capsula `#b-now`, arresto/annulla/scollega, ricerca `Ctrl+K`, ispettore `Ctrl+I`, controlli finestra Windows) e vista attiva. `ModelSwitcherPopover`, `CommandPalette`, `ThemePickerModal`, `ExternalEngineModal`, `ConfirmModal` (uscita) e `ToastStack` (notifiche impilate in alto a destra con dettaglio sotto e azione `.btn`) vivono fuori da `.app-shell` per evitare problemi di `backdrop-filter` e `inert`.
- **Monitoraggio (`MonitorView.svelte`)**:
  - Testata con stato, numero grande (o parola di stato `44px`), picco/media o avanzamento di avvio/lettura prompt, e azioni contestuali (copia endpoint, `Chat rapida`, split button harness o `Scollega`).
  - **Flusso integrato (`FlowChamber.svelte` + `src/lib/camera/flow*.ts`)**: fondo trasparente a tutta larghezza senza riquadro; mostra nastri VRAM/RAM/SSD (`TIER_COLORS` identici a `--vram`/`--ram`/`--ssd`), bozza scartata, asse temporale e lettura al passaggio del mouse. `topInset` viene misurato dinamicamente con `ResizeObserver` su testata e azioni per evitare sovrapposizioni a `1440×900` e `1024×680`. `showFailure={false}` e `showElapsed={false}` evitano doppioni con `.fail` e testata. Le barre «Ultimi 20 secondi» e il riquadro «Dove sta il modello» sono stati rimossi; l'hit degli esperti compare in `Questo PC` (a tutta larghezza) e in `InspectorPane > Motore`.
  - `InspectorPane.svelte`: 5 schede (`Richieste`, `Motore` con mappa degli esperti 256 celle mouse/tastiera e polling ogni `5s`, `Build`, `Modello` con `.savebar`, `Log`).
- **Libreria (`LibraryView.svelte`)**: split `340px` (`316px` stretto) + dettaglio; ricerca, popover motore/ordine (`sort`), scansione, filtro stato segmentato, `SectionNotice` su errori sezione, `Nuovi sul disco` con configurazione inline, `Con blocchi` richiudibile, segnalazioni con rimedi rapidi, 2 colonne `Esecuzione`/`Campionamento`, `.savebar` sticky, menu `…` (`more`) e conferme.
- **Harness (`HarnessesView.svelte` + `XtermPane.svelte`)**: split `288px` + area schede/terminale; `Nuova sessione` con `Sfoglia`, popover recenti (`rec`), modello, `Anteprima modifiche` in foglio `.sheet` diff (`Applica con backup`), `Ripristina` con conferma e `Accesso completo` per singola sessione; `XtermPane` con ricerca `Ctrl+F`, copia/incolla, nota DeepSeek e conferma link esterni.
- **Velocità (`BenchView.svelte`)**: avvio prova con barra avanzamento, classifica `.rk` con controllo segmentato a 4 misure, grafico SVG andamento temporale con selettori `Riferimento`/`Da confrontare` e delta colorati, storico tabellare con righe di testo precedente attenuate (`--ink-2`) e nota dedicata.
- **Chat rapida (`ChatView.svelte`)**: colonna `720px`, suggerimenti iniziali, bolla utente a destra, risposte assistente con `Ragionamento` richiudibile (chevron a molla), errori chat in `--err` con `Riprova`, composer pillola flottante e `Vai in fondo`.
- **Impostazioni (`SettingsView.svelte`)**: colonna `680px`, 8 swatch tema + `Gradiente personalizzato`, `Movimento`, interruttori chiusura/avvio Windows, slider soglia GPU, gestione cartelle modelli e licenza caratteri `Inter e JetBrains Mono`.

---

## 5. Temi (8 predefiniti + 1 personalizzato WCAG AA)

Schema in `AppSettings.theme` (`src/lib/contract.ts`). I 6 temi scuri (`banco-di-prova`, `acciaio-artico`, `forgia-rame`, `foresta-smeraldo`, `blu-prussia`, `cremisi-vulcanico`) e i 2 temi chiari (`carta-svizzera`, `sabbia-solare`) derivano superfici, bordi e testo da `from`/`to`/`angleDeg`, calibrando `--ink-2` e gli stati per mantenere contrasto WCAG AA su ogni superficie. Per il tema personalizzato (`preset: "custom"`), colori troppo medi vengono schiariti o scuriti automaticamente e il foglio Temi dichiara l'intervento (`veilApplied`).

---

## 6. Chat rapida: scorrimento

La conversazione (e il riquadro `.reasoning-text`, alto al massimo un terzo della finestra) segue la risposta che cresce tramite `{@attach ...}` e `src/lib/utils/scrollFollow.ts`, preservando la selezione del testo durante lo streaming. Si ferma se si scorre in su, si clicca fuori da `.reasoning-toggle` o si seleziona testo; riparte tornando in fondo, con «Vai in fondo» (morbido salvo movimento ridotto) o inviando un nuovo messaggio.

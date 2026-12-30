# Prefyre — Sistema di Design (`DESIGN.md`)

Nome: **Prefyre** (*prefill + fire*, si legge *prifàier*), CLI `prefyre`, cartella dati `%USERPROFILE%\.prefyre`.
Direzione visiva approvata ed elevata in F2a: **Banco di Prova — Camera di Flusso WebGL2** (`src/`).

---

## 1. Identità, marchio e principi

Prefyre è uno strumento desktop Windows 11 (Tauri 2 + Rust + WebView2) per avviare, monitorare e collegare gli LLM locali agli harness CLI. Finestra ottimale `2560×1440` a `180 Hz`, finestra minima `1024×680`.

- **Nome e modularità**: il nome mostrato nell'interfaccia vive nella sola costante applicativa `APP_NAME = 'Prefyre'` (`src/lib/brand.ts`); zero residui di `"Plancia"` nelle stringhe visibili.
- **Segno grafico (marchio)**: geometria ottica pura priva di lettere ("P") e di fiammelle stereotipate — tre linee convergenti in tinta prefill (`--accent-prefill`) che si comprimono contro una fenditura verticale d'innesco (`--ink-primary`) ed esplodono in un impulso orizzontale di token (`--accent-decode`).
- **Gerarchia aperta (anti-scatole)**: lo schermo principale (`Monitoraggio`) organizza la vista in tre piani netti:
  1. **Intestazione e numeri eroici non incorniciati** direttamente sul fondo a gradiente lineare (`54 px` tabulari su 1440p con `min-width` stabile anti-salto, più 4 metriche secondarie separate da filetti verticali da `1 px`).
  2. **Camera di Flusso WebGL2 protagonista** al centro (`flex: 1 1 auto`, cresce dinamicamente fino a ~`600+ px` su `2560×1440` azzerando il vuoto inferiore; `244 px` su `1024×680`).
  3. **Fascia hardware orizzontale lineare** (4 colonne senza card: VRAM, Termica/Potenza, Esperti MoE, Sistema/SSD) seguita dal **pannello Dettagli tecnici apribile** (Richieste recenti, Build e hardware, Impostazioni modello, Log processo).
- **Onestà rigorosa sui dati (`src/lib/contract.ts`)**:
  - Dato `null`: non si anima mai e dichiara esplicitamente `Non disponibile da questo motore` (o `Non disp.` in spazi compatti).
  - Dato calcolato (`inference.derived`): porta il tag `Calcolato`.
  - Motore esterno agganciato (`RunState.state === 'ready' && modelId === null && owned === false`, con `readyAt: null`): mostra intestazione `Motore esterno (sola lettura)`, avviso con PID e pulsante `Scollega` (`detach_external`) che smette di osservarlo senza chiuderlo mai.
  - Campi impostazioni (`ModelEntry.editableSettings`, inclusa `port`): solo i campi inclusi sono modificabili; gli altri restano disabilitati con badge `Sola lettura`.
  - Fuori da Tauri (modalità simulata): badge discreto e cliccabile `Dati simulati` nel piè della rail che apre il cassetto scenari dev/demo (**nessuna** barra `"Stato"` permanente nella UI vera).

---

## 2. Stack UI (F2a)

- **Stack**: **Svelte 5** (Runes `$state`, `$derived`, `$effect`), **TypeScript strict**, **Vite**, **CSS nativo con custom properties**, **WebGL2** con fallback pulito su **Canvas 2D**, **Vitest** e **Playwright**.
- **Separazione netta dei moduli**:
  - `src/lib/api.ts`: interfaccia unificata `PrefyreApi` con implementazione Tauri (`invoke` / `listen` se `__TAURI_INTERNALS__` è presente) e implementazione simulata basata su **33 profili d'esempio** (15 avviabili, 18 con blocchi).
  - `src/lib/camera/engine.ts`: logica pura di simulazione, interpolazione esponenziale fra campioni a `2 Hz`, fisica particelle e macchina d'innesco (zero dipendenze DOM, testata con Vitest).
  - `src/lib/camera/webglRenderer.ts`: renderer **WebGL2 istanziato** (`gl.drawArraysInstanced`) + shader atmosferico a singolo triangolo + fallback automatico Canvas 2D.
  - `src/lib/camera/hudOverlay.ts`: livello testuale 2D sovrapposto via CSS ridisegnato **solo** ai tick `2 Hz`, al resize o al cambio tema (zero costo per frame a 120–180 Hz).
  - `src/lib/themes.ts`: 8 temi predefiniti + 1 personalizzato + motore reale di verifica e stabilizzazione WCAG AA.

---

## 3. Protagonista: Camera di Flusso Token (WebGL2 istanziata)

Sostituisce il classico grafico a linea con una camera ottica WebGL2 a 2 passaggi (1 triangolo di campo atmosferico/shockwave + 1 sola draw call istanziata fino a `960` particelle con antialiasing SDF analitico in fragment shader, `antialias: false` e buffer 1:1 CSS per minimizzare VRAM e GPU).

### Stati e comportamento visivo
1. **Prefill (`activity === 'prefill'`)**: sciame denso (~`860` istanze prismatiche) che entra lungo tutta l'altezza sinistra e si comprime fisicamente dentro un imbuto iperbolico contro la barriera mobile guidata da `prefillProgress`, con incremento di pressione, onde stazionarie e incandescenza verso l'innesco.
2. **Innesco Prefill → Decode (momento firma, `~820 ms`)**: al passaggio `prefill → decode`, la fenditura raggiunge il picco di compressione (`0–180 ms`), scatena un'onda d'urto radiale anamorfica con lampo orizzontale e raffica di particelle ad alta velocità (`180–680 ms`) ed esegue il viraggio cromatico continuo nel getto di decode.
3. **Decode (`activity === 'decode'`)**:
   - **Getto destro pieno (~`460` istanze in 3 strati di parallasse)**: si apre a ventaglio aerodinamico occupando ~`65–70%` dell'altezza della camera con turbolenza sinusoidale controllata, scie di lunghezza e luminosità proporzionali a `decodeTps` interpolato fluidamente.
   - **Condotti esperti Basalt (~`210` istanze, solo se `experts !== null`)**: tre fasci cubici di Bézier convergenti nel gate centrale — **VRAM** (`--accent-decode`), **RAM** (`--accent-prefill`) e **SSD** (`--ink-secondary`) — pesati sui byte reali. Con `experts === null` (es. `llama.cpp`), mostra un singolo ingresso pulito e dichiara `Esperti MoE: non disponibile da questo motore`.
   - **Gate speculativo MTP (solo se `draftAcceptance !== null`)**: i token di bozza scartati (`1 - draftAcceptance`) deviano in archi balistici come anelli cavi luminosi che decadono in `~350 ms`. Con `draftAcceptance === null`, zero anelli e nota `MTP non disp.`.
   - **Storia della velocità in secondo piano**: curva traslucida integrata nello shader di sfondo con linea media tratteggiata e scala discreta a destra.
4. **Caricamento nella stessa camera (`RunState.state === 'starting'`, interrompibile)**: nessuna griglia di 4 barre né percentuali inventate per singolo livello di memoria. La stessa camera mostra tre flussi di pacchetti che salgono dai banchi reali **VRAM GPU**, **RAM Sistema** e **Lettura SSD** (mostrando **esclusivamente** le letture reali di `TelemetryTick`) verso il risonatore ottico centrale, guidato solo da `RunState.phase` e `RunState.progress: number | null`. Quando `progress === null` il risonatore esegue un'onda di scansione continua e mostra `In corso · attesa /health` (**zero valori di ripiego inventati**). Pulsante **`Annulla caricamento`** sempre immediato.
5. **Errore (`RunState.state === 'failed'`)**: linea rossa statica (`rAF` spento), codice di uscita, causa leggibile, `logTail` ispezionabile e pulsante di riprova.
6. **Fermo (`activity === 'idle'`)**: calma completa. Ciclo `requestAnimationFrame` spento (`0%` GPU), fenditura a riposo e curva storica ferma.
7. **Accessibilità movimento e risparmio**:
   - A `document.hidden === true`, il loop `rAF` si arresta all'istante (zero ridisegni anche ai tick) e l'app chiama `set_visible(false)` abbassando la telemetria a `0,2 Hz`.
   - Con `prefers-reduced-motion: reduce` o `settings.motion === 'reduced'`, disegna solo fotogrammi statici aggiornati a `2 Hz`.

---

## 4. Sistema Temi (8 predefiniti distinti + 1 personalizzato WCAG AA)

Schema in `AppSettings.theme` (`src/lib/contract.ts`):
```ts
theme: { preset: string; custom: { from: string; to: string; angleDeg: number } | null };
```
- Con tema personalizzato `preset` vale `"custom"` e `custom !== null`; scegliendo un preset, `custom` conserva l'ultimo valore personalizzato oppure `null`. Predefinito: `"banco-di-prova"`.
- Il selettore temi mostra per ciascuno degli 8 preset (e per il custom) l'anteprima dal vivo del **gradiente lineare reale** insieme a una **mini-camera animata** (guidata da un singolo `rAF` attivo solo a modale aperta). Etichette esclusivamente in italiano (`Colore iniziale`, `Colore finale`, `Angolo`).

### Gli 8 temi predefiniti (6 scuri ben distinti + 2 chiari)

| ID preset | Nome | Polarità | Gradiente (`iniziale` → `finale`, angolo) | Accento Decode | Accento Prefill | Contrasto min. reale |
| :--- | :--- | :--- | :--- | :--- | :--- | ---: |
| `banco-di-prova` | **Banco di prova** *(predefinito)* | Scuro | `#272018` → `#0F0D0B` · `135°` | `#F0B342` | `#49C7B0` | `6,0:1` |
| `acciaio-artico` | Acciaio artico | Scuro | `#10354A` → `#071521` · `142°` | `#43E6CD` | `#6CBAFF` | `4,8:1` |
| `forgia-rame` | Forgia di rame | Scuro vivace | `#4A1F12` → `#160B08` · `130°` | `#FF9B4F` | `#4CD6BA` | `5,3:1` |
| `foresta-smeraldo` | Foresta smeraldo | Scuro vivace | `#0E3A28` → `#071610` · `148°` | `#7AE882` | `#F3C34B` | `4,8:1` |
| `blu-prussia` | Blu Prussia | Scuro vivace | `#153166` → `#08132B` · `140°` | `#FFB84C` | `#6AC8FF` | `4,8:1` |
| `cremisi-vulcanico` | Cremisi vulcanico | Scuro vivace | `#4C1328` → `#17080F` · `132°` | `#FF7D5C` | `#F8C652` | `5,5:1` |
| `carta-svizzera` | Carta svizzera | **Chiaro** | `#F7F8F5` → `#D5DFD4` · `148°` | `#C73312` | `#1253B5` | `5,7:1` |
| `sabbia-solare` | Sabbia solare | **Chiaro** | `#FDF5E7` → `#DFC7A4` · `135°` | `#096962` | `#B54812` | `4,8:1` |

### Garanzia reale WCAG AA nel tema personalizzato (`src/lib/themes.ts`)
1. Il motore campiona **5 punti lungo l'intero gradiente lineare** (`t = 0, 0.25, 0.5, 0.75, 1`) più tutte le superfici opache/compositate (`rail`, `library`, `surface`, `surface2`, `chamber`).
2. Se il gradiente scelto dall'utente include estremi o mezzi toni incompatibili con AA su tutta la superficie (es. `#000000 → #FFFFFF` oppure `#808080 → #808080`), applica automaticamente il **minimo velo tonale correttivo** sullo sfondo effettivo e calibra **tutti e tre i livelli di testo** (`inkPrimary`, `inkSecondary`, `inkMuted`), gli inchiostri sui pulsanti e gli stati `Avviso`/`Errore` finché il contrasto minimo reale su ogni campione è `>= 4,5:1`.
3. La UI mostra sempre il **valore reale minimo calcolato** (mai un badge hardcoded) e segnala esplicitamente `"Velo di contrasto attivo"` quando il gradiente estremo è stato stabilizzato. Verificato da test Vitest su tutti gli 8 preset + `#000000→#FFFFFF`, `#808080→#808080` e altre combinazioni estreme.

---

## 5. Tipografia (bundling locale SIL OFL 1.1)

Caratteri inclusi **in locale** nel bundle Vite (`@fontsource-variable/mona-sans` e `@fontsource/jetbrains-mono`, **zero** richieste CDN di rete) con testo completo della licenza SIL OFL 1.1 in `public/fonts/OFL.txt`:
- **UI**: `'Mona Sans Variable', 'Mona Sans', 'Segoe UI', system-ui, sans-serif`
- **Numeri, telemetria e log**: `'JetBrains Mono', 'Cascadia Mono', Consolas, monospace` con `font-variant-numeric: tabular-nums` e `min-width` stabili anti-salto.

---

## 6. Layout responsive e catalogo d’esempio (33 profili: 15 avviabili / 18 con blocchi)

| Viewport | Griglia shell | Comportamento chiave |
| :--- | :--- | :--- |
| **`2560×1440` (`> 1320px`)** | `226px` Rail · `1fr` Stage · `432px` Libreria | Camera `flex: 1` (`~620 px`), zero quarto inferiore vuoto, Dettagli tecnici aperti di default (`height >= 1020px`), fascia hardware 4 colonne. |
| **`1024×680` (`<= 1320px`)** | `56px` Rail icone · `1fr` Stage · `316px` Libreria | Rail a sole icone + swatch tema + puntino scenari simulati. Camera `244 px`, fascia hardware `2×2`, tab dettagli compatte senza troncamenti, Dettagli chiusi di default. Zero overflow orizzontale. |

La libreria separa i **15 profili avviabili** nella lista principale dai **18 profili con blocchi** (16 `model-file-missing`, 2 `model-part-missing`) ancorati nel footer espandibile con causa e rimedio per ciascun profilo.

---

## 7. Misure reali di risorse in finestra VISIBILE Microsoft Edge / WebView2

### Metodo
- **Hardware**: NVIDIA GeForce RTX 5060 8 GB (Driver `621.47`, CUDA `13.5`), AMD Ryzen 5 7600X (12 thread logici), Windows 11, monitor `2560×1440` a `180 Hz`.
- **Ambiente**: finestra **visibile** (non headless!) Microsoft Edge (`msedge.exe --app=... --window-size=2560,1440`, stesso motore Chromium/Blink di WebView2) su build di produzione `dist/` servita in locale su `127.0.0.1`, profilo temporaneo preriscaldato prima della cattura.
- **Campionamento**: finestre di `6 s` per stato dopo stabilizzazione; CPU % calcolata dal delta di `TotalProcessorTime` sull'intero albero processi `msedge.exe` diviso `(wallSec × 12)`; GPU % e VRAM (MiB) rilevate a `1 Hz` con `nvidia-smi`; stato nascosto verificato minimizzando realmente la finestra con `ShowWindow(hWnd, SW_MINIMIZE)` (`document.hidden === true`).

### Risultati misurati F2b (`2560×1440`, finestra Edge visibile — 8 processi browser/GPU/renderer)

| Stato | CPU % totale | GPU % | VRAM totale sistema | VRAM aggiunta vs `about:blank` | RAM albero Edge (netta pagina) | Esito |
| :--- | ---: | ---: | ---: | ---: | ---: | :--- |
| `about:blank` (baseline Edge `2560×1440`) | `0,08%` | `0%` | `959,0 MiB` | `0 MiB` | `387,4 MB` (`0 MB`) | — |
| **Monitoraggio `decode`** (WebGL2 + grafico adattivo) | **`1,25%`** | **`3,8%`** | `1.157,0 MiB` | `+198,0 MiB` | `483,3 MB` (`+95,9 MB`) | Entro limiti ✅ |
| **Harness con terminale `xterm.js` aperto** (Claude Code + mini-flusso) | **`1,14%`** | **`0,3%`** | `1.031,7 MiB` | `+72,7 MiB` | `498,8 MB` (`+111,4 MB`) | Entro limiti ✅ |
| **Monitoraggio `idle` visibile** (`rAF` spento) | **`0,07%`** | **`0,2%`** *(rumore DWM)* | `1.026,0 MiB` | `+67,0 MiB` | `511,1 MB` (`+123,7 MB`) | CPU `< 2%` ✅ |

## 8. Architettura completa F2b (schermate, accessibilità e robustezza)

- **Split modulare**: `App.svelte` ridotto a shell leggero (~170 righe), affiancato da `src/lib/state/appState.svelte.ts` (bootstrap resiliente listen-before-invoke, caricamento isolato per sezione, guardia `settingsLoaded` prima di `save_settings`, gestione `AppError` su ogni comando), `src/lib/views/` (`MonitorView`, `LibraryView`, `HarnessesView`, `BenchView`, `ChatView`, `SettingsView`), `src/lib/components/` (`SidebarRail`, `MiniFlowBadge`, `FlowChamber`, `ModelLibrary`, `TechDetailsDock`, `EngineDetailsPane`, `XtermPane`, `ExternalEngineModal`, `ConfirmModal`, `ThemePickerModal`, `CommandPalette`, `ToastStack`, `FirstRunBanner`) e `src/lib/utils/` (`library`, `bench`, `diff`, `terminal`, `chat`, `speedChart`, `focusTrap`).
- **Continuità visiva**: nelle schermate diverse dal Monitoraggio la barra laterale mostra un **mini-flusso animato** (`MiniFlowBadge`) sincronizzato allo stato reale e spento automaticamente in idle, a finestra nascosta o con movimento ridotto.
- **Vista `Motore` (Basalt) dentro Dettagli tecnici**: espone slot, cache conversazioni, record/totali (senza `costUsd`), VRAM per parte/PCIe e **Mappa degli esperti** (polled solo a vista aperta e al massimo ogni 5 s). Prefill live Basalt etichettato `media durante la lettura`; `gpu.throttle === null` con GPU presente dichiarato come `Nessun rallentamento`; Fermion con `inference: null` senza flusso inventato.
- **Contrasto e tastiera**: `selectedRowHex` incluso nella calibrazione WCAG AA di tutti gli 8 temi + custom (`>= 4,5:1`), focus trap + `Esc` su ogni modale, frecce su `Ctrl+K`, 0 violazioni `critical`/`serious` su `@axe-core/playwright` su tutte le schermate (sia `2560×1440` sia `1024×680`). Movimento predefinito `'system'`, `build.assetsInlineLimit: 0` per CSP Tauri.

- **Nota architetturale**: l'uso di WebGL2 con `antialias: false` (antialiasing analitico SDF negli shader), framebuffer WebGL 1:1 CSS (con HUD testuale 2D a DPR `1,5x` ridisegnato solo a `2 Hz`), cadenza fluida fino a ~`105–120 fps` su pannello `180 Hz` e arresto immediato su `document.hidden` consente di rispettare **tutti** i limiti con ampio margine senza sacrificare la qualità visiva della Camera di Flusso. La RAM totale del binario Tauri 2 + WebView2 completo non è stata misurata.

## Chat rapida: scorrimento

La conversazione (e il riquadro del ragionamento, alto al massimo un terzo della finestra) segue la
risposta che cresce, senza animazioni. Si ferma se si scorre in su, si clicca o si seleziona; riparte
tornando in fondo, con «Vai in fondo» (scorrimento morbido, immediato col movimento ridotto) o con un
nuovo messaggio. Aprire il riquadro porta in fondo; chiuderlo non cambia nulla.

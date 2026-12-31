<p align="center">
  <img src="src-tauri/icons/prefyre.svg" width="128" height="128" alt="Logo di Prefyre">
</p>

<h1 align="center">Prefyre</h1>

<p align="center">App desktop per Windows che avvia, controlla e usa i modelli di linguaggio che girano sul tuo PC.</p>

<p align="center">
  <img src="https://img.shields.io/badge/Windows-11-0078D4" alt="Windows 11">
  <img src="https://img.shields.io/badge/Tauri-2-24C8D8" alt="Tauri 2">
  <img src="https://img.shields.io/badge/licenza-MIT-green" alt="Licenza MIT">
</p>

Le immagini usano dati simulati: nomi dei modelli, percorsi e velocità sono inventati e non sono
misure.

![Monitoraggio: dal modello fermo si avvia Aurora 32B Turbo; i nastri VRAM, RAM e SSD si riempiono durante il caricamento, la barra della lettura del prompt si consuma, parte la generazione con i token al secondo, poi il modello viene fermato](docs/immagini/flusso.gif)

[Cosa fa](#cosa-fa) · [Schermate](#schermate) · [Motori](#motori-supportati) ·
[Harness](#harness-supportati) · [Requisiti](#requisiti) · [Installazione](#installazione-da-sorgente) ·
[Aggiungere un modello](#aggiungere-un-modello) · [Verifica](#verifica) · [Limiti](#limiti) ·
[Licenza](#licenza) · [English](#english)

È scritta con Tauri 2, Rust e Svelte, ha anche un comando da terminale (`prefyre`) e
l'interfaccia è in italiano.

## Cosa fa

- Raccoglie in una libreria i profili dei modelli che trova sul PC e dice quali non sono avviabili e
  perché.
- Avvia e ferma un modello alla volta, controllando prima porta e file.
- Mostra dal vivo quello che il motore dichiara: velocità, contesto, lettura del prompt, VRAM,
  temperatura, RAM. Un dato che il motore non dà è indicato come non disponibile.
- Disegna il modello acceso come un flusso: tre nastri per i pesi in VRAM, RAM e SSD (quando il
  motore dà le quote), la lettura del prompt e, in uscita, l'andamento della velocità nel tempo.
- Apre gli harness in un terminale interno, collegati al modello locale solo per quella sessione.
- Ha una chat di prova e una prova di velocità con lo storico.

## Schermate

In alto al centro una capsula mostra il modello acceso, la fase e la velocità, e da lì si cambia
modello. A sinistra ci sono le sezioni, i preferiti e i terminali aperti. `Ctrl+K` apre i comandi
rapidi, `Ctrl+B` riduce la barra laterale, `Ctrl+I` apre i dettagli del Monitoraggio.

| ![Monitoraggio con un modello in generazione: token al secondo, nastri VRAM, RAM e SSD, lettura del prompt, contesto e stato del PC](docs/immagini/monitoraggio.png) | ![Libreria: elenco dei profili con filtri e, a destra, il dettaglio del modello con le impostazioni di esecuzione e campionamento](docs/immagini/libreria.png) |
| :---: | :---: |
| Monitoraggio durante la generazione | Libreria: elenco e impostazioni del modello |
| ![Harness: elenco a sinistra e terminale interno con una sessione di Claude Code collegata al modello locale](docs/immagini/harness.png) | ![Foglio Temi: otto temi pronti, sei scuri e due chiari, e un gradiente personalizzato](docs/immagini/temi.png) |
| Harness e terminale interno | Scelta del tema |

## Motori supportati

| Motore | Dove Prefyre cerca i profili (nella cartella utente) |
| --- | --- |
| llama.cpp | `llm\start-*.ps1`, `llm\*\avvia-*.ps1`, `llm\llm-server.ps1` |
| Ollama | `.ollama\models` |
| Basalt | `basalt\*\profilo*.json`, `basalt\basalt_config*.json` |
| Fermion | `fermion\*\profilo.json` |
| Strata | `AppData\Local\Strata\install\run-*.bat` |

Propone inoltre i pesi senza profilo trovati in `llm\models`, `llm\*\models`, `basalt\models`,
`.fermion\models` e nelle cartelle aggiunte dalle Impostazioni. Un altro server si descrive a mano
con un manifesto `custom`. I motori non sono inclusi: vanno installati a parte.

## Harness supportati

Claude Code, OpenCode, Hermes e DeepSeek Harness si collegano al modello locale. Antigravity si può
solo aprire: non accetta modelli locali. Dettagli e limiti in [docs/HARNESS.md](docs/HARNESS.md).

## Requisiti

- Windows 11 con WebView2.
- Per compilare: Node.js 22.12 o successivo (o 24), Rust stabile con la toolchain MSVC e gli
  strumenti di compilazione di Visual Studio (C++).
- Scheda NVIDIA per i dati di GPU e VRAM.
- Almeno un motore fra quelli sopra e i pesi di un modello.

## Installazione da sorgente

Dalla cartella del repository:

```
npm ci
npm run installer
```

Il pacchetto NSIS finisce in `src-tauri\target\release\bundle\nsis\`. Installa l'app per l'utente
corrente, mette `prefyre.exe` nel `PATH` e crea un collegamento sul desktop. Il pacchetto **non è
firmato**: Windows può mostrare un avviso prima di eseguirlo.

I dati stanno in `%USERPROFILE%\.prefyre`; la variabile `PREFYRE_HOME` li sposta.

Solo l'interfaccia, con dati simulati, nel browser: `npm run dev`.

## Aggiungere un modello

```
prefyre scan                              # importa i profili e cerca pesi nuovi
prefyre add --from "C:\Modelli\mio.gguf"  # oppure: prefyre add --file manifesto.json
prefyre test <id>                         # avvia, chiede una risposta, ferma
```

La guida completa, con un manifesto di esempio per ogni motore, è in
[docs/AGGIUNGERE_UN_MODELLO.md](docs/AGGIUNGERE_UN_MODELLO.md).

## Verifica

```
npm run verifica
```

Esegue controllo dei tipi, lint, test dell'interfaccia (Vitest e Playwright, che usa Microsoft
Edge), build, `cargo fmt`, `clippy` e `cargo test`.

## Limiti

- Solo Windows.
- La telemetria della GPU richiede una scheda NVIDIA.
- L'installer non è firmato.
- Quanto si vede dal vivo dipende dal motore: alcuni non dichiarano la velocità durante la risposta.
- I profili si importano solo se seguono i nomi e le cartelle della tabella; altrimenti va scritto il
  manifesto.
- L'interfaccia è solo in italiano.

## Licenza

MIT, vedi [LICENSE](LICENSE). Componenti di terze parti in [THIRD_PARTY.md](THIRD_PARTY.md).
Per contribuire: [CONTRIBUTING.md](CONTRIBUTING.md).

## English

Prefyre is a Windows desktop app (Tauri 2, Rust, Svelte) to start, monitor and use local LLMs, with a
companion CLI (`prefyre`). It manages llama.cpp, Ollama, Basalt, Fermion, Strata and custom servers
that you install yourself, and connects Claude Code, OpenCode, Hermes and DeepSeek Harness to the
running model for the current session only. Screenshots use simulated data.

Build from source with `npm ci && npm run installer` (Node.js 22.12+, Rust MSVC, Visual Studio C++
build tools). Limits: Windows only, GPU telemetry needs an NVIDIA card, the installer is unsigned,
and the interface is in Italian. MIT license.

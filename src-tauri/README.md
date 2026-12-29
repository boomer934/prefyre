# Core di Prefyre

- `crates/core`: manifesti, importatori, catalogo, runner, motori esterni, telemetria,
  benchmark, stima della memoria (usato da app e CLI).
- `crates/cli`: il comando `prefyre`. `crates/fake-engine`: finto motore per le prove.
- `src/main.rs`: app Tauri (comandi ed eventi del contratto); `src/desktop.rs`: area di
  notifica, chiusura, visibilità, avvio con Windows, notifiche. `nsis/hooks.nsh`: cosa fanno in più
  installazione e disinstallazione (CLI in `bin\`, PATH, collegamento, dati).
- `frontendDist` è `../dist`: prima di `cargo test` in una copia pulita serve `npm run build`.

## Cambiare nome

Si modifica `crates/core/src/brand.rs`, poi `cargo test` indica le righe di `Cargo.toml` e
`tauri.conf.json` da allineare (non possono leggere quel file). I nomi dei pacchetti Rust
(`plancia-core`, `plancia-cli`) sono interni e possono restare.

## Verifiche

Dalla radice: `npm run verifica`. Il PC si controlla con `cargo run -p plancia-cli -- doctor --json`.

## CLI

`scan`, `list`, `show`, `add --file|--from`, `validate <id>|--all`, `test`, `start`, `stop`,
`status` (con i valori dal vivo), `bench`, `remove`, `doctor`, `schema`, `harness list|setup|restore|open`;
`--json` ovunque. Vedi `docs/HARNESS.md` e `docs/AGGIUNGERE_UN_MODELLO.md`.

| Uscita | Significato |
| --- | --- |
| 0 | ok |
| 1 | errore generico |
| 2 | uso errato |
| 3 | configurazione non valida |
| 4 | non trovato |
| 5 | non avviabile (motore o pesi mancanti) |
| 6 | porta occupata o motore occupato |
| 7 | avvio fallito |

`PREFYRE_HOME` (predefinita `%USERPROFILE%\.prefyre`) e `PREFYRE_USER_HOME` spostano dati e
profili: servono alle prove.

## Come si comporta

- `prefyre start` lascia un supervisore staccato che possiede il motore; chi possiede il motore
  lo tiene in un Job Object, quindi se muore il motore si chiude con lui.
- App e CLI vedono lo stesso motore (`run.lock`, `run.json`, `stop.request`).
- I profili originali non si modificano: le impostazioni cambiate diventano argomenti o variabili
  nel manifesto, con copia in `backups/`.

## Telemetria

| Motore | Da dove si legge |
| --- | --- |
| Basalt | flusso `/api/state/stream`; in mancanza `/metrics` e `/slots` |
| llama.cpp | `/slots`, `/metrics` (Prefyre avvia `llama-server` con `--metrics`) e registro |
| Ollama | registro di `ollama serve` e `/slots` del suo `llama-server` |
| Fermion | registro (una riga a richiesta finita) e `/health` per la build |

2 Hz con finestra visibile, 0,2 Hz nascosta; 30 minuti di storico in memoria, benchmark in
`bench.json`. Nessun prompt finisce su disco: a llama.cpp si tolgono le opzioni verbose, a
Ollama `OLLAMA_DEBUG`. Le registrazioni vere usate dalle prove sono in
`crates/core/tests/fixtures/telemetry`.

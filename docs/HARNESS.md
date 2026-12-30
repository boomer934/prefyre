# Gli harness e il modello locale

Verificato il **29/12/2026** sulla documentazione ufficiale e sulle versioni installate. Il codice è
in `src-tauri/crates/core/src/harness/`. Qui `prefyre` è il comando di `crates/cli`.

## Regola generale

Il collegamento vale **solo per la sessione**: variabili d'ambiente, argomenti o file temporanei in
`<dati>\sessions`, cancellati alla chiusura. Nessuna configurazione tua viene modificata. La chiave
passata ai server locali è la stringa fissa `chiave-locale`, che non è un segreto.

Contesto e token in uscita seguono il modello attivo: il contesto è quello con cui il motore è
partito (se lo dice), altrimenti quello del manifesto; l'uscita è `maxOutputTokens` del manifesto,
altrimenti un quarto del contesto fino a 16.384.

| Harness | Versione provata | Collegamento | API usata | Accesso completo | Prova vera |
| --- | --- | --- | --- | --- | --- |
| Claude Code | 2.1.358 | sessione | Anthropic | `--dangerously-skip-permissions` | riuscita |
| OpenCode | 2.6.7 | sessione | OpenAI | `--auto` | riuscita |
| Hermes | 1.1.1 | sessione | OpenAI | `--yolo` | riuscita |
| DeepSeek Harness | 0.4.0-rc.1 | sessione | OpenAI | non disponibile all'avvio | riuscita |
| Antigravity (`agy`) | 1.6.5 | nessuno | solo Gemini | `--dangerously-skip-permissions` | non applicabile |

«Prova vera»: con un modello piccolo su llama.cpp l'harness ha creato un file in una cartella temporanea con i suoi
strumenti e lo ha riletto, usando copie temporanee delle configurazioni. L'accesso completo non è mai
predefinito.

## Claude Code

- Variabili: `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, tutti gli alias di modello
  (`ANTHROPIC_MODEL`, `ANTHROPIC_DEFAULT_*_MODEL`, `CLAUDE_CODE_SUBAGENT_MODEL`),
  `CLAUDE_CODE_MAX_CONTEXT_TOKENS`, `CLAUDE_CODE_MAX_OUTPUT_TOKENS`,
  `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, `CLAUDE_CODE_ATTRIBUTION_HEADER=0`.
- Le stesse voci vanno anche in un file temporaneo passato con `--settings`, perché le `env` dei tuoi
  `settings.json` vincerebbero sull'ambiente. Lì `ANTHROPIC_API_KEY`, `CLAUDE_CODE_USE_BEDROCK` e
  `CLAUDE_CODE_USE_VERTEX` sono vuote.
- Dall'ambiente ereditato si tolgono tutte le `ANTHROPIC_*`, `CLAUDE_CODE_*` e `CLAUDECODE`.
- **Il tuo accesso**: le richieste catturate con un finto server portavano solo la chiave locale
  (nessun `x-api-key`, nessun token claude.ai); `~/.claude/.credentials.json` era identico prima e
  dopo. Con un gateway, Claude Code avvisa che i connettori claude.ai sono disattivati.
- Serve un motore con `POST /v1/messages` (`endpoint.anthropic: true`).
- `CLAUDE_CODE_GIT_BASH_PATH`, se l'hai impostata, resta: indica solo dov'è Git Bash.
- Limite: il riepilogo finale di Claude Code può riportare un `maxOutputTokens` suo predefinito;
  le richieste usano il valore passato.

Fonti: <https://code.claude.com/docs/en/env-vars>,
<https://code.claude.com/docs/en/llm-gateway-connect>, <https://code.claude.com/docs/en/settings>.

## OpenCode 2

- `OPENCODE_CONFIG_CONTENT` con il provider `prefyre`
  (`package: "@opencode/ai/providers/openai-compatible"`, `settings.baseURL`) e il modello
  `prefyre/<nome servito>`.
- `--standalone` è necessario: il servizio in background non vede l'ambiente della sessione.
- `OPENCODE_CONFIG_CONTENT` non compare nella documentazione v2: è verificata sul programma
  installato. Dopo un aggiornamento di OpenCode va ricontrollata.
- Configurazione permanente facoltativa: aggiunge `providers.prefyre` a
  `~\.config\opencode\opencode.jsonc`, conservando commenti e altre voci.

Fonti: <https://opencode.ai/v2/docs/config>, <https://opencode.ai/v2/providers>.

## Hermes

- `hermes chat --provider custom --base-url http://127.0.0.1:<porta>/v1 --api-key chiave-locale
  -m <nome servito>`: opzioni valide per quel solo avvio.
- Rifiuta contesti sotto 64.000 token.
- Limite: `model.context_length` si imposta solo nella configurazione, quindi in sessione può valere
  quello del tuo `config.yaml`.
- Configurazione permanente facoltativa: riscrive il blocco `model:` di
  `%LOCALAPPDATA%\hermes\config.yaml`.
- Hermes avvia un proprio servizio `gateway --idle-exit` che può restare acceso dopo la chat.
- **Un altro Hermes sullo stesso gateway.** Il gateway è uno per `HERMES_HOME` e profilo, e la
  sessione di Prefyre usa il tuo. Se lo avvia la nostra sessione, un altro Hermes aperto dopo può
  agganciarsi a quello: chiudendo il terminale nell'app si chiude tutto l'albero di processi,
  gateway compreso, e l'altro Hermes perde il collegamento finché non ne avvia uno nuovo. Se invece
  un gateway c'era già, Prefyre non lo chiude. Il modello locale viaggia negli argomenti di `chat`,
  non in quelli del gateway. Questo caso è dedotto dal comportamento dei processi, non provato con
  due Hermes aperti insieme; `prefyre harness open` da CLI non chiude il gateway.

Fonti: <https://hermes-agent.nousresearch.com/docs/reference/environment-variables>,
<https://hermes-agent.nousresearch.com/docs/integrations/providers>, `hermes chat --help`.

## DeepSeek Harness

- Si usa il programma dell'app con `ELECTRON_RUN_AS_NODE=1`, profilo `web`, `--port 0` e
  `--patch <file temporaneo>` che aggiunge il provider in `llm-pi-ai` e lo rende predefinito. La
  chiave passa in `PREFYRE_API_KEY`.
- Il terminale tiene acceso il server; l'interfaccia si apre nel browser. Nell'app l'harness parte con
  `--no-open` (verificato in `dsh --profile web --help`, versione 0.4.0-rc.1): Prefyre legge il link
  `dsh web: http://127.0.0.1:…` dal terminale e lo apre lui, senza registrarlo.
- Non ha un'opzione di avvio per l'accesso completo: chiederlo dà errore.
- La prova con strumenti è stata fatta col profilo `headless` e la stessa patch; del profilo `web` è
  provato l'avvio.

Fonti: <https://deepseek-harness.github.io/deepseek-harness/en/guide/providers>, `dsh --help`.

## Antigravity

Accetta solo modelli Gemini (l'indirizzo si può cambiare solo verso un servizio compatibile Gemini);
i modelli locali compatibili OpenAI sono supportati soltanto dall'SDK, non dal programma. L'app
dichiara `localModels: unsupported` e lo apre con i suoi modelli. Nessun proxy.

Fonti: <https://antigravity.google/docs/models/>, <https://antigravity.google/docs/settings/>,
<https://antigravity.google/docs/sdk/local-models/>.

## Comandi

```
prefyre harness list
prefyre harness open <id> --cwd <cartella> [--full-access] [-- argomenti dell'harness]
prefyre harness setup <id> --model <modello>            # anteprima, non scrive
prefyre harness setup <id> --model <modello> --apply    # scrive, con copia di sicurezza
prefyre harness restore <id>                            # rimette il file di prima
```

`<id>`: `claude-code`, `opencode`, `deepseek-harness`, `antigravity`, `hermes`. `open` collega al
modello già avviato (`prefyre start <modello>`); la cartella deve esistere. `setup` esiste solo per
`opencode` e `hermes`: la scrittura è legata all'anteprima (se il file cambia nel frattempo, si
ferma), è atomica e conserva la copia in `<dati>\backups\harness`. `restore` su un file che hai
cambiato dopo toglie solo le voci di Prefyre e tiene le tue modifiche; la nota indica dove sono la
versione precedente al ripristino e il file originale. L'anteprima non mostra i valori delle righe
che non cambiano né quelli che hanno l'aria di un segreto. In Hermes le voci su più righe, annidate
o con la chiave fra virgolette si rifiutano senza scrivere. I file di sessione rimasti dopo una
chiusura brusca si tolgono al successivo avvio di Prefyre.

## Cartella di lavoro

Le cartelle recenti che non esistono più non si propongono né si preselezionano: restano in
`settings.json` (tornano se il disco torna). Il controllo ha un tempo massimo di 0,7 s; una cartella
su un disco che non risponde resta proposta dopo quelle verificate. Se la cartella scelta non esiste
al momento di aprire il terminale, si apre la scelta della cartella e l'harness parte con quella
nuova; annullando non succede nulla.

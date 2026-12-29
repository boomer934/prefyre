# Aggiungere un modello appena scaricato

Guida per un agente. Il comando è `prefyre`: dopo l'installazione `prefyre.exe` è nel `PATH`.
Se manca, si compila dalla cartella del repository:

```
cargo build --release -p plancia-cli --manifest-path src-tauri\Cargo.toml
```

e si usa `src-tauri\target\release\prefyre.exe`.

I dati stanno in `%USERPROFILE%\.prefyre`; per provare senza toccarli imposta prima
`$env:PREFYRE_HOME = "$env:TEMP\prefyre-prova"`.

Non modificare pesi, script o profili dei motori. Non chiudere motori che non hai avviato.

## Passi, in ordine

1. Controlla che non ci sia un modello avviato e quanta memoria è libera:
   ```
   prefyre status
   ```
2. Importa i profili esistenti e cerca pesi nuovi:
   ```
   prefyre scan
   ```
3. Aggiungi il modello. Da un file `.gguf` o dalla cartella di un profilo:
   ```
   prefyre add --from "C:\percorso\modello.gguf"
   ```
   Stampa l'id (`<id>: created`). Se il percorso non basta, scrivi il manifesto (esempi sotto,
   schema con `prefyre schema`) e usa `prefyre add --file "C:\percorso\mio.json"`.
4. Guarda il manifesto e controllalo:
   ```
   prefyre show <id> --json
   prefyre validate <id>
   ```
5. Prova: avvia, chiede una risposta, ferma.
   ```
   prefyre test <id>
   ```
   Riuscita: `Pronto in … Risposta in …: "OK". Modello fermato.`

**Per correggere** un manifesto creato: copia `<dati>\models\<id>.json` altrove, modifica la copia,
poi `prefyre add --file <copia>` e ripeti i passi 4 e 5.

## Manifesti di esempio, uno per motore

Percorsi assoluti, `\` raddoppiate. La porta in `args` (o in `env`) deve essere quella di
`endpoint.port`; l'host è sempre `127.0.0.1`. Tutti i campi sono obbligatori: `null` se non lo sai.

llama.cpp, completo (gli altri cambiano solo i campi mostrati):

```json
{
  "schemaVersion": 1, "id": "mio-llama", "name": "Mio llama", "description": null,
  "engine": "llamacpp",
  "modelFiles": ["C:\\modelli\\mio-Q4_K_M.gguf"],
  "engineConfigPath": null,
  "launch": {
    "exe": "C:\\llama.cpp\\llama-server.exe",
    "args": ["-m", "C:\\modelli\\mio-Q4_K_M.gguf", "--alias", "mio", "--host", "127.0.0.1",
             "--port", "8090", "-c", "32768", "-fa", "on", "-ctk", "q8_0", "-ctv", "q8_0", "--jinja"],
    "cwd": null, "env": {}
  },
  "endpoint": { "host": "127.0.0.1", "port": 8090, "healthPath": "/health",
                "servedModel": "mio", "openai": true, "anthropic": true },
  "settings": { "contextTokens": 32768, "kvType": "q8_0", "temperature": null, "topP": null,
                "topK": null, "minP": null, "reasoningEffort": null, "maxOutputTokens": null,
                "port": null },
  "capabilities": { "tools": true, "vision": false, "reasoning": true },
  "quantization": "Q4_K_M", "tags": []
}
```

Ollama (il modello si è scaricato con `ollama pull`):

```json
"engine": "ollama", "modelFiles": [], "engineConfigPath": null,
"launch": { "exe": "C:\\Users\\<utente>\\AppData\\Local\\Programs\\Ollama\\ollama.exe",
            "args": ["serve"], "cwd": null, "env": { "OLLAMA_HOST": "127.0.0.1:11434" } },
"endpoint": { "host": "127.0.0.1", "port": 11434, "healthPath": "/api/version",
              "servedModel": "nome:tag", "openai": true, "anthropic": true }
```

Se la 11434 è occupata dal tuo Ollama, l'avvio usa da solo una porta libera.

Se il modello ha `PARAMETER num_ctx` nel Modelfile, Ollama usa quel contesto e ignora
`OLLAMA_CONTEXT_LENGTH`: il campo Contesto mostra il valore del modello ed è in sola lettura
(`add --file` con un valore diverso dà errore). Per cambiarlo si modifica il modello in Ollama.
Senza `num_ctx` il contesto si imposta dal campo.

Basalt:

```json
"engine": "basalt", "modelFiles": ["C:\\basalt\\models\\mio.basalt"],
"engineConfigPath": "C:\\basalt\\mio\\profilo.json",
"launch": { "exe": "C:\\basalt\\app\\bin\\basalt.exe",
            "args": ["serve", "--python", "C:\\basalt\\.venv\\Scripts\\python.exe", "--config",
                     "C:\\basalt\\mio\\profilo.json", "--host", "127.0.0.1", "--port", "8080"],
            "cwd": "C:\\basalt", "env": { "PYTHONUTF8": "1" } },
"endpoint": { "host": "127.0.0.1", "port": 8080, "healthPath": "/health",
              "servedModel": "mio", "openai": true, "anthropic": true }
```

Fermion:

```json
"engine": "fermion", "modelFiles": ["C:\\Users\\<utente>\\.fermion\\models\\mio.weights"],
"engineConfigPath": null,
"launch": { "exe": "C:\\Users\\<utente>\\.local\\bin\\fermion.exe",
            "args": ["serve", "mio", "--served-model-name", "mio", "--host", "127.0.0.1",
                     "--port", "8000", "--ctx", "32768", "--kv", "fkv5", "--parallel", "1"],
            "cwd": null, "env": { "PYTHONUTF8": "1" } },
"endpoint": { "host": "127.0.0.1", "port": 8000, "healthPath": "/health",
              "servedModel": "mio", "openai": true, "anthropic": false }
```

Strata:

```json
"engine": "strata", "modelFiles": ["C:\\Strata-data\\models\\mio\\mio.gguf"],
"engineConfigPath": "C:\\Strata\\install\\strata-mio.json",
"launch": { "exe": "C:\\Strata\\control\\python\\python.exe",
            "args": ["C:\\Strata\\control\\serve\\server.py", "--engine", "strata", "--config",
                     "C:\\Strata\\install\\strata-mio.json", "--port", "8080", "--host", "127.0.0.1"],
            "cwd": "C:\\Strata\\control", "env": {} },
"endpoint": { "host": "127.0.0.1", "port": 8080, "healthPath": "/health",
              "servedModel": "mio", "openai": true, "anthropic": true }
```

Altro server (`custom`):

```json
"engine": "custom", "modelFiles": [], "engineConfigPath": null,
"launch": { "exe": "C:\\motore\\server.exe", "args": ["--port", "8095"], "cwd": null, "env": {} },
"endpoint": { "host": "127.0.0.1", "port": 8095, "healthPath": "/health",
              "servedModel": "mio", "openai": true, "anthropic": false }
```

## Contesto e KV con 8 GB di VRAM e 16 GB di RAM

- In VRAM devono stare pesi + KV + circa 0,7 GB già occupati dal sistema. Ciò che non ci sta va in
  RAM e rallenta molto.
- KV ≈ contesto × strati × teste KV × (lunghezza chiave + lunghezza valore) × byte per elemento:
  `f16` 2; `q8_0` circa 1,06; `q4_0` circa 0,6. Raddoppiare il contesto raddoppia il KV.
- Punto di partenza: pesi fino a ~5 GB → contesto 32768, KV `q8_0`, tutto in GPU. Pesi oltre la
  VRAM → contesto 8192–16384 e meno strati in GPU (`-ngl`), tenendo almeno 3 GB di RAM libera.
- Harness: Hermes vuole almeno 64000 token; per gli agenti di codice stai sopra 32768.
- Dopo ogni cambio: `prefyre test <id>`, poi `prefyre bench <id>` per la velocità.
- Cambia insieme `settings.contextTokens`/`kvType` e gli argomenti di `launch.args`.

## Errori comuni

| Uscita | Messaggio | Cosa fare |
| --- | --- | --- |
| 3 | configurazione non valida | confronta con `prefyre schema`: campi mancanti o in più, percorsi relativi, porte diverse |
| 4 | percorso inesistente / modello non trovato | controlla il percorso e `prefyre list` |
| 5 | motore o pesi mancanti | `prefyre validate <id>` dice quale file |
| 6 | porta o motore occupato | `prefyre status`; `prefyre stop` ferma solo ciò che Prefyre ha avviato |
| 7 | `unknown model architecture` | quel modello richiede una sua build del motore: cambia `launch.exe` |
| 7 | il motore si chiude caricando | memoria: riduci contesto o strati in GPU; leggi le ultime righe stampate |

Se `add --from` risponde «Nessun manifesto ricavabile», scrivi il manifesto a mano (passo 3).

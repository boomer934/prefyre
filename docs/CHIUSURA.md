# Che cosa resta acceso quando Prefyre si chiude

La X (con «Riduci nell'area di notifica» disattivo, il predefinito) e «Esci» dal menu dell'icona
fanno la stessa cosa. La finestra sparisce subito, poi:

1. si annullano le risposte della chat;
2. si chiude ogni terminale con tutto il suo albero di processi (Job Object) e i file di sessione;
3. si ferma il motore acceso da Prefyre, anche se sta ancora caricando: Ctrl+C, 4 secondi, poi
   chiusura forzata. Una prova di velocità in corso finisce con il motore.

Dopo 15 secondi il programma esce comunque e Windows chiude i Job rimasti. Riaprendo Prefyre mentre
si chiude, la nuova istanza aspetta la fine e poi parte. La conferma si chiede solo
se c'è un harness aperto o una risposta in corso (chat o prova di velocità).

- **Modello avviato da riga di comando** (`prefyre start`): è un motore avviato da Prefyre, quindi la
  chiusura dell'app ferma anche quello. Aprire l'app e chiuderla basta a spegnerlo.
- **Motori non avviati da Prefyre** (un Ollama già acceso, un motore agganciato): restano accesi.
- **Arresto brusco** dell'app (crash, Gestione attività): motore e terminali muoiono con lei grazie ai
  Job Object. I file di sessione si cancellano al successivo avvio. Un motore della riga di comando
  resta: il suo proprietario è un altro processo.
- **Chiusura di Windows o disconnessione**: i processi li chiude Windows; l'arresto con garbo non è
  garantito.

Versione precedente: «area di notifica» era predefinita e restava scritta in `settings.json`. Al primo
avvio dell'app si passa una volta sola a disattivo (segno: `chiusura-predefinita.v2`).

## Cosa non si può garantire

- Un programma fatto partire tramite un altro già acceso o un servizio di Windows (WMI, Utilità di
  pianificazione, un Antigravity o un browser già aperti) non è figlio di Prefyre e resta.
- Il browser. DeepSeek Harness parte con `--no-open` e il suo link di accesso lo apre Prefyre, fuori
  dal Job: resta aperto anche dopo un arresto brusco. Per i link aperti dagli altri harness (o da un
  loro strumento), quando il terminale si chiude (o l'harness esce) il browser predefinito si
  risparmia, con tutto ciò che è nato da lui (per esempio Word aperto da un download), tranne se è
  pilotato da un programma (`--headless`, `--remote-debugging-*`, automazione). La variabile
  `BROWSER` non serve: l'aiutante partirebbe comunque dentro il Job. Restano questi casi:
  - con un arresto brusco di Prefyre quel browser si chiude con il terminale;
  - un browser non predefinito, o di cui Windows non dà l'eseguibile (certe app dello Store), si
    chiude come gli altri figli;
  - un programma aperto dal browser tramite un intermedio già uscito non si riconosce e si chiude;
  - se un processo del terminale non si lascia chiudere, lo si scrive in `<dati>\prefyre.log` e il
    Job resta armato: quando Prefyre esce, Windows chiude quello che c'è ancora, browser compreso.
- Il gateway di Hermes si chiude se l'ha avviato la sessione (vedi `HARNESS.md`).
- `prefyre harness open` è un processo a sé, in un terminale tuo: l'app non lo chiude, ma chiudendo
  l'app si ferma il motore (anche quello di `prefyre start`), quindi quell'harness resta aperto e
  **perde il modello** finché non se ne avvia uno di nuovo.
- Le prove automatiche usano processi finti (`crates/cli/tests/chiusura.rs`). Non sono provati dal
  vivo: gli harness veri, il menu dell'icona, la chiusura di Windows.

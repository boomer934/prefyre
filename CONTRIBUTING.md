# Contribuire

- Un branch per modifica e una pull request verso `main`, con scritto cosa cambia e come l'hai
  provata.
- Prima di aprirla: `npm run verifica` senza errori. Non disattivare test per farli passare.
- Interfaccia e documenti in italiano.
- Un dato mancante è `null` e si dichiara: mai valori finti.
- Il contratto fra interfaccia e core è `src/lib/contract.ts`. Se cambiano i tipi del core, in
  `src-tauri`: `UPDATE_CONTRACT=1 cargo test -p plancia-core --test contract`, poi
  `npm run typecheck`.
- Per provare l'app senza toccare i tuoi dati, imposta `PREFYRE_HOME` su una cartella temporanea.
- Nei test e negli esempi usa percorsi inventati (`C:\Users\utente\...`) e nomi di modelli
  d'esempio. Niente chiavi, token o indirizzi email.
- Le immagini del README si rifanno con `npm run build && node scripts/schermate.mjs` (serve
  `ffmpeg`).

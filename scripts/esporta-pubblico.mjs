#!/usr/bin/env node
// Copia i file tracciati in una cartella nuova, pronta da pubblicare, e si ferma se contengono
// dati privati. Uso:
//   node scripts/esporta-pubblico.mjs <cartella> --private <file>
// <file> è un elenco locale (non tracciato) di parole da non pubblicare: una per riga, `#` commenta.
// Senza elenco si va avanti solo chiedendolo: `--senza-elenco`.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { userInfo } from 'node:os';
import { dirname, join, posix, relative, resolve } from 'node:path';

const ESCLUSI = [/^docs\/(memoria|superpowers|design)\//, /(^|\/)(CLAUDE|AGENTS)\.md$/];
/** Nomi utente d'esempio ammessi dopo `C:\Users\`. */
const UTENTI_ESEMPIO = new Set(['utente', 'u', 'x', 'esempio']);
const DOMINI_ESEMPIO = /(^|\.)(example\.(com|org|net)|invalid|test)$|^users\.noreply\.github\.com$/;
/** `128x128@2x.png` non è un indirizzo. */
const ESTENSIONI = /^(png|jpe?g|gif|webp|webm|svg|ico|js|mjs|ts|json|css|html|md)$/i;

const SEGRETI = [
  /-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----/,
  /(?<![A-Za-z0-9])AKIA[0-9A-Z]{16}(?![A-Za-z0-9])/,
  /(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9]{36}/,
  /(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]{40,}/,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{24,}/,
  /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35}/,
  /(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{10,}/,
  /(?<![A-Za-z0-9])(hf|npm)_[A-Za-z0-9]{34,}/,
  /(?<![A-Za-z0-9])sbp_[a-f0-9]{40}/,
  /(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
];
/** La cartella personale: con disco (anche Git Bash), Windows senza disco, Linux. */
const CARTELLE_UTENTE = [
  /(?:[a-z]:|\/[a-z](?=\/))[\\/]+Users[\\/]+([^\\/"'`\s<>|:*?%$]+)/gi,
  /\\+Users\\+([^\\/"'`\s<>|:*?%$]+)/gi,
  // `/home/` in testa al percorso, non dentro (`fixtures/home/llm`)
  /(?:file:\/\/|(?<![\w.\\/}-]))\/home\/([^\\/"'`\s<>|:*?%$()[\]{}]+)/g,
];
/** Gli indirizzi `file:///C%3A/…` si leggono come percorsi. */
const decodifica = (s) => s.replace(/%3A/gi, ':').replace(/%2F/gi, '/').replace(/%5C/gi, '\\');
const EMAIL = /[A-Za-z0-9._%+-]{2,}@((?:[A-Za-z0-9-]+\.)+([A-Za-z]{2,12}))(?![A-Za-z0-9])/g;

const letterale = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SEPARATORI = /[\p{Zs}\t._-]+/gu;
const senzaAccenti = (s) => s.normalize('NFD').replace(/\p{M}+/gu, '');
/** Tutto di seguito: minuscole, senza accenti né separatori (gli a capo restano). */
const compatto = (s) => senzaAccenti(s).toLowerCase().replace(SEPARATORI, '');
/** Segna con U+0001 i cambi di parola del CamelCase: fooBar, HTTPServer. */
const aParole = (s) =>
  senzaAccenti(s).replace(/(?<=\p{Ll})(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/gu, '\u0001');

/** Ricorda l’ultima trasformazione: lo stesso testo si controlla con molte parole. */
function ricorda(trasforma) {
  let ultimo, esito;
  return (s) => (s === ultimo ? esito : (esito = trasforma((ultimo = s))));
}
const testoCompatto = ricorda(compatto);
const testoAParole = ricorda(aParole);

/**
 * Da cinque lettere in su la parola si cerca ovunque, anche dentro altre parole.
 * Più corta, deve stare da sola: i confini sono i non-lettera e i cambi del CamelCase.
 */
function parola(s) {
  const cercata = compatto(s);
  if ([...cercata].length >= 5) return { test: (testo) => testoCompatto(testo).includes(cercata) };
  const lettere = [...cercata].map(letterale).join('[\\u0001._ -]?');
  const re = new RegExp(`(?<!\\p{L})${lettere}(?!\\p{L})`, 'iu');
  return { test: (testo) => re.test(testoAParole(testo)) };
}

/** Il file letto come UTF-8 e come UTF-16 (i due allineamenti, little e big endian). */
function letture(dati) {
  const out = [dati.toString('utf8')];
  for (const inizio of [0, 1]) {
    const pezzo = dati.subarray(inizio, inizio + ((dati.length - inizio) & ~1));
    out.push(pezzo.toString('utf16le'), Buffer.from(pezzo).swap16().toString('utf16le'));
  }
  return out;
}

/** PNG con testo o dati EXIF. */
function metadatiPng(dati) {
  for (let i = 8; i + 8 <= dati.length; i += 12 + dati.readUInt32BE(i)) {
    if (['tEXt', 'zTXt', 'iTXt', 'eXIf'].includes(dati.toString('latin1', i + 4, i + 8))) return true;
  }
  return false;
}

/** GIF con commenti, testo o estensioni di programmi (XMP…); resta solo quella del ciclo. */
function metadatiGif(dati) {
  const tavolozza = (flag) => (flag & 0x80 ? 3 << ((flag & 7) + 1) : 0);
  const dopoBlocchi = (i) => {
    while (dati[i]) i += dati[i] + 1;
    return i + 1;
  };
  let i = 13 + tavolozza(dati[10]);
  while (i < dati.length && dati[i] !== 0x3b) {
    if (dati[i] === 0x2c) {
      i = dopoBlocchi(i + 11 + tavolozza(dati[i + 9]));
    } else if (dati[i] === 0x21) {
      const tipo = dati[i + 1];
      const programma = dati.toString('latin1', i + 3, i + 14);
      if (tipo === 0xfe || tipo === 0x01) return true;
      if (tipo === 0xff && !['NETSCAPE2.0', 'ANIMEXTS1.0'].includes(programma)) return true;
      i = dopoBlocchi(i + 2);
    } else {
      return false;
    }
  }
  return false;
}

/** JPEG con EXIF, XMP, IPTC o commenti; restano JFIF, profilo colore e Adobe. */
function metadatiJpeg(dati) {
  for (let i = 2; i + 4 <= dati.length; ) {
    const tipo = dati[i + 1];
    // dati compressi e marcatori senza lunghezza: si va al byte dopo
    if (dati[i] !== 0xff || tipo === 0x00 || tipo === 0x01 || tipo === 0xff) i += 1;
    else if (tipo >= 0xd0 && tipo <= 0xd9) i += 2;
    else {
      const colore = tipo === 0xe2 && dati.toString('latin1', i + 4, i + 15) === 'ICC_PROFILE';
      if (tipo === 0xfe || (tipo >= 0xe1 && tipo <= 0xef && tipo !== 0xee && !colore)) return true;
      i += 2 + dati.readUInt16BE(i + 2);
    }
  }
  return false;
}

/** Le immagini con metadati non si pubblicano: il formato si riconosce dal contenuto. */
function haMetadati(dati) {
  if (dati.subarray(1, 4).toString('latin1') === 'PNG') return metadatiPng(dati);
  if (dati.subarray(0, 4).toString('latin1') === 'GIF8') return metadatiGif(dati);
  if (dati[0] === 0xff && dati[1] === 0xd8 && dati[2] === 0xff) return metadatiJpeg(dati);
  return false;
}

/** I motivi per cui un testo non si può pubblicare. I valori trovati non si riportano. */
function problemi(testo, vietate) {
  const out = new Set();
  for (const [nome, re] of vietate) if (re.test(testo)) out.add(nome);
  const percorsi = decodifica(testo);
  for (const re of CARTELLE_UTENTE) {
    for (const m of percorsi.matchAll(re)) {
      if (!UTENTI_ESEMPIO.has(m[1].toLowerCase())) out.add('cartella utente non d’esempio');
    }
  }
  for (const m of testo.matchAll(EMAIL)) {
    if (!ESTENSIONI.test(m[2]) && !DOMINI_ESEMPIO.test(m[1].toLowerCase())) out.add('indirizzo email');
  }
  if (SEGRETI.some((re) => re.test(testo))) out.add('segreto (chiave o token)');
  return out;
}

/** I collegamenti relativi dei documenti che puntano a file non esportati. */
function collegamentiRotti(file, testo, esportati) {
  const cartelle = new Set(esportati.flatMap((f) => f.split('/').map((_, i, p) => p.slice(0, i).join('/'))));
  const rotti = [];
  const senzaCodice = testo.replace(/```[\s\S]*?```/g, '');
  for (const m of senzaCodice.matchAll(/\]\(([^)\s]+)[^)]*\)|(?:src|href)="([^"]+)"/g)) {
    const meta = (m[1] ?? m[2]).split('#')[0];
    if (!meta || /^[a-z][a-z0-9+.-]*:/i.test(meta)) continue;
    const arrivo = posix.join(posix.dirname(file), decodeURI(meta)).replace(/\/$/, '');
    if (!esportati.includes(arrivo) && !cartelle.has(arrivo)) rotti.push(meta);
  }
  return rotti;
}

function errore(messaggio) {
  console.error(messaggio);
  process.exit(1);
}

const argomenti = process.argv.slice(2);
let elenco = null;
const i = argomenti.indexOf('--private');
if (i >= 0) {
  elenco = argomenti[i + 1] ?? errore('Manca il file dopo --private.');
  argomenti.splice(i, 2);
}
const j = argomenti.indexOf('--senza-elenco');
if (j >= 0) argomenti.splice(j, 1);
if (argomenti.length !== 1) errore('Uso: node scripts/esporta-pubblico.mjs <cartella> --private <file>');
if (!elenco && j < 0) {
  errore('Manca l’elenco delle parole private: --private <file>, oppure --senza-elenco.');
}

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 26 });
const radice = resolve(git('rev-parse', '--show-toplevel').trim());
const destinazione = resolve(argomenti[0]);
if (!relative(radice, destinazione).startsWith('..') && relative(radice, destinazione) !== destinazione) {
  errore('La cartella di destinazione deve stare fuori dal repository.');
}
if (existsSync(destinazione) && readdirSync(destinazione).length > 0) {
  errore(`La cartella non è vuota: ${destinazione}`);
}

const vietate = [];
const utente = userInfo().username;
if (utente.length >= 3 && !UTENTI_ESEMPIO.has(utente.toLowerCase())) {
  vietate.push(['nome utente del PC', parola(utente)]);
}
if (elenco) {
  readFileSync(elenco, 'utf8')
    .split(/\r?\n/)
    .map((riga, n) => [riga.trim(), n + 1])
    .filter(([riga]) => riga && !riga.startsWith('#'))
    .forEach(([riga, n]) => vietate.push([`parola privata (riga ${n} dell’elenco)`, parola(riga)]));
}

const tracciati = git('-C', radice, 'ls-files', '-z').split('\0').filter(Boolean);
const esportati = tracciati.filter((f) => !ESCLUSI.some((re) => re.test(f)));
const trovati = [];
for (const file of esportati) {
  const origine = join(radice, file);
  if (!existsSync(origine) || !statSync(origine).isFile()) errore(`File tracciato mancante: ${file}`);
  const dati = readFileSync(origine);
  const motivi = new Set(letture(dati).flatMap((t) => [...problemi(t, vietate)]));
  for (const m of problemi(file, vietate)) motivi.add(`${m} (nel nome del file)`);
  if (haMetadati(dati)) motivi.add('metadati nell’immagine');
  if (file.endsWith('.md')) {
    for (const meta of collegamentiRotti(file, dati.toString('utf8'), esportati)) {
      motivi.add(`collegamento rotto: ${meta}`);
    }
  }
  for (const m of motivi) trovati.push(`${file}: ${m}`);
}
if (trovati.length) errore(`Esportazione fermata, niente è stato copiato:\n${trovati.join('\n')}`);

for (const file of esportati) {
  mkdirSync(dirname(join(destinazione, file)), { recursive: true });
  copyFileSync(join(radice, file), join(destinazione, file));
}
console.log(`Copiati ${esportati.length} file in ${destinazione}`);
console.log(`Esclusi ${tracciati.length - esportati.length}:`);
for (const file of tracciati.filter((f) => !esportati.includes(f))) console.log(`  ${file}`);

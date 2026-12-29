// I dati vietati si compongono qui a pezzi: scritti per intero fermerebbero l'esportazione
// di questo stesso file.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'esporta-pubblico.mjs');
const cartelle = [];
afterEach(() => {
  for (const c of cartelle.splice(0)) rmSync(c, { recursive: true, force: true });
});

function esporta(file, parole, opzioni = parole ? [] : ['--senza-elenco']) {
  const base = mkdtempSync(join(tmpdir(), 'esporta-'));
  cartelle.push(base);
  const repo = join(base, 'repo');
  const out = join(base, 'out');
  mkdirSync(repo);
  execFileSync('git', ['init', '-q'], { cwd: repo });
  for (const [nome, dati] of Object.entries(file)) {
    mkdirSync(dirname(join(repo, nome)), { recursive: true });
    writeFileSync(join(repo, nome), dati);
  }
  execFileSync('git', ['add', '-A'], { cwd: repo });
  const argomenti = [SCRIPT, out, ...opzioni];
  if (parole) {
    writeFileSync(join(base, 'parole.txt'), parole);
    argomenti.push('--private', join(base, 'parole.txt'));
  }
  const r = spawnSync(process.execPath, argomenti, { cwd: repo, encoding: 'utf8' });
  return { codice: r.status, testo: r.stdout + r.stderr, out };
}

const unisci = (...p) => p.join('');

// immagini minime: 1x1 senza metadati, poi con un blocco in più
const gif = (...blocchi) =>
  Buffer.concat([
    Buffer.from('GIF89a'),
    Buffer.from([1, 0, 1, 0, 0, 0, 0]),
    ...blocchi,
    Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0, 0x3b]),
  ]);
const estensione = (tipo, testo) =>
  Buffer.concat([Buffer.from([0x21, tipo, testo.length]), Buffer.from(testo), Buffer.from([0])]);
const jpeg = (...segmenti) =>
  Buffer.concat([Buffer.from([0xff, 0xd8]), ...segmenti, Buffer.from([0xff, 0xd9])]);
const segmento = (tipo, testo) =>
  Buffer.concat([Buffer.from([0xff, tipo, 0, testo.length + 2]), Buffer.from(testo)]);

describe('esporta-pubblico', () => {
  it('copia i file puliti e lascia fuori memoria, bozze e regole', () => {
    const r = esporta({
      'README.md': '[licenza](LICENSE) e C:\\Users\\utente\\Modelli',
      LICENSE: 'MIT',
      'AGENTS.md': 'regole',
      'docs/memoria/STATO.md': 'stato',
      'docs/design/bozza.html': 'bozza',
    });
    expect(r.testo).toContain('Copiati 2 file');
    expect(r.codice).toBe(0);
    expect(existsSync(join(r.out, 'README.md'))).toBe(true);
    for (const f of ['AGENTS.md', 'docs']) expect(existsSync(join(r.out, f))).toBe(false);
  });

  const vietati = {
    'cartella utente': unisci('C:', '\\Users\\', 'mario', '\\x'),
    'cartella utente in JSON': unisci('C:', '\\\\Users\\\\', 'mario'),
    'cartella utente senza disco': unisci('\\Users', '\\mario\\x'),
    'cartella utente di Linux': unisci('cd /ho', 'me/mario/x'),
    'indirizzo file di Linux': unisci('file:///ho', 'me/mario'),
    'indirizzo file codificato': unisci('file:///C%3A', '/Users/mario/x'),
    'commento in un GIF': gif(estensione(0xfe, 'ciao')),
    'XMP in un GIF': gif(estensione(0xff, 'XMP DataXMP')),
    'EXIF in un JPEG': jpeg(segmento(0xe1, 'Exif')),
    'commento in un JPEG': jpeg(segmento(0xfe, 'ciao')),
    'indirizzo email': unisci('mario.rossi', '@', 'posta.it'),
    'chiave privata': unisci('-----BEGIN ', 'PRIVATE KEY-----'),
    token: unisci('ghp', '_', 'a1'.repeat(18)),
    'nome utente del PC': `ciao ${userInfo().username}`,
    'UTF-16 in un binario': Buffer.concat([
      Buffer.from([0, 255, 0]),
      Buffer.from(unisci('C:', '\\Users\\', 'mario'), 'utf16le'),
    ]),
  };
  for (const [caso, dato] of Object.entries(vietati)) {
    it(`si ferma e non copia nulla: ${caso}`, () => {
      const r = esporta({ 'ok.txt': 'ok', 'dato.bin': dato });
      expect(r.codice).toBe(1);
      expect(r.testo).toContain('dato.bin: ');
      expect(existsSync(r.out)).toBe(false);
    });
  }

  it('lascia passare immagini senza metadati e cartelle che non sono personali', () => {
    const r = esporta({
      'a.gif': gif(estensione(0xff, 'NETSCAPE2.0')),
      'a.jpg': jpeg(segmento(0xe0, 'JFIF'), segmento(0xe2, 'ICC_PROFILE')),
      'nota.txt': unisci('fixtures/ho', 'me/llm e /ho', 'me/utente'),
    });
    expect(r.testo).toContain('Copiati 3 file');
  });

  it('senza elenco si ferma, salvo --senza-elenco', () => {
    const r = esporta({ 'ok.txt': 'ok' }, undefined, []);
    expect(r.codice).toBe(1);
    expect(r.testo).toContain('--senza-elenco');
    expect(existsSync(r.out)).toBe(false);
  });

  it('si ferma sulle parole dell’elenco locale senza ripeterle', () => {
    const r = esporta({ 'nota.txt': 'il progetto Zafferano' }, '# elenco\nzafferano\n');
    expect(r.codice).toBe(1);
    expect(r.testo).toContain('nota.txt: parola privata (riga 2');
    expect(r.testo.toLowerCase()).not.toContain('zafferano');
  });

  const elenco = 'zafferano\nrex\n';
  const trovate = {
    'dentro un’altra parola': 'ilSuperzafferanone',
    maiuscole: 'ZAFFERANO',
    accenti: 'zàfferanò',
    spazio: 'zaffe rano',
    trattino: 'zaffe-rano',
    underscore: 'ZAFFE_RANO',
    punto: 'zaffe.rano',
    'corta da sola': 'un REX qui',
    'corta fra separatori': 'mio_rex-2',
    'corta in coda a un CamelCase': 'mioRex',
    'corta in testa a un CamelCase': 'RexModel',
    'corta in mezzo a un CamelCase': 'getRexModel',
    'corta dopo una sigla': 'HTTPRex',
  };
  for (const [caso, testo] of Object.entries(trovate)) {
    it(`trova la parola privata: ${caso}`, () => {
      const r = esporta({ 'nota.txt': testo }, elenco);
      expect(r.testo).toContain('nota.txt: parola privata');
      expect(r.codice).toBe(1);
    });
  }

  it('non ferma le parole corte dentro altre parole, né pezzi su righe diverse', () => {
    const r = esporta({ 'nota.txt': 'corex rexona TREXX\nzaffe\nrano' }, elenco);
    expect(r.testo).toContain('Copiati 1 file');
  });

  it('cerca il nome utente come le parole private', () => {
    const nome = userInfo().username;
    const lungo = nome.length >= 5;
    const casi = lungo
      ? [`xx${nome}yy`, nome.toUpperCase(), [...nome].join('_')]
      : [`mio${nome[0].toUpperCase()}${nome.slice(1).toLowerCase()}`];
    for (const testo of casi) {
      expect(esporta({ 'nota.txt': testo }).testo).toContain('nota.txt: nome utente del PC');
    }
  });

  it('si ferma se un documento rimanda a un file escluso', () => {
    const r = esporta({ 'README.md': '[memoria](docs/memoria/STATO.md)', 'docs/memoria/STATO.md': 'x' });
    expect(r.codice).toBe(1);
    expect(r.testo).toContain('collegamento rotto');
  });
});

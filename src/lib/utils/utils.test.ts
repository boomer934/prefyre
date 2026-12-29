import { describe, expect, it } from 'vitest';
import { createDemoModels, INITIAL_BENCH, createInitialHistory } from '../mockData';
import { resolvePresetTheme, THEME_PRESETS } from '../themes';
import { filterAndSortModels, hasRealProblems, isNeverTested, summarizeModelCounts } from './library';
import { compareBenchRuns, getRunsForModel, summarizeBenchByModel } from './bench';
import { parseUnifiedDiff } from './diff';
import { buildXtermTheme, decodeBase64ToBytes, encodeBytesToBase64 } from './terminal';
import { TerminalDataHub } from '../state/helpers';
import { applyChatDelta, buildApiChatHistory, createAssistantPlaceholder, createUserChatMessage } from './chat';
import { buildAdaptiveSpeedSeries, findNearestSpeedPoint } from './speedChart';

describe('Libreria modelli — filtri, ordinamento e conteggi', () => {
  const models = createDemoModels();

  it('distingue i problemi reali da never-tested', () => {
    const modello = models.find((m) => m.manifest.id === 'basalt-cometa')!;
    expect(isNeverTested(modello)).toBe(true);
    expect(hasRealProblems(modello)).toBe(false);

    const brezza = models.find((m) => m.manifest.id === 'basalt-brezza-128k')!;
    expect(isNeverTested(brezza)).toBe(true);
    expect(hasRealProblems(brezza)).toBe(true);

    const counts = summarizeModelCounts(models);
    expect(counts.total).toBe(33);
    expect(counts.startable).toBe(15);
    expect(counts.blocked).toBe(18);
    expect(counts.withIssues).toBe(19); // 18 bloccati + 1 memory-risk
    expect(counts.favorites).toBe(4);
  });

  it('filtra per stato, motore, ricerca e ordina per velocità/dimensione/nome', () => {
    const favs = filterAndSortModels(models, {
      query: '',
      status: 'favorites',
      engine: 'all',
      sort: 'speed',
      activeModelId: null,
    });
    expect(favs).toHaveLength(4);
    expect(favs[0].manifest.id).toBe('pico'); // 172.3 tok/s

    const issues = filterAndSortModels(models, {
      query: '',
      status: 'issues',
      engine: 'llamacpp',
      sort: 'name',
      activeModelId: null,
    });
    expect(issues.every((m) => hasRealProblems(m) && m.manifest.engine === 'llamacpp')).toBe(true);
    expect(issues.length).toBeGreaterThanOrEqual(5);

    const searched = filterAndSortModels(models, {
      query: 'vision',
      status: 'all',
      engine: 'ollama',
      sort: 'size',
      activeModelId: null,
    });
    expect(searched.length).toBeGreaterThanOrEqual(2);
  });
});

describe('Diff harness — parser unified diff', () => {
  it('classifica correttamente righe aggiunte, rimosse, hunk e metadati', () => {
    const diff = [
      '--- a/opencode.jsonc',
      '+++ b/opencode.jsonc',
      '@@ -8,5 +8,7 @@',
      '   // commento',
      '-  "model": "default"',
      '+  "model": "basalt-aurora-turbo",',
      '+  "provider": "prefyre-local"',
    ].join('\n');

    const parsed = parseUnifiedDiff(diff);
    expect(parsed.stats).toEqual({ additions: 2, deletions: 1 });
    expect(parsed.lines[0].kind).toBe('meta');
    expect(parsed.lines[2].kind).toBe('hunk');
    expect(parsed.lines[4].kind).toBe('del');
    expect(parsed.lines[5].kind).toBe('add');
  });
});

describe('Prove di velocità (Benchmark) — confronti fra modelli e fra prove dello stesso modello', () => {
  it('riassume i modelli ordinati dal più veloce in decode', () => {
    const summaries = summarizeBenchByModel(INITIAL_BENCH);
    expect(summaries.length).toBeGreaterThanOrEqual(4);
    expect(summaries[0].modelId).toBe('pico');
    expect(summaries[0].bestDecodeTps).toBe(172.3);
  });

  it('confronta due prove dello stesso modello calcolando delta e percentuali reali', () => {
    const auroraRuns = getRunsForModel(INITIAL_BENCH, 'basalt-aurora-turbo');
    expect(auroraRuns.length).toBeGreaterThanOrEqual(3);
    const delta = compareBenchRuns(auroraRuns[1], auroraRuns[0]);
    expect(delta.decodeDelta).toBeCloseTo(131.6 - 119.7, 1);
    expect(delta.decodeDeltaPct!).toBeGreaterThan(8);
    expect(delta.ttftDeltaMs!).toBeLessThan(0); // più veloce
  });
});

describe('Terminale byte-safe e colori tema xterm.js', () => {
  it('codifica e decodifica Uint8Array preservando byte binari e UTF-8 accentati', () => {
    const text = 'Prefyre · È pronto: velocità 126,8 tok/s \x1b[32mOK\x1b[0m';
    const b64 = encodeBytesToBase64(text);
    const bytes = decodeBase64ToBytes(b64);
    expect(new TextDecoder().decode(bytes)).toBe(text);

    const raw = new Uint8Array([0x00, 0x1b, 0x5b, 0x33, 0x31, 0x6d, 0xff, 0xfe, 0x80]);
    const rawRoundTrip = decodeBase64ToBytes(encodeBytesToBase64(raw));
    expect(Array.from(rawRoundTrip)).toEqual(Array.from(raw));
  });

  it('genera un tema xterm coerente con ogni preset (scuro e chiaro)', () => {
    for (const p of THEME_PRESETS) {
      const resolved = resolvePresetTheme(p.id);
      const xt = buildXtermTheme(resolved);
      expect(xt.background).toBe(resolved.chamberHex);
      expect(xt.foreground).toBe(resolved.inkPrimary);
      expect(xt.cursor).toBe(resolved.accentDecode);
    }
  });

  it('TerminalDataHub conserva, con un limite, solo i byte arrivati prima dell’istanza', () => {
    const hub = new TerminalDataHub(2048);
    const enc = new TextEncoder();
    const dec = new TextDecoder();

    hub.emit('s1', enc.encode('riga-1\n'));
    hub.emit('s1', enc.encode('riga-2\n'));
    const received: string[] = [];
    hub.attach('s1', (b) => received.push(dec.decode(b)));
    expect(received.join('')).toBe('riga-1\nriga-2\n');
    expect(hub.getPendingBytes('s1')).toBe(0);

    // Con l'istanza collegata non si accumula più nulla
    hub.emit('s1', enc.encode('riga-3\n'));
    expect(received.at(-1)).toBe('riga-3\n');
    expect(hub.getPendingBytes('s1')).toBe(0);

    for (let i = 0; i < 40; i++) hub.emit('s2', enc.encode('x'.repeat(100)));
    expect(hub.getPendingBytes('s2')).toBeLessThanOrEqual(2048);
    hub.clearSession('s2');
    expect(hub.getPendingBytes('s2')).toBe(0);
  });
});

describe('Chat rapida — streaming ragionamento separato', () => {
  it('accumula separatamente ragionamento e contenuto e chiude streaming su done', () => {
    const u = createUserChatMessage('u1', 'Spiega il prefill');
    const a = createAssistantPlaceholder('c1');
    let list = [u, a];

    list = applyChatDelta(list, { chatId: 'c1', text: 'Passo 1. ', reasoning: true, done: false, error: null });
    list = applyChatDelta(list, { chatId: 'c1', text: 'Passo 2.', reasoning: true, done: false, error: null });
    list = applyChatDelta(list, { chatId: 'c1', text: 'Il prefill legge il prompt.', reasoning: false, done: false, error: null });
    list = applyChatDelta(list, { chatId: 'c1', text: '', reasoning: false, done: true, error: null });

    expect(list[1].reasoning).toBe('Passo 1. Passo 2.');
    expect(list[1].content).toBe('Il prefill legge il prompt.');
    expect(list[1].streaming).toBe(false);
    expect(buildApiChatHistory(list)).toEqual([
      { role: 'user', content: 'Spiega il prefill' },
      { role: 'assistant', content: 'Il prefill legge il prompt.' },
    ]);
  });
});

describe('Grafico velocità adattivo — scala verticale leggibile e lookup tooltip', () => {
  it('adatta la scala verticale attorno ai valori reali invece di appiattire da 0 a 220', () => {
    const hist = createInitialHistory(40);
    const series = buildAdaptiveSpeedSeries(hist);
    expect(series).not.toBeNull();
    expect(series!.minScale).toBeGreaterThan(100);
    expect(series!.maxScale).toBeLessThan(190);
    expect(series!.maxScale - series!.minScale).toBeLessThan(45);

    const pt = findNearestSpeedPoint(series!, 0.5);
    expect(pt).not.toBeNull();
    expect(pt!.tps).toBeGreaterThan(110);
    expect(pt!.tps).toBeLessThan(140);
  });
});

import { describe, expect, it } from 'vitest';
import type { ExpertSample, InferenceSample, RunState, TelemetryTick } from '../contract';
import { resolvePresetTheme, THEME_PRESETS } from '../themes';
import { buildGeometry, createScene, streamFraction, type Scene } from './flowGeometry';
import { FlowRibbonModel, sceneOf, Spring, TOKENS_PER_WAVE } from './flowModel';
import { paletteFor, TIER_COLORS } from './flowPainters';

const GB = 1024 ** 3;
const T0 = Date.parse('2026-12-30T10:00:00Z');
const ready: RunState = {
  state: 'ready', modelId: 'm', startedAt: '', readyAt: '', pid: 1, owned: true, port: 8080,
};
const starting = (progress: number | null): RunState =>
  ({ state: 'starting', modelId: 'm', startedAt: new Date(T0).toISOString(), phase: 'Carico', progress }) as RunState;
const failed: RunState = { state: 'failed', modelId: 'm', message: 'RAM esaurita', exitCode: 1, logTail: [] };

const moe = (v: number | null, r: number | null, d: number | null): ExpertSample => ({
  vramBytes: v === null ? null : v * GB, ramBytes: r === null ? null : r * GB, diskBytes: d === null ? null : d * GB,
  hitRate: null, total: null, onDisk: null, cpuHitRate: null, peerHitRate: null, pcieShare: null, ssdShare: null,
  lookupsPerSec: null,
});

function mk(inf: Partial<InferenceSample> | null, experts: ExpertSample | null = null, sec = 0): TelemetryTick {
  return {
    at: new Date(T0 + sec * 1000).toISOString(),
    gpu: null,
    system: { cpuPct: 1, ramUsedBytes: 1, ramTotalBytes: 2, diskReadBytesPerSec: null },
    inference: inf && {
      activity: null, decodeTps: null, prefillTps: null, prefillProgress: null, ttftMs: null, contextUsed: null,
      contextTotal: null, requestsRunning: null, requestsWaiting: null, draftAcceptance: null, derived: [], ...inf,
    },
    experts,
    slots: null,
    conversationCache: null,
  };
}
const decode = (tps: number | null, sec = 0, more: Partial<InferenceSample> = {}, ex: ExpertSample | null = null) =>
  mk({ activity: 'decode', decodeTps: tps, ...more }, ex, sec);

function draw(m: FlowRibbonModel): Scene {
  const s = createScene();
  buildGeometry(m, 1000, 400, { top: 20, bottom: 40, left: 150 }, false, s);
  return s;
}
/** Semilarghezza di una striscia al segmento k. */
const halfWidth = (s: Scene, kind: number, k = 0, nth = 0): number => {
  const strip = s.strips.filter((t) => t.kind === kind)[nth];
  return s.vertices[(strip.first + k * 2) * 6 + 4];
};
const kinds = (s: Scene): number[] => s.strips.map((t) => t.kind);
const run = (m: FlowRibbonModel, sec: number): void => {
  for (let i = 0; i < sec * 60; i++) m.step(1 / 60);
};
const [TIER, OUT, DISCARD, PROMPT, ENGINE] = [0, 1, 2, 3, 4];

describe('dato -> elemento', () => {
  it('la larghezza dei nastri è la quota dei byte dichiarati', () => {
    const m = new FlowRibbonModel();
    m.ingest(ready, mk({ activity: 'idle' }, moe(5, 5, 10)), []);
    const s = draw(m);
    expect(s.layout.lanes.map((l) => [l.id, l.bytes / GB, l.share])).toEqual([
      ['vram', 5, 0.25], ['ram', 5, 0.25], ['ssd', 10, 0.5],
    ]);
    // 1,25 px per lato separano i nastri affiancati
    const w = [0, 1, 2].map((n) => halfWidth(s, TIER, 0, n) + 1.25);
    expect(w[2] / w[0]).toBeCloseTo(2, 3);
    expect(w[1]).toBeCloseTo(w[0], 3);
  });

  it('la bozza scartata è larga quanto la parte non accettata', () => {
    const widthAt = (acc: number): number => {
      const m = new FlowRibbonModel();
      const t = decode(100, 0, { draftAcceptance: acc });
      m.ingest(ready, t, [t]);
      return halfWidth(draw(m), DISCARD);
    };
    expect(widthAt(0.6) / widthAt(0.8)).toBeCloseTo(2, 3);
  });

  it('la lunghezza del prompt è ciò che resta da leggere', () => {
    const at = (p: number | null): Scene => {
      const m = new FlowRibbonModel();
      m.ingest(ready, mk({ activity: 'prefill', prefillTps: 900, prefillProgress: p }), []);
      return draw(m);
    };
    expect(at(0.75).read / at(0).read).toBeCloseTo(0.25, 3);
    expect(at(null).read).toBe(at(0).read);
  });

  it('le onde avanzano con i token, qualunque sia il ritmo dei fotogrammi', () => {
    const wave = (fps: number): number => {
      const m = new FlowRibbonModel();
      const t = decode(128);
      m.ingest(ready, t, [t]);
      for (let i = 0; i < fps * 2; i++) m.step(1 / fps);
      return m.wave;
    };
    expect(wave(60)).toBeCloseTo((128 * 2) / TOKENS_PER_WAVE, 5);
    expect(wave(24)).toBeCloseTo(wave(144), 5);
  });

  it('il profilo di uscita segue la velocità registrata', () => {
    const m = new FlowRibbonModel();
    const hist = Array.from({ length: 41 }, (_, i) => decode(i < 20 ? 50 : 100, i));
    m.ingest(ready, hist[40], hist);
    expect(m.windowSec).toBe(40);
    expect(m.profile[2]).toBeCloseTo(1, 2);
    expect(m.profile[61]).toBeCloseTo(0.5, 2);
  });
});

describe('dati assenti', () => {
  it('nessun motore: nessun elemento', () => {
    const m = new FlowRibbonModel();
    m.ingest({ state: 'idle' }, null, []);
    expect(draw(m).strips).toEqual([]);
  });

  it('senza esperti né bozza: nastro unico, uscita larga uguale nel motore', () => {
    const m = new FlowRibbonModel();
    const t = decode(170);
    m.ingest(ready, t, [t]);
    const s = draw(m);
    expect(kinds(s)).toEqual([TIER, OUT, ENGINE]);
    expect(s.layout.lanes.map((l) => l.id)).toEqual(['model']);
    expect(halfWidth(s, TIER, 96)).toBeCloseTo(halfWidth(s, OUT), 3);
  });

  it('una memoria null o a zero non ha nastro né etichetta', () => {
    const m = new FlowRibbonModel();
    m.ingest(ready, mk({ activity: 'idle' }, moe(4, null, 0)), []);
    expect(draw(m).layout.lanes.map((l) => l.id)).toEqual(['vram']);
  });

  it('decode senza velocità: nessuna uscita e nessuna onda, solo il riflesso senza misura', () => {
    const m = new FlowRibbonModel();
    m.ingest(ready, decode(null, 0, { draftAcceptance: 0.8 }), []);
    run(m, 2);
    expect(kinds(draw(m))).toEqual([TIER, ENGINE]);
    expect(m.wave).toBe(0);
    expect(m.pulse).toBeGreaterThan(0);

    const conQuote = new FlowRibbonModel();
    conQuote.ingest(ready, decode(null, 0, {}, moe(5, 5, 10)), []);
    expect(conQuote.moving).toBe(false);
    expect(m.readAt(0)).toBeNull();
    expect(m.summary()).toBeNull();
  });

  it('caricamento senza percentuale: binario, mai un riempimento', () => {
    const m = new FlowRibbonModel();
    m.ingest(starting(null), null, []);
    expect(m.progressKnown).toBe(false);
    expect(m.fill.value).toBe(0);
    expect(draw(m).layout.lanes.map((l) => l.id)).toEqual(['model']);
  });

  it('attività non dichiarata: scena muta, non «pronto»', () => {
    expect(sceneOf(ready, mk({ activity: null }))).toBe('silent');
    expect(sceneOf(ready, null)).toBe('silent');
    expect(sceneOf(ready, mk({ activity: 'idle' }))).toBe('ready');
  });
});

describe('motore senza quote', () => {
  const alpha = (s: Scene): number => s.strips[0].alpha;
  const still = (tick: TelemetryTick | null): { m: FlowRibbonModel; s: Scene } => {
    const m = new FlowRibbonModel();
    m.ingest(ready, tick, []);
    return { m, s: draw(m) };
  };

  it('il motore sta nello stesso punto con e senza quote, in ogni stato', () => {
    const x = still(mk({ activity: 'idle' }, moe(5, 5, 10))).s.layout.engine.x;
    for (const t of [null, mk(null), mk({ activity: 'idle' }), mk({ activity: 'prefill' }), decode(90)]) {
      expect(still(t).s.layout.engine.x).toBe(x);
    }
    const m = new FlowRibbonModel();
    m.ingest(starting(0.4), null, []);
    expect(draw(m).layout.engine.x).toBe(x);
  });

  it('pronto: attenuato e fermo; attività non dichiarata: tono pieno e fermo', () => {
    const idle = still(mk({ activity: 'idle' }));
    const silent = still(mk({ activity: null }));
    expect(alpha(idle.s)).toBeLessThan(alpha(silent.s));
    expect(alpha(silent.s)).toBe(1);
    for (const { m, s } of [idle, silent]) {
      run(m, 2);
      expect(kinds(s)).toEqual([TIER, ENGINE]);
      expect([m.moving, m.wave, m.promptWave, m.pulse]).toEqual([false, 0, 0, 0]);
    }
  });

  it('lettura del prompt: il nastro avanza con i token letti, o col riflesso se la velocità manca', () => {
    const misurato = still(mk({ activity: 'prefill', prefillTps: 900 })).m;
    const ignoto = still(mk({ activity: 'prefill' })).m;
    run(misurato, 1);
    run(ignoto, 1);
    expect(misurato.promptWave).toBeGreaterThan(0);
    expect(misurato.pulse).toBe(0);
    expect(ignoto.promptWave).toBe(0);
    expect(ignoto.pulse).toBeGreaterThan(0);
  });

  it('caricamento: si riempie con la percentuale e resta lo stesso nastro da pronto', () => {
    const m = new FlowRibbonModel();
    m.ingest(starting(0.4), null, []);
    expect(m.fill.value).toBe(0.4);
    expect(m.sheen.value).toBe(0);
    m.ingest(ready, mk({ activity: 'idle' }), []);
    run(m, 0.1);
    expect(m.single.value).toBe(1);
    run(m, 4);
    expect(m.fill.value).toBe(1);
    expect(m.moving).toBe(false);
  });

  it('le quote che arrivano dopo sostituiscono il nastro unico, e l’arresto non lo fa tornare', () => {
    const { m } = still(null);
    m.ingest(ready, mk({ activity: 'idle' }, moe(5, 5, 10), 1), []);
    run(m, 3);
    expect(draw(m).layout.lanes.map((l) => l.id)).toEqual(['vram', 'ram', 'ssd']);
    m.ingest({ state: 'stopping', modelId: 'm' } as RunState, null, []);
    run(m, 3);
    expect(m.single.value).toBe(0);
  });
});

describe('passaggi di stato', () => {
  it('caricamento -> pronto -> prompt -> generazione -> pronto, poi tutto si ferma', () => {
    const m = new FlowRibbonModel();
    const ex = moe(5, 5, 10);
    m.ingest(starting(0.5), mk(null, ex), []);
    expect(m.fill.value).toBe(0.5);

    m.ingest(ready, mk({ activity: 'idle' }, ex, 1), []);
    m.step(1 / 60);
    expect(m.fill.value).toBeGreaterThan(0.5);
    expect(m.fill.value).toBeLessThan(0.6); // continua da dov'era, senza scatti
    run(m, 4);
    expect(m.moving).toBe(false);

    m.ingest(ready, mk({ activity: 'prefill', prefillTps: 900, prefillProgress: 0.5 }, ex, 5), []);
    run(m, 1);
    expect(kinds(draw(m))).toContain(PROMPT);

    const t = decode(100, 6, { draftAcceptance: 0.8 }, ex);
    m.ingest(ready, t, [t]);
    run(m, 0.2);
    expect(m.head.value).toBeGreaterThan(0);
    expect(m.head.value).toBeLessThan(1);
    run(m, 3);
    expect(kinds(draw(m))).toEqual([TIER, TIER, TIER, DISCARD, OUT, ENGINE]);

    m.ingest(ready, mk({ activity: 'idle' }, ex, 10), []);
    run(m, 0.3);
    expect(kinds(draw(m))).toContain(OUT); // il flusso si svuota, non sparisce di colpo
    run(m, 5);
    expect(kinds(draw(m))).toEqual([TIER, TIER, TIER, ENGINE]);
    expect(m.moving).toBe(false);
  });

  it('tutte le strisce insieme stanno nel buffer', () => {
    const m = new FlowRibbonModel();
    const ex = moe(5, 5, 10);
    m.ingest(starting(null), null, []);
    const t = decode(100, 1, { draftAcceptance: 0.5 }, ex);
    m.ingest(ready, mk({ activity: 'prefill' }, ex), []);
    run(m, 0.1);
    m.ingest(ready, t, [t]);
    let most = 0;
    for (let i = 0; i < 120; i++) {
      m.step(1 / 60);
      const s = draw(m);
      const last = s.strips[s.strips.length - 1];
      expect((last.first + last.count) * 6).toBeLessThanOrEqual(s.vertices.length);
      most = Math.max(most, s.strips.length);
    }
    expect(most).toBeGreaterThanOrEqual(7);
  });

  it('errore in avvio: i nastri restano dove il caricamento si è fermato', () => {
    const m = new FlowRibbonModel();
    m.ingest(starting(0.4), mk(null, moe(5, 5, 10)), []);
    m.ingest(failed, null, []);
    run(m, 3);
    expect(m.fill.value).toBe(0.4);
    expect(m.error.value).toBe(1);
    expect(draw(m).layout.lanes).toHaveLength(3);
    expect(m.moving).toBe(false);
  });

  it('errore senza caricamento visto: nessun nastro inventato', () => {
    const m = new FlowRibbonModel();
    m.ingest(failed, null, []);
    expect(kinds(draw(m))).toEqual([ENGINE]);
  });

  it('una nuova generazione non eredita la storia della precedente', () => {
    const m = new FlowRibbonModel();
    const hist = [decode(500, 0), decode(500, 1), mk({ activity: 'idle' }, null, 2), decode(80, 3), decode(90, 4)];
    m.ingest(ready, hist[4], hist);
    expect(m.summary()).toEqual({ min: 80, max: 90, mean: 85, seconds: 1 });
  });

  it('la molla arriva allo stesso punto a ogni ritmo di fotogrammi', () => {
    const at = (fps: number): number => {
      const s = new Spring(0, 7);
      s.target = 1;
      for (let i = 0; i < fps / 4; i++) s.step(1 / fps);
      return s.value;
    };
    expect(at(24)).toBeCloseTo(at(120), 9);
  });
});

describe('lettura col puntatore', () => {
  const hist = Array.from({ length: 61 }, (_, i) => decode(60 + i, i));

  it('ai due estremi legge l’ultimo campione e quello di 40 s prima', () => {
    const m = new FlowRibbonModel();
    m.ingest(ready, hist[60], hist);
    expect(m.readAt(streamFraction(0))).toEqual({ secondsAgo: 0, tps: 120 });
    expect(m.readAt(streamFraction(1))).toEqual({ secondsAgo: 40, tps: 80 });
    expect(m.readAt(streamFraction(-3))).toEqual(m.readAt(0));
    expect(m.readAt(streamFraction(9))).toEqual(m.readAt(1));
  });

  it('con poca storia non va oltre il primo campione', () => {
    const m = new FlowRibbonModel();
    m.ingest(ready, hist[1], hist.slice(0, 2));
    expect(m.readAt(1)).toEqual({ secondsAgo: 1, tps: 60 });
  });

  it('la frazione cresce sempre', () => {
    let prev = -1;
    for (let i = 0; i <= 100; i++) {
      const f = streamFraction(i / 100);
      expect(f).toBeGreaterThan(prev);
      prev = f;
    }
  });
});

describe('colori', () => {
  it('sorgenti uguali in tutti i temi della stessa polarità', () => {
    for (const p of THEME_PRESETS) {
      const theme = resolvePresetTheme(p.id);
      const c = paletteFor(theme);
      expect({ vram: c.vram, ram: c.ram, ssd: c.ssd }).toEqual(TIER_COLORS[theme.polarity]);
      expect(c.error).toBe(theme.accentErr);
    }
  });
});

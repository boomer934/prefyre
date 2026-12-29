import { describe, expect, it } from 'vitest';
import type { RunState, TelemetryTick } from '../contract';
import {
  CameraSimulation,
  IGNITION_DURATION_SEC,
  INSTANCE_STRIDE,
} from './engine';

const GB = 1024 ** 3;

function mkTick(overrides: Partial<TelemetryTick> = {}): TelemetryTick {
  return {
    at: '2026-12-29T15:00:00Z',
    gpu: {
      name: 'NVIDIA GeForce RTX 5060',
      driver: '621.47',
      cuda: '13.5',
      tempC: 61,
      utilPct: 94,
      powerW: 118,
      powerLimitW: 145,
      vramUsedBytes: Math.round(7.1 * GB),
      vramTotalBytes: Math.round(8.0 * GB),
      coreMhz: 2685,
      memMhz: 14001,
      fanPct: 54,
      throttle: null,
      pcieRxBytesPerSec: null,
      pcieTxBytesPerSec: null,
      vramParts: null,
    },
    system: {
      cpuPct: 18,
      ramUsedBytes: Math.round(11.4 * GB),
      ramTotalBytes: Math.round(16.0 * GB),
      diskReadBytesPerSec: Math.round(240 * 1024 * 1024),
    },
    inference: {
      activity: 'decode',
      decodeTps: 126.8,
      prefillTps: 968,
      prefillProgress: 1,
      ttftMs: 39690,
      contextUsed: 41820,
      contextTotal: 262144,
      requestsRunning: 1,
      requestsWaiting: 0,
      draftAcceptance: 0.78,
      derived: ['ttftMs'],
    },
    experts: {
      vramBytes: Math.round(4.9 * GB),
      ramBytes: Math.round(5.8 * GB),
      diskBytes: Math.round(10.7 * GB),
      hitRate: 0.964,
      total: 256,
      onDisk: 104,
      cpuHitRate: 0.028,
      peerHitRate: 0.004,
      pcieShare: 0.031,
      ssdShare: 0.004,
      lookupsPerSec: 18400,
    },
    slots: null,
    conversationCache: null,
    ...overrides,
  };
}

const READY_BASALT: RunState = {
  state: 'ready',
  port: 8080,
  modelId: 'basalt-aurora-turbo',
  startedAt: '2026-12-29T15:00:00Z',
  readyAt: '2026-12-29T15:00:30Z',
  pid: 1234,
  owned: true,
};

describe('CameraSimulation — logica pura della Camera di Flusso', () => {
  it('interpola fluidamente tra campioni a 2 Hz senza salti bruschi', () => {
    const sim = new CameraSimulation();
    sim.ingest(READY_BASALT, mkTick());
    sim.step(0.016);
    const initial = sim.getSnapshot().smoothDecodeTps;
    expect(initial).toBeCloseTo(126.8, 1);

    // Nuovo tick a 200 tok/s
    sim.ingest(
      READY_BASALT,
      mkTick({
        inference: { ...mkTick().inference!, decodeTps: 200 },
      }),
    );
    const afterOneFrame = sim.step(0.016).smoothDecodeTps;
    expect(afterOneFrame).toBeGreaterThan(initial);
    expect(afterOneFrame).toBeLessThan(170);

    // Dopo ~1 s di frame converge dolcemente vicino al target
    for (let i = 0; i < 60; i++) sim.step(0.016);
    expect(sim.getSnapshot().smoothDecodeTps).toBeGreaterThan(195);
  });

  it('riempie la camera in decode con centinaia di particelle, parallasse, condotti esperti e bozze scartate', () => {
    const sim = new CameraSimulation();
    sim.ingest(READY_BASALT, mkTick());
    const snap = sim.step(0.016);

    expect(snap.regime).toBe('decode');
    expect(snap.hasExperts).toBe(true);
    expect(snap.hasDraft).toBe(true);
    expect(snap.instanceCount).toBeGreaterThan(600);

    // Verifica che il getto occupi un'ampia fascia verticale (non una banda timida da 60px!)
    let minY = 1;
    let maxY = 0;
    let rejectRings = 0;
    for (let i = 0; i < snap.instanceCount; i++) {
      const o = i * INSTANCE_STRIDE;
      const x = sim.instanceBuffer[o];
      const y = sim.instanceBuffer[o + 1];
      const shape = sim.instanceBuffer[o + 9];
      if (x > snap.gateX + 0.1) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      if (shape === 1) rejectRings++;
    }
    expect(maxY - minY).toBeGreaterThan(0.5);
    expect(rejectRings).toBeGreaterThan(10);
  });

  it('non emette condotti secondari né anelli MTP quando experts e draftAcceptance sono null', () => {
    const sim = new CameraSimulation();
    sim.ingest(
      READY_BASALT,
      mkTick({
        experts: null,
        inference: { ...mkTick().inference!, draftAcceptance: null },
      }),
    );
    const snap = sim.step(0.016);
    expect(snap.hasExperts).toBe(false);
    expect(snap.hasDraft).toBe(false);

    let rejectRings = 0;
    for (let i = 0; i < snap.instanceCount; i++) {
      if (sim.instanceBuffer[i * INSTANCE_STRIDE + 9] === 1) rejectRings++;
    }
    expect(rejectRings).toBe(0);
  });

  it('genera sciame denso in prefill e innesca la transizione prefill -> decode con onda di durata controllata', () => {
    const sim = new CameraSimulation();
    sim.ingest(
      READY_BASALT,
      mkTick({
        inference: {
          ...mkTick().inference!,
          activity: 'prefill',
          decodeTps: null,
          prefillProgress: 0.85,
          contextUsed: 32657,
        },
      }),
    );
    const preSnap = sim.step(0.016);
    expect(preSnap.regime).toBe('prefill');
    expect(preSnap.instanceCount).toBeGreaterThan(750);
    expect(preSnap.ignitionPhase).toBe(0);

    // Transizione a decode -> scatta l'innesco
    sim.ingest(READY_BASALT, mkTick());
    const ignStart = sim.step(0.05);
    expect(ignStart.regime).toBe('decode');
    expect(ignStart.ignitionPhase).toBeGreaterThan(0);
    expect(ignStart.ignitionPhase).toBeLessThan(1);

    // Dopo IGNITION_DURATION_SEC l'innesco termina pulitamente
    for (let i = 0; i < Math.ceil(IGNITION_DURATION_SEC / 0.05) + 2; i++) {
      sim.step(0.05);
    }
    expect(sim.getSnapshot().ignitionPhase).toBe(0);
  });

  it('in caricamento (starting) non inventa mai percentuali quando progress è null', () => {
    const sim = new CameraSimulation();
    const startNull: RunState = {
      state: 'starting',
      modelId: 'basalt-aurora-turbo',
      startedAt: '2026-12-29T15:00:00Z',
      phase: 'Avvio motore in corso',
      progress: null,
    };
    sim.ingest(startNull, mkTick({ inference: null }));
    const snapNull = sim.step(0.016);
    expect(snapNull.regime).toBe('starting');
    expect(snapNull.startingProgress).toBeNull();
    expect(snapNull.instanceCount).toBeGreaterThan(300);

    const startNum: RunState = { ...startNull, progress: 0.64 };
    sim.ingest(startNum, mkTick({ inference: null }));
    const snapNum = sim.step(0.016);
    expect(snapNum.startingProgress).toBe(0.64);
  });

  it('spegne completamente il loop in idle, failed, hidden e prefers-reduced-motion', () => {
    const sim = new CameraSimulation();

    // Idle
    sim.ingest({ state: 'idle' }, null);
    expect(sim.shouldAnimate(false, false)).toBe(false);

    // Decode attivo
    sim.ingest(READY_BASALT, mkTick());
    expect(sim.shouldAnimate(false, false)).toBe(true);
    // Finestra nascosta -> fermo
    expect(sim.shouldAnimate(false, true)).toBe(false);
    // Reduced motion -> fermo
    expect(sim.shouldAnimate(true, false)).toBe(false);

    // Failed -> fermo
    sim.ingest(
      { state: 'failed', modelId: 'pico', message: 'OOM', exitCode: 1, logTail: [] },
      null,
    );
    expect(sim.shouldAnimate(false, false)).toBe(false);
  });

  it('distingue ready-idle, ready-no-telemetry, stopping e idle (Blocker 3)', () => {
    const sim = new CameraSimulation();

    sim.ingest(READY_BASALT, mkTick({ inference: { ...mkTick().inference!, activity: 'idle', decodeTps: null } }));
    expect(sim.step(0.016).regime).toBe('ready-idle');
    expect(sim.shouldAnimate(false, false)).toBe(false);

    sim.ingest(READY_BASALT, mkTick({ inference: null }));
    expect(sim.step(0.016).regime).toBe('ready-no-telemetry');
    expect(sim.shouldAnimate(false, false)).toBe(false);

    sim.ingest(READY_BASALT, mkTick({ inference: { ...mkTick().inference!, activity: null, decodeTps: null } }));
    expect(sim.step(0.016).regime).toBe('ready-no-telemetry');
    expect(sim.shouldAnimate(false, false)).toBe(false);

    sim.ingest({ state: 'stopping', modelId: 'basalt-aurora-turbo' }, null);
    expect(sim.step(0.016).regime).toBe('stopping');
    expect(sim.shouldAnimate(false, false)).toBe(false);

    sim.ingest({ state: 'idle' }, null);
    expect(sim.step(0.016).regime).toBe('idle');
    expect(sim.shouldAnimate(false, false)).toBe(false);
  });

  it('non emette alcun anello scartato con bozza al 100% e non anima dati null (Blocker 6)', () => {
    const sim = new CameraSimulation();

    // Bozza MTP al 100% -> ZERO anelli di scarto
    sim.ingest(
      READY_BASALT,
      mkTick({
        inference: { ...mkTick().inference!, draftAcceptance: 1.0 },
      }),
    );
    const snap100 = sim.step(0.016);
    let rejectRings = 0;
    for (let i = 0; i < snap100.instanceCount; i++) {
      if (sim.instanceBuffer[i * INSTANCE_STRIDE + 9] === 1) rejectRings++;
    }
    expect(rejectRings).toBe(0);

    // decodeTps = null e experts = null -> zero particelle animate e loop spento
    sim.ingest(
      READY_BASALT,
      mkTick({
        experts: null,
        inference: { ...mkTick().inference!, decodeTps: null, draftAcceptance: null },
      }),
    );
    const snapNullDecode = sim.step(0.016);
    expect(snapNullDecode.instanceCount).toBe(0);
    expect(sim.shouldAnimate(false, false)).toBe(false);

    // Caricamento con gpu: null e diskRead: null -> nessun flusso VRAM/SSD (solo RAM)
    sim.ingest(
      {
        state: 'starting',
        modelId: 'pico',
        startedAt: '2026-12-29T15:00:00Z',
        phase: 'Avvio',
        progress: null,
      },
      mkTick({
        gpu: null,
        system: {
          cpuPct: 12,
          ramUsedBytes: Math.round(8 * GB),
          ramTotalBytes: Math.round(16 * GB),
          diskReadBytesPerSec: null,
        },
        inference: null,
        experts: null,
      }),
    );
    const snapStart = sim.step(0.016);
    expect(snapStart.instanceCount).toBeGreaterThan(0);
    for (let i = 0; i < snapStart.instanceCount; i++) {
      // colorMix: 0=VRAM, 1=RAM, 2=SSD -> solo 1 (RAM) ammesso!
      expect(sim.instanceBuffer[i * INSTANCE_STRIDE + 7]).toBe(1);
    }
  });
});

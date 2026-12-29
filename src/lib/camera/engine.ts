import type { Activity, RunState, TelemetryTick } from '../contract';

export type CameraRegime =
  | 'idle'
  | 'stopping'
  | 'ready-idle'
  | 'ready-no-telemetry'
  | 'starting'
  | 'prefill'
  | 'decode'
  | 'failed';

export const MAX_INSTANCES = 960;
/**
 * Layout compatto per istanza (Float32Array preallocato, zero GC per frame):
 * [0] x (0..1)
 * [1] y (0..1)
 * [2] len (lunghezza normalizzata)
 * [3] thick (spessore/raggio normalizzato)
 * [4] angle (radianti)
 * [5] depth (0..1 parallasse)
 * [6] alpha (0..1)
 * [7] colorMix (0=decode, 1=prefill, 2=neutral/ssd, 3=hot-white/core, 4=error/warn)
 * [8] heat (0..1 intensità nucleo)
 * [9] shape (0=filamento/capsula, 1=anello cavo MTP scartato, 2=pacchetto prismatico)
 */
export const INSTANCE_STRIDE = 10;

export const HISTORY_SAMPLES = 64;
export const IGNITION_DURATION_SEC = 0.82;
export const WAKE_DURATION_SEC = 0.56;

export interface CameraSnapshot {
  regime: CameraRegime;
  timeSec: number;
  gateX: number;
  gateY: number;
  hasExperts: boolean;
  hasDraft: boolean;
  /** Velocità decode interpolata (tok/s) */
  smoothDecodeTps: number;
  /** Velocità prefill interpolata (tok/s) */
  smoothPrefillTps: number;
  /** Avanzamento prefill interpolato (0..1) */
  smoothPrefillProgress: number;
  /** Accettazione bozza MTP interpolata (0..1) */
  smoothDraftAcceptance: number;
  /** Hit rate esperti interpolato (0..1) */
  smoothHitRate: number;
  /** Avanzamento reale da RunState.starting: null se il motore non lo espone (mai inventato!) */
  startingProgress: number | null;
  startingPhase: string;
  /** Frazioni reali memoria per la scena di caricamento (null se assente) */
  vramFrac: number | null;
  ramFrac: number;
  diskActivityNorm: number;
  /** Fase anamorfica di innesco prefill -> decode (0 = inattiva, 0..1 attiva) */
  ignitionPhase: number;
  /** Impulso di accensione da starting -> ready (0 = inattivo, 0..1 attivo) */
  wakePhase: number;
  /** Numero effettivo di istanze attive nel buffer */
  instanceCount: number;
  /** Scala massima del grafico storico sullo sfondo */
  historyMaxTps: number;
  /** Media storica decode (tok/s) */
  historyAvgTps: number;
}

interface Particle {
  role: 'conduit-vram' | 'conduit-ram' | 'conduit-ssd' | 'jet' | 'reject' | 'prefill' | 'load' | 'burst';
  t: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  speed: number;
  depth: number;
  lane: number;
  phase: number;
  life: number;
  maxLife: number;
  active: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** PRNG deterministico leggero (Mulberry32) per test riproducibili e zero allocazioni */
function createRng(seed = 0x50726566): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function evalCubicBezier(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

function evalCubicBezierDeriv(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const u = 1 - t;
  return 3 * u * u * (p1 - p0) + 6 * u * t * (p2 - p1) + 3 * t * t * (p3 - p2);
}

export class CameraSimulation {
  readonly instanceBuffer = new Float32Array(MAX_INSTANCES * INSTANCE_STRIDE);
  readonly historyCurve = new Float32Array(HISTORY_SAMPLES);

  private readonly particles: Particle[] = [];
  private readonly rng: () => number;

  private regime: CameraRegime = 'idle';
  private prevActivity: Activity | null = null;
  private prevRunStateKind: RunState['state'] = 'idle';

  private targetDecodeTps = 0;
  private targetPrefillTps = 0;
  private targetPrefillProgress = 0;
  private targetDraftAcceptance = 0.78;
  private targetHitRate = 0.95;
  private targetVramFrac: number | null = null;
  private targetRamFrac = 0.45;
  private targetDiskNorm = 0;

  private smoothDecodeTps = 0;
  private smoothPrefillTps = 0;
  private smoothPrefillProgress = 0;
  private smoothDraftAcceptance = 0.78;
  private smoothHitRate = 0.95;
  private smoothVramFrac: number | null = null;
  private smoothRamFrac = 0.45;
  private smoothDiskNorm = 0;

  private hasExperts = false;
  private hasExpertVram = false;
  private hasExpertRam = false;
  private hasExpertDisk = false;
  private hasDecodeTps = false;
  private hasPrefillSignal = false;
  private hasRamData = false;
  private hasDiskData = false;
  private hasDraft = false;
  private expertWeights: [number, number, number] = [0.45, 0.35, 0.2];

  private startingProgress: number | null = null;
  private startingPhase = '';

  private timeSec = 0;
  private ignitionElapsed = -1;
  private wakeElapsed = -1;
  private instanceCount = 0;

  private historyValues: number[] = [];
  private historyMaxTps = 220;
  private historyAvgTps = 0;

  constructor(seed = 0x50726566) {
    this.rng = createRng(seed);
    for (let i = 0; i < MAX_INSTANCES; i++) {
      this.particles.push({
        role: 'jet',
        t: this.rng(),
        x: this.rng(),
        y: 0.5,
        vx: 0.4,
        vy: 0,
        speed: 0.6 + this.rng() * 0.8,
        depth: this.rng(),
        lane: (this.rng() - 0.5) * 2,
        phase: this.rng() * Math.PI * 2,
        life: 0,
        maxLife: 1,
        active: false,
      });
    }
    this.seedPools('idle');
  }

  /** Aggiorna lo stato con i dati reali provenienti dal contratto (tipicamente a 2 Hz) */
  ingest(runState: RunState, tick: TelemetryTick | null, history?: readonly TelemetryTick[]): void {
    const nextRegime = this.deriveRegime(runState, tick);
    const nextActivity: Activity | null = tick?.inference?.activity ?? null;

    // Rilevamento transizione di fase Prefill -> Decode (innesco memorabile!)
    if (this.prevActivity === 'prefill' && nextActivity === 'decode' && nextRegime === 'decode') {
      this.triggerIgnition();
    }

    // Rilevamento accensione da Caricamento -> Pronto
    if (this.prevRunStateKind === 'starting' && runState.state === 'ready') {
      this.wakeElapsed = 0;
    }

    const regimeChanged = nextRegime !== this.regime;
    this.regime = nextRegime;
    this.prevActivity = nextActivity;
    this.prevRunStateKind = runState.state;

    if (runState.state === 'starting') {
      this.startingPhase = runState.phase;
      // Mai inventare una percentuale di ripiego quando progress è null!
      this.startingProgress = runState.progress === null ? null : clamp(runState.progress, 0, 1);
    } else {
      this.startingPhase = '';
      this.startingProgress = null;
    }

    if (tick) {
      if (tick.gpu && tick.gpu.vramUsedBytes !== null && tick.gpu.vramTotalBytes && tick.gpu.vramTotalBytes > 0) {
        this.targetVramFrac = clamp(tick.gpu.vramUsedBytes / tick.gpu.vramTotalBytes, 0, 1);
        if (this.smoothVramFrac === null) this.smoothVramFrac = this.targetVramFrac;
      } else {
        this.targetVramFrac = null;
        this.smoothVramFrac = null;
      }

      if (tick.system.ramTotalBytes > 0) {
        this.hasRamData = true;
        this.targetRamFrac = clamp(tick.system.ramUsedBytes / tick.system.ramTotalBytes, 0, 1);
      } else {
        this.hasRamData = false;
        this.targetRamFrac = 0;
      }

      if (tick.system.diskReadBytesPerSec !== null && tick.system.diskReadBytesPerSec > 0) {
        this.hasDiskData = true;
        // Normalizzazione visiva rispetto a ~3.2 GB/s di picco NVMe (non è una percentuale esposta in UI)
        this.targetDiskNorm = clamp(tick.system.diskReadBytesPerSec / (3.2 * 1024 ** 3), 0.04, 1);
      } else {
        this.hasDiskData = false;
        this.targetDiskNorm = 0;
      }

      const inf = tick.inference;
      this.hasDecodeTps = inf?.decodeTps !== null && inf?.decodeTps !== undefined && inf.decodeTps > 0;
      this.hasPrefillSignal =
        (inf?.prefillTps !== null && inf?.prefillTps !== undefined && inf.prefillTps > 0) ||
        (inf?.prefillProgress !== null && inf?.prefillProgress !== undefined);
      this.targetDecodeTps = inf?.decodeTps ?? 0;
      this.targetPrefillTps = inf?.prefillTps ?? 0;
      this.targetPrefillProgress =
        inf?.prefillProgress !== null && inf?.prefillProgress !== undefined
          ? clamp(inf.prefillProgress, 0, 1)
          : 0;
      this.hasDraft = inf?.draftAcceptance !== null && inf?.draftAcceptance !== undefined;
      if (this.hasDraft && inf?.draftAcceptance !== null && inf?.draftAcceptance !== undefined) {
        this.targetDraftAcceptance = clamp(inf.draftAcceptance, 0, 1);
      }

      const exp = tick.experts;
      this.hasExpertVram = exp !== null && exp.vramBytes !== null && exp.vramBytes > 0;
      this.hasExpertRam = exp !== null && exp.ramBytes !== null && exp.ramBytes > 0;
      this.hasExpertDisk = exp !== null && exp.diskBytes !== null && exp.diskBytes > 0;
      this.hasExperts = this.hasExpertVram || this.hasExpertRam || this.hasExpertDisk;
      if (exp) {
        const v = Math.max(0, exp.vramBytes ?? 0);
        const r = Math.max(0, exp.ramBytes ?? 0);
        const d = Math.max(0, exp.diskBytes ?? 0);
        const tot = v + r + d;
        if (tot > 0) {
          this.expertWeights = [
            clamp(v / tot, 0.15, 0.7),
            clamp(r / tot, 0.15, 0.6),
            clamp(d / tot, 0.1, 0.5),
          ];
        }
        if (exp.hitRate !== null) {
          this.targetHitRate = clamp(exp.hitRate, 0, 1);
        }
      }

      // Al primo ingresso o su salto netto inizializza dolcemente i valori per evitare ritardi da 0
      if (this.smoothDecodeTps === 0 && this.targetDecodeTps > 0) {
        this.smoothDecodeTps = this.targetDecodeTps;
      }
      if (this.smoothPrefillTps === 0 && this.targetPrefillTps > 0) {
        this.smoothPrefillTps = this.targetPrefillTps;
      }
      if (this.smoothPrefillProgress === 0 && this.targetPrefillProgress > 0) {
        this.smoothPrefillProgress = this.targetPrefillProgress;
      }
    } else {
      this.hasExperts = false;
      this.hasExpertVram = false;
      this.hasExpertRam = false;
      this.hasExpertDisk = false;
      this.hasDecodeTps = false;
      this.hasPrefillSignal = false;
      this.hasRamData = false;
      this.hasDiskData = false;
      this.hasDraft = false;
      this.targetDecodeTps = 0;
      this.targetPrefillTps = 0;
      this.targetVramFrac = null;
      this.smoothVramFrac = null;
    }

    if (history) {
      this.updateHistory(history);
    } else if (tick?.inference?.decodeTps !== null && tick?.inference?.decodeTps !== undefined) {
      this.historyValues.push(tick.inference.decodeTps);
      if (this.historyValues.length > HISTORY_SAMPLES) {
        this.historyValues.shift();
      }
      this.rebuildHistoryCurve();
    }

    if (regimeChanged) {
      this.seedPools(nextRegime);
    }
  }

  /** Forza manualmente la sequenza d'innesco (utile nei test e nella sequenza guidata) */
  triggerIgnition(): void {
    this.ignitionElapsed = 0;
    const gateX = this.getGateX();
    // Prepara una raffica radiale di particelle ad alta velocità dal punto d'innesco
    let spawned = 0;
    for (let i = MAX_INSTANCES - 110; i < MAX_INSTANCES; i++) {
      const p = this.particles[i];
      p.role = 'burst';
      p.active = true;
      p.x = gateX + (this.rng() - 0.5) * 0.015;
      p.y = 0.48 + (this.rng() - 0.5) * 0.08;
      const spread = (this.rng() - 0.5) * 1.15;
      const speed = 0.65 + this.rng() * 1.15;
      p.vx = Math.cos(spread) * speed;
      p.vy = Math.sin(spread) * speed * 0.62;
      p.depth = 0.45 + this.rng() * 0.55;
      p.life = 0;
      p.maxLife = 0.45 + this.rng() * 0.38;
      p.phase = this.rng() * Math.PI * 2;
      spawned++;
      if (spawned >= 105) break;
    }
  }

  /** Indica se il loop rAF deve girare (false = 0% GPU in idle, ready-idle, stopping, failed, hidden, reduced motion o dati null) */
  shouldAnimate(reducedMotion: boolean, hidden: boolean): boolean {
    if (hidden || reducedMotion) return false;
    if (this.ignitionElapsed >= 0 && this.ignitionElapsed < IGNITION_DURATION_SEC) return true;
    if (this.wakeElapsed >= 0 && this.wakeElapsed < WAKE_DURATION_SEC) return true;
    if (this.regime === 'decode') return this.hasDecodeTps || this.hasExperts;
    if (this.regime === 'prefill') return this.hasPrefillSignal;
    if (this.regime === 'starting') return true;
    return false;
  }

  /** Avanza la simulazione di dt secondi (indipendente dal refresh rate: 60, 120, 180 Hz) */
  step(dtSec: number, reducedMotion = false): CameraSnapshot {
    const dt = clamp(Number.isFinite(dtSec) ? dtSec : 0.016, 0, 0.064);

    // Interpolazione esponenziale fluida fra campioni a 2 Hz
    const k = reducedMotion ? 1 : 1 - Math.exp(-dt * 5.2);
    this.smoothDecodeTps = lerp(this.smoothDecodeTps, this.targetDecodeTps, k);
    this.smoothPrefillTps = lerp(this.smoothPrefillTps, this.targetPrefillTps, k);
    this.smoothPrefillProgress = lerp(this.smoothPrefillProgress, this.targetPrefillProgress, k);
    this.smoothDraftAcceptance = lerp(this.smoothDraftAcceptance, this.targetDraftAcceptance, k);
    this.smoothHitRate = lerp(this.smoothHitRate, this.targetHitRate, k);
    this.smoothRamFrac = lerp(this.smoothRamFrac, this.targetRamFrac, k);
    this.smoothDiskNorm = lerp(this.smoothDiskNorm, this.targetDiskNorm, k);
    if (this.targetVramFrac !== null) {
      this.smoothVramFrac = lerp(this.smoothVramFrac ?? this.targetVramFrac, this.targetVramFrac, k);
    }

    if (!reducedMotion) {
      this.timeSec += dt;
    }

    if (this.ignitionElapsed >= 0) {
      this.ignitionElapsed = reducedMotion ? -1 : this.ignitionElapsed + dt;
      if (this.ignitionElapsed >= IGNITION_DURATION_SEC) {
        this.ignitionElapsed = -1;
      }
    }

    if (this.wakeElapsed >= 0) {
      this.wakeElapsed = reducedMotion ? -1 : this.wakeElapsed + dt;
      if (this.wakeElapsed >= WAKE_DURATION_SEC) {
        this.wakeElapsed = -1;
      }
    }

    switch (this.regime) {
      case 'decode':
        this.updateDecode(reducedMotion ? 0 : dt);
        break;
      case 'prefill':
        this.updatePrefill(reducedMotion ? 0 : dt);
        break;
      case 'starting':
        this.updateStarting(reducedMotion ? 0 : dt);
        break;
      case 'idle':
      case 'stopping':
      case 'ready-idle':
      case 'ready-no-telemetry':
      case 'failed':
        this.instanceCount = 0;
        break;
    }

    return this.getSnapshot();
  }

  getSnapshot(): CameraSnapshot {
    return {
      regime: this.regime,
      timeSec: this.timeSec,
      gateX: this.getGateX(),
      gateY: 0.41,
      hasExperts: this.hasExperts,
      hasDraft: this.hasDraft,
      smoothDecodeTps: this.smoothDecodeTps,
      smoothPrefillTps: this.smoothPrefillTps,
      smoothPrefillProgress: this.smoothPrefillProgress,
      smoothDraftAcceptance: this.smoothDraftAcceptance,
      smoothHitRate: this.smoothHitRate,
      startingProgress: this.startingProgress,
      startingPhase: this.startingPhase,
      vramFrac: this.smoothVramFrac,
      ramFrac: this.smoothRamFrac,
      diskActivityNorm: this.smoothDiskNorm,
      ignitionPhase:
        this.ignitionElapsed >= 0 ? clamp(this.ignitionElapsed / IGNITION_DURATION_SEC, 0, 1) : 0,
      wakePhase: this.wakeElapsed >= 0 ? clamp(this.wakeElapsed / WAKE_DURATION_SEC, 0, 1) : 0,
      instanceCount: this.instanceCount,
      historyMaxTps: this.historyMaxTps,
      historyAvgTps: this.historyAvgTps,
    };
  }

  private getGateX(): number {
    if (this.regime === 'prefill') {
      return 0.2 + this.smoothPrefillProgress * 0.6;
    }
    if (this.regime === 'starting') {
      return 0.58;
    }
    return this.hasExperts ? 0.36 : 0.22;
  }

  private deriveRegime(runState: RunState, tick: TelemetryTick | null): CameraRegime {
    if (runState.state === 'failed') return 'failed';
    if (runState.state === 'starting') return 'starting';
    if (runState.state === 'stopping') return 'stopping';
    if (runState.state === 'idle') return 'idle';
    // runState.state === 'ready'
    if (!tick?.inference || tick.inference.activity === null) return 'ready-no-telemetry';
    if (tick.inference.activity === 'prefill') return 'prefill';
    if (tick.inference.activity === 'decode') return 'decode';
    return 'ready-idle';
  }

  private updateHistory(ticks: readonly TelemetryTick[]): void {
    const vals: number[] = [];
    for (const tk of ticks) {
      if (tk.inference?.decodeTps !== null && tk.inference?.decodeTps !== undefined) {
        vals.push(tk.inference.decodeTps);
      }
    }
    this.historyValues = vals.slice(-HISTORY_SAMPLES);
    this.rebuildHistoryCurve();
  }

  private rebuildHistoryCurve(): void {
    if (this.historyValues.length === 0) {
      this.historyCurve.fill(0);
      this.historyAvgTps = 0;
      this.historyMaxTps = 220;
      return;
    }
    let sum = 0;
    let peak = 120;
    for (const v of this.historyValues) {
      sum += v;
      if (v > peak) peak = v;
    }
    this.historyAvgTps = sum / this.historyValues.length;
    this.historyMaxTps = Math.ceil((peak * 1.28) / 20) * 20;

    const n = this.historyValues.length;
    for (let i = 0; i < HISTORY_SAMPLES; i++) {
      const idx = (i / (HISTORY_SAMPLES - 1)) * (n - 1);
      const lo = Math.floor(idx);
      const hi = Math.min(n - 1, lo + 1);
      const frac = idx - lo;
      const val = lerp(this.historyValues[lo], this.historyValues[hi], frac);
      this.historyCurve[i] = clamp(val / this.historyMaxTps, 0, 1);
    }
  }

  private seedPools(regime: CameraRegime): void {
    if (regime === 'decode') {
      const jetCount = 460;
      const conduitCount = 210;
      const rejectCount = 52;
      let idx = 0;
      for (let i = 0; i < jetCount; i++, idx++) {
        const p = this.particles[idx];
        p.role = 'jet';
        p.active = true;
        p.t = this.rng();
        p.depth = Math.pow(this.rng(), 0.72);
        p.lane = (this.rng() - 0.5) * 2;
        p.speed = 0.52 + p.depth * 0.92 + this.rng() * 0.25;
        p.phase = this.rng() * Math.PI * 2;
      }
      for (let i = 0; i < conduitCount; i++, idx++) {
        const p = this.particles[idx];
        const r = i / conduitCount;
        p.role = r < 0.44 ? 'conduit-vram' : r < 0.78 ? 'conduit-ram' : 'conduit-ssd';
        p.active = true;
        p.t = this.rng();
        p.depth = 0.25 + this.rng() * 0.75;
        p.lane = (this.rng() - 0.5) * 2;
        p.speed =
          p.role === 'conduit-vram'
            ? 0.55 + this.rng() * 0.45
            : p.role === 'conduit-ram'
              ? 0.36 + this.rng() * 0.3
              : 0.2 + this.rng() * 0.18;
        p.phase = this.rng() * Math.PI * 2;
      }
      for (let i = 0; i < rejectCount; i++, idx++) {
        const p = this.particles[idx];
        p.role = 'reject';
        p.active = true;
        p.life = this.rng() * 0.42;
        p.maxLife = 0.3 + this.rng() * 0.22;
        p.lane = this.rng() < 0.5 ? -1 : 1;
        p.depth = 0.4 + this.rng() * 0.6;
        p.phase = this.rng() * Math.PI * 2;
      }
      for (; idx < MAX_INSTANCES; idx++) {
        this.particles[idx].active = this.particles[idx].role === 'burst' && this.ignitionElapsed >= 0;
      }
      return;
    }

    if (regime === 'prefill') {
      const count = 860;
      for (let i = 0; i < MAX_INSTANCES; i++) {
        const p = this.particles[i];
        p.role = 'prefill';
        p.active = i < count;
        p.t = this.rng();
        p.depth = Math.pow(this.rng(), 0.75);
        p.lane = (this.rng() - 0.5) * 2;
        p.speed = 0.36 + p.depth * 0.64 + this.rng() * 0.28;
        p.phase = this.rng() * Math.PI * 2;
      }
      return;
    }

    if (regime === 'starting') {
      const count = 480;
      for (let i = 0; i < MAX_INSTANCES; i++) {
        const p = this.particles[i];
        p.role = 'load';
        p.active = i < count;
        p.t = this.rng();
        p.depth = 0.22 + this.rng() * 0.78;
        // lane: 0 = VRAM, 1 = RAM, 2 = SSD
        p.lane = i % 3;
        p.speed = 0.22 + (2 - p.lane) * 0.14 + this.rng() * 0.18;
        p.phase = this.rng() * Math.PI * 2;
      }
      return;
    }

    for (let i = 0; i < MAX_INSTANCES; i++) {
      this.particles[i].active = false;
    }
  }

  private writeInstance(
    outIdx: number,
    x: number,
    y: number,
    len: number,
    thick: number,
    angle: number,
    depth: number,
    alpha: number,
    colorMix: number,
    heat: number,
    shape: number,
  ): void {
    const o = outIdx * INSTANCE_STRIDE;
    this.instanceBuffer[o] = x;
    this.instanceBuffer[o + 1] = y;
    this.instanceBuffer[o + 2] = len;
    this.instanceBuffer[o + 3] = thick;
    this.instanceBuffer[o + 4] = angle;
    this.instanceBuffer[o + 5] = depth;
    this.instanceBuffer[o + 6] = alpha;
    this.instanceBuffer[o + 7] = colorMix;
    this.instanceBuffer[o + 8] = heat;
    this.instanceBuffer[o + 9] = shape;
  }

  private updateDecode(dt: number): void {
    const gateX = this.getGateX();
    const gateY = 0.41;
    const velNorm = clamp(this.smoothDecodeTps / 115, 0.35, 2.35);
    const ign = this.ignitionElapsed >= 0 ? clamp(this.ignitionElapsed / IGNITION_DURATION_SEC, 0, 1) : 0;
    const ignBoost = ign > 0 ? 1 + Math.sin(ign * Math.PI) * 0.85 : 1;
    // Blocker 6: a 100% accettazione (0 scarti) -> ZERO anelli di bozza scartata!
    const rawReject = this.hasDraft ? Math.max(0, 1 - this.targetDraftAcceptance) : 0;
    const rejectRate = rawReject <= 0.0005 ? 0 : clamp(1 - this.smoothDraftAcceptance, 0.01, 0.65);

    let out = 0;

    for (let i = 0; i < MAX_INSTANCES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;

      if (p.role === 'jet') {
        // Blocker 6: decodeTps === null -> non animare il getto
        if (!this.hasDecodeTps) continue;
        p.t += dt * p.speed * 0.52 * velNorm * ignBoost;
        if (p.t >= 1) {
          p.t -= Math.floor(p.t);
          p.lane = (this.rng() - 0.5) * 2;
          p.phase = this.rng() * Math.PI * 2;
        }
        const u = p.t;
        const x = lerp(gateX, 1.03, u);

        const sqU = Math.sqrt(u);
        const halfSpread = 0.044 + 0.28 * sqU * (0.72 + 0.28 * (1 - p.depth));
        const turbFreq = 3.6 + p.depth * 2.2;
        const turbAmp = 0.022 * (0.35 + u * 0.95) * (0.65 + 0.35 * velNorm);
        const arg = u * turbFreq + this.timeSec * (2.4 + p.depth * 1.4) + p.phase;
        const wave = Math.sin(arg);
        const waveDeriv = Math.cos(arg) * turbFreq;

        const baseY = gateY + p.lane * halfSpread;
        const y = clamp(baseY + wave * turbAmp, 0.06, 0.72);

        const spreadDeriv = p.lane * 0.14 / Math.max(sqU, 0.14);
        const dyDu = spreadDeriv + waveDeriv * turbAmp;
        const dxDu = 1.03 - gateX;
        const angle = Math.atan2(dyDu * 0.42, dxDu);

        const len = (0.028 + p.depth * 0.058 + (1 - p.depth) * 0.032) * clamp(velNorm * 0.72, 0.55, 1.65);
        const thick = lerp(0.017, 0.0048, p.depth);
        const edgeFade = Math.min(1, u * 9) * Math.min(1, (1 - u) * 7.5);
        const centerBoost = 1 - Math.abs(p.lane) * 0.42;
        const alpha = clamp((0.26 + p.depth * 0.68) * edgeFade * centerBoost, 0, 1);

        const heat = clamp((1 - u) * 0.65 + p.depth * 0.42 + (ign > 0 ? 0.35 : 0), 0, 1);
        const colorMix = p.depth > 0.86 && u < 0.25 ? 3 : 0;

        this.writeInstance(out++, x, y, len, thick, angle, p.depth, alpha, colorMix, heat, 0);
        continue;
      }

      if (p.role === 'conduit-vram' || p.role === 'conduit-ram' || p.role === 'conduit-ssd') {
        if (!this.hasExperts) {
          if (!this.hasDecodeTps || p.role !== 'conduit-vram') continue;
        } else {
          // Blocker 6: se un singolo tier è null, non animare quel condotto
          if (p.role === 'conduit-vram' && !this.hasExpertVram) continue;
          if (p.role === 'conduit-ram' && !this.hasExpertRam) continue;
          if (p.role === 'conduit-ssd' && !this.hasExpertDisk) continue;
        }
        const tierSpeed =
          p.role === 'conduit-vram'
            ? 0.68 * velNorm
            : p.role === 'conduit-ram'
              ? 0.44 * velNorm
              : 0.26 * velNorm;
        p.t += dt * p.speed * tierSpeed;
        if (p.t >= 1) {
          p.t -= Math.floor(p.t);
          p.lane = (this.rng() - 0.5) * 2;
        }

        // Fix 6a: condotti alzati a 0.17 / 0.41 / 0.65 per restare del tutto sopra il grafico velocità inferiore
        const startY = !this.hasExperts
          ? gateY
          : p.role === 'conduit-vram'
            ? 0.17
            : p.role === 'conduit-ram'
              ? 0.41
              : 0.65;

        const spreadY = p.lane * (0.018 * (1 - p.t * 0.78));
        const p0x = -0.02;
        const p1x = gateX * 0.42;
        const p2x = gateX * 0.76;
        const p3x = gateX;

        const p0y = startY + spreadY;
        const p1y = startY + spreadY * 0.85;
        const p2y = lerp(startY, gateY, 0.72) + spreadY * 0.35;
        const p3y = gateY + spreadY * 0.15;

        const x = evalCubicBezier(p0x, p1x, p2x, p3x, p.t);
        const y = evalCubicBezier(p0y, p1y, p2y, p3y, p.t);
        const dx = evalCubicBezierDeriv(p0x, p1x, p2x, p3x, p.t);
        const dy = evalCubicBezierDeriv(p0y, p1y, p2y, p3y, p.t);
        const angle = Math.atan2(dy * 0.44, dx);

        const len =
          p.role === 'conduit-vram'
            ? 0.036 * clamp(velNorm * 0.7, 0.6, 1.35)
            : p.role === 'conduit-ram'
              ? 0.028 * clamp(velNorm * 0.65, 0.6, 1.2)
              : 0.022;
        const thick = lerp(0.011, 0.0044, p.depth);
        const fade = Math.min(1, p.t * 6) * Math.min(1, (1 - p.t) * 10 + 0.25);
        const weightGain =
          p.role === 'conduit-vram'
            ? this.expertWeights[0] * 1.9
            : p.role === 'conduit-ram'
              ? this.expertWeights[1] * 1.8
              : this.expertWeights[2] * 1.7;
        const alpha = clamp((0.28 + p.depth * 0.62) * fade * clamp(weightGain, 0.45, 1.15), 0, 0.95);
        const colorMix = p.role === 'conduit-vram' ? 0 : p.role === 'conduit-ram' ? 1 : 2;
        const heat = p.t > 0.78 ? (p.t - 0.78) * 3.4 : 0.25;

        this.writeInstance(out++, x, y, len, thick, angle, p.depth, alpha, colorMix, heat, 0);
        continue;
      }

      if (p.role === 'reject') {
        if (!this.hasDraft || rejectRate <= 0) continue;
        p.life += dt * (0.85 + rejectRate * 1.4);
        if (p.life >= p.maxLife) {
          p.life -= p.maxLife;
          p.lane = this.rng() < 0.5 ? -1 : 1;
          p.phase = this.rng() * Math.PI * 2;
        }
        const u = p.life / p.maxLife;
        const x = gateX + 0.006 + u * (0.075 + (p.phase % 0.05));
        const arc = Math.pow(u, 0.72) * (0.12 + p.depth * 0.12);
        const y = clamp(gateY + p.lane * arc, 0.06, 0.72);
        const alpha = clamp((1 - u) * (1 - u) * (0.45 + rejectRate * 1.2), 0, 0.92);
        const radius = 0.007 + u * 0.008;

        this.writeInstance(out++, x, y, radius * 2.1, radius * 2.1, 0, p.depth, alpha, 2, 0.3, 1);
        continue;
      }

      if (p.role === 'burst' && this.ignitionElapsed >= 0) {
        p.life += dt;
        if (p.life < p.maxLife) {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.vx *= 1 - dt * 1.4;
          p.vy *= 1 - dt * 2.1;
          const u = p.life / p.maxLife;
          const alpha = clamp((1 - u) * (1 - u) * 0.98, 0, 1);
          const angle = Math.atan2(p.vy * 0.44, Math.max(0.05, p.vx));
          this.writeInstance(
            out++,
            p.x,
            clamp(p.y, 0.04, 0.94),
            0.055 * (1 - u * 0.45),
            0.0075 * (1 - u * 0.3),
            angle,
            p.depth,
            alpha,
            u < 0.35 ? 3 : 0,
            1 - u * 0.5,
            0,
          );
        }
      }
    }

    this.instanceCount = out;
  }

  private updatePrefill(dt: number): void {
    if (!this.hasPrefillSignal) {
      this.instanceCount = 0;
      return;
    }
    const progress = clamp(this.smoothPrefillProgress, 0.04, 1);
    const frontX = 0.2 + progress * 0.6;
    const rateNorm = clamp(this.smoothPrefillTps / 1100, 0.5, 2.0);
    const pressure = Math.pow(progress, 1.35);

    let out = 0;

    for (let i = 0; i < MAX_INSTANCES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;

      const accel = 0.65 + p.t * p.t * (0.9 + pressure * 1.2);
      p.t += dt * p.speed * 0.46 * rateNorm * accel;
      if (p.t >= 1) {
        p.t -= Math.floor(p.t);
        p.lane = (this.rng() - 0.5) * 2;
        p.phase = this.rng() * Math.PI * 2;
      }

      const u = Math.pow(p.t, 0.72 - pressure * 0.16);
      const x = lerp(-0.02, frontX, u);

      const mouthHalf = 0.34;
      const throatHalf = lerp(0.09, 0.036, pressure);
      const envelope = lerp(mouthHalf, throatHalf, Math.pow(u, 0.85));

      const jitter =
        Math.sin(this.timeSec * (8 + pressure * 12) + p.phase + u * 9) *
        (0.008 + pressure * 0.014) *
        u;
      const y = clamp(0.41 + p.lane * envelope + jitter, 0.05, 0.76);

      // Orientamento verso il collo di compressione
      const dy = -p.lane * (mouthHalf - throatHalf) * 0.85 * Math.pow(Math.max(u, 0.03), -0.15);
      const angle = Math.atan2(dy * 0.4, Math.max(0.18, frontX));

      const len = lerp(0.026, 0.014, u) * (0.7 + p.depth * 0.75);
      const thick = lerp(0.0085, 0.0052, p.depth) * (1 + u * 0.45 * pressure);
      const densityGlow = 0.35 + u * 0.55 + pressure * 0.25;
      const alpha = clamp(densityGlow * (0.45 + p.depth * 0.55) * Math.min(1, u * 10), 0, 1);

      // Vicino alla compressione massima, i token si scaldano verso il bianco-oro d'innesco
      const isHotTip = u > 0.86 && pressure > 0.65;
      const colorMix = isHotTip ? 3 : 1;
      const heat = clamp(u * 0.65 + pressure * 0.45, 0, 1);

      this.writeInstance(out++, x, y, len, thick, angle, p.depth, alpha, colorMix, heat, 2);
    }

    this.instanceCount = out;
  }

  private updateStarting(dt: number): void {
    const coreX = 0.58;
    const coreY = 0.45;
    // Blocker 6: dati null non si animano (nessun flusso VRAM se gpu/vram è null, nessun flusso SSD se diskRead è null/0, nessun flusso RAM se ram assente)
    const hasVram = this.smoothVramFrac !== null;
    const hasRam = this.hasRamData;
    const hasDisk = this.hasDiskData;

    const vramWeight = this.smoothVramFrac ?? 0;
    const ramWeight = clamp(this.smoothRamFrac, 0.15, 1);
    const diskWeight = clamp(0.3 + this.smoothDiskNorm * 0.9, 0.25, 1.2);

    let out = 0;

    for (let i = 0; i < MAX_INSTANCES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;

      const bank = Math.round(p.lane); // 0 = VRAM, 1 = RAM, 2 = SSD
      if (bank === 0 && !hasVram) continue;
      if (bank === 1 && !hasRam) continue;
      if (bank === 2 && !hasDisk) continue;

      const bankRate = bank === 0 ? 0.55 + vramWeight * 0.6 : bank === 1 ? 0.45 + ramWeight * 0.5 : 0.38 + diskWeight * 0.75;
      p.t += dt * p.speed * bankRate;
      if (p.t >= 1) {
        p.t -= Math.floor(p.t);
        p.phase = this.rng() * Math.PI * 2;
      }

      const startY = bank === 0 ? 0.18 : bank === 1 ? 0.45 : 0.72;
      const spread = Math.sin(p.phase) * 0.032 * (1 - p.t * 0.6);

      // Dai banchi fisici di memoria (sinistra) al risonatore centrale (destra)
      if (p.t < 0.78) {
        const u = p.t / 0.78;
        const x = evalCubicBezier(0.06, 0.24, 0.42, coreX, u);
        const y = evalCubicBezier(startY + spread, startY + spread * 0.5, lerp(startY, coreY, 0.65), coreY + (bank - 1) * 0.05, u);
        const dx = evalCubicBezierDeriv(0.06, 0.24, 0.42, coreX, u);
        const dy = evalCubicBezierDeriv(startY + spread, startY + spread * 0.5, lerp(startY, coreY, 0.65), coreY + (bank - 1) * 0.05, u);
        const angle = Math.atan2(dy * 0.44, dx);
        const alpha = clamp((0.3 + p.depth * 0.65) * Math.min(1, u * 6), 0, 0.94);
        const colorMix = bank === 0 ? 0 : bank === 1 ? 1 : 2;
        this.writeInstance(out++, x, y, 0.028, 0.0068, angle, p.depth, alpha, colorMix, 0.35 + u * 0.45, 2);
      } else {
        // I pacchetti agganciano gli anelli del risonatore centrale del modello
        const u = (p.t - 0.78) / 0.22;
        const orbitAngle = p.phase + u * 1.45 + this.timeSec * (1.2 - bank * 0.25);
        const radiusX = 0.065 + bank * 0.034;
        const radiusY = radiusX * 1.72;
        const x = coreX + Math.cos(orbitAngle) * radiusX;
        const y = coreY + Math.sin(orbitAngle) * radiusY;
        const tangentAngle = orbitAngle + Math.PI * 0.5;
        const alpha = clamp((1 - u) * 0.95, 0, 0.95);
        const colorMix = bank === 0 ? 0 : bank === 1 ? 1 : 2;
        this.writeInstance(out++, x, clamp(y, 0.06, 0.92), 0.024, 0.0062, tangentAngle, p.depth, alpha, colorMix, 0.85, 0);
      }
    }

    this.instanceCount = out;
  }
}

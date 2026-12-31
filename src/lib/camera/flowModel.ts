/**
 * Dati del contratto -> valori animati del flusso. Nessun DOM: si prova con i test.
 * Regola: un dato null non produce alcun elemento.
 */
import type { RunState, TelemetryTick } from '../contract';

/** Un'onda di luce nel nastro di uscita vale questi token generati. */
export const TOKENS_PER_WAVE = 32;
/** Un'onda di luce nel nastro del prompt vale questi token letti. */
export const PROMPT_TOKENS_PER_WAVE = 256;
/** Il nastro di uscita racconta al massimo questi secondi di velocità. */
export const MAX_WINDOW_SEC = 40;

export const PROFILE_SAMPLES = 64;

export type FlowScene =
  | 'off' // nessun motore
  | 'loading'
  | 'ready' // motore pronto e a riposo
  | 'silent' // motore pronto che non comunica l'attività
  | 'prefill'
  | 'decode'
  | 'stopping'
  | 'failed';

export type TierId = 'vram' | 'ram' | 'ssd';
export const TIERS: readonly TierId[] = ['vram', 'ram', 'ssd'];

/* ------------------------------------------------------------------ */
/* Molla a smorzamento critico: soluzione esatta, identica a ogni fps  */
/* ------------------------------------------------------------------ */

export class Spring {
  value: number;
  target: number;
  velocity = 0;
  constructor(
    value = 0,
    private readonly omega = 7,
    /** sotto questa distanza dal traguardo la molla è arrivata: serve a spegnere il ciclo */
    private readonly eps = 1e-3,
  ) {
    this.value = value;
    this.target = value;
  }
  step(dt: number): void {
    const x = this.value - this.target;
    const c = this.velocity + this.omega * x;
    const e = Math.exp(-this.omega * dt);
    this.value = this.target + (x + c * dt) * e;
    this.velocity = (this.velocity - this.omega * c * dt) * e;
    if (Math.abs(this.value - this.target) < this.eps && Math.abs(this.velocity) < this.eps * 10) this.snap();
  }
  snap(): void {
    this.value = this.target;
    this.velocity = 0;
  }
  jump(v: number): void {
    this.target = v;
    this.snap();
  }
  get moving(): boolean {
    return this.value !== this.target || this.velocity !== 0;
  }
}

export const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const known = (v: number | null | undefined): v is number => v !== null && v !== undefined && Number.isFinite(v);

/* ------------------------------------------------------------------ */
/* Modello                                                              */
/* ------------------------------------------------------------------ */

export function sceneOf(run: RunState, tick: TelemetryTick | null): FlowScene {
  switch (run.state) {
    case 'idle':
      return 'off';
    case 'starting':
      return 'loading';
    case 'stopping':
      return 'stopping';
    case 'failed':
      return 'failed';
    case 'ready': {
      const a = tick?.inference?.activity ?? null;
      if (a === null) return 'silent';
      return a === 'idle' ? 'ready' : a;
    }
  }
}

export interface SpeedReading {
  secondsAgo: number;
  tps: number;
}

interface SpeedSample {
  t: number;
  tps: number;
}

export class FlowRibbonModel {
  scene: FlowScene = 'off';
  /** larghezze (quote 0..1) e presenza di ogni memoria */
  readonly share = [new Spring(), new Spring(), new Spring()];
  readonly present = [new Spring(), new Spring(), new Spring()];
  readonly bytes: [number, number, number] = [0, 0, 0];
  /** nastro unico e neutro: c'è un modello, ma il motore non dice in quali memorie sta */
  readonly single = new Spring();
  /** tono del nastro unico: 0 = a riposo, 1 = pieno (in funzione, anche se l'attività non è dichiarata) */
  readonly tone = new Spring();
  /** riflesso lento: dice «al lavoro» quando la misura non c'è, mai una velocità */
  readonly sheen = new Spring();
  readonly engine = new Spring();
  readonly fill = new Spring(0, 5);
  readonly ghost = new Spring();
  readonly live = new Spring();
  readonly error = new Spring(0, 9);
  /** 1 = colonna delle memorie presente, 0 = il motore scorre a sinistra */
  readonly split = new Spring(1, 6);
  readonly head = new Spring(0, 4.2);
  readonly tail = new Spring(0, 4.2);
  readonly promptOn = new Spring();
  readonly promptLeft = new Spring(1, 5);
  readonly discardOn = new Spring();
  readonly discardShare = new Spring();
  readonly tps = new Spring(0, 5, 0.05);
  readonly promptTps = new Spring(0, 5, 0.05);
  readonly peak = new Spring(1, 4, 0.05);
  /** fase in onde: avanza con i token veri, non con i fotogrammi */
  wave = 0;
  promptWave = 0;
  /** fase del riflesso lento, in passaggi */
  pulse = 0;
  windowSec = 1.5;
  progressKnown = false;
  readKnown = false;
  readonly profile = new Float32Array(PROFILE_SAMPLES);
  private readonly raw = new Float32Array(PROFILE_SAMPLES);

  private samples: SpeedSample[] = [];
  private clock = 0;
  private lastTickClock = 0;
  private lastTickTime = 0;
  private started = false;

  private springs(): Spring[] {
    return [
      ...this.share, ...this.present, this.single, this.tone, this.sheen, this.engine, this.fill, this.ghost, this.live, this.error,
      this.split, this.head, this.tail, this.promptOn, this.promptLeft, this.discardOn, this.discardShare,
      this.tps, this.promptTps, this.peak,
    ];
  }
  private readonly all = this.springs();

  ingest(run: RunState, tick: TelemetryTick | null, history: readonly TelemetryTick[]): void {
    const prev = this.scene;
    const scene = sceneOf(run, tick);
    this.scene = scene;
    const entering = prev !== scene;

    // Memorie: contano solo i byte che il motore dichiara.
    const ex = scene === 'off' || scene === 'failed' ? null : (tick?.experts ?? null);
    const raw = [ex?.vramBytes ?? null, ex?.ramBytes ?? null, ex?.diskBytes ?? null];
    const total = raw.reduce<number>((a, b) => a + (known(b) && b > 0 ? b : 0), 0);
    const hasTiers = total > 0;
    // In errore i nastri restano dove si sono fermati: è l'ultimo dato vero ricevuto.
    const freeze = scene === 'failed' && (prev === 'loading' || prev === 'failed');
    if (!freeze) {
      raw.forEach((b, i) => {
        const on = known(b) && b > 0;
        if (on) {
          this.bytes[i] = b;
          if (this.present[i].value < 0.01) this.share[i].jump(b / total);
          this.share[i].target = b / total;
        }
        this.present[i].target = on ? 1 : 0;
      });
      // In arresto la telemetria può mancare: non per questo un modello con quote diventa «senza quote».
      const keep = scene === 'stopping' && this.started && prev !== 'off';
      if (hasTiers || scene === 'off' || scene === 'failed') this.single.target = 0;
      else if (!keep) this.single.target = 1;
      this.split.target = scene === 'failed' ? 0 : 1;
      if (entering && prev === 'off') this.split.snap();
    }

    this.engine.target = scene === 'off' ? 0 : scene === 'stopping' ? 0.4 : 1;
    this.error.target = scene === 'failed' ? 1 : 0;
    this.live.target = scene === 'decode' || scene === 'prefill' || scene === 'loading' ? 1 : 0;
    this.tone.target = this.live.target === 1 || scene === 'silent' ? 1 : 0;

    if (scene === 'loading' && run.state === 'starting') {
      if (entering) this.fill.jump(0);
      this.progressKnown = known(run.progress);
      this.fill.target = known(run.progress) ? clamp(run.progress, 0, 1) : 0;
      this.ghost.target = 1;
    } else if (scene === 'failed') {
      this.fill.target = freeze ? this.fill.value : 0;
      this.ghost.target = freeze ? 1 : 0;
    } else {
      this.progressKnown = false;
      this.fill.target = scene === 'off' ? 0 : 1;
      this.ghost.target = 0;
    }

    // Lettura del prompt: la parte che manca entra nel motore.
    const inf = tick?.inference ?? null;
    const reading = scene === 'prefill';
    if (reading) {
      this.readKnown = known(inf?.prefillProgress);
      const left = known(inf?.prefillProgress) ? 1 - clamp(inf.prefillProgress, 0, 1) : 1;
      if (this.promptOn.value < 0.02) this.promptLeft.jump(left);
      this.promptLeft.target = left;
      this.promptTps.target = known(inf?.prefillTps) ? inf.prefillTps : 0;
    } else {
      this.promptTps.target = 0;
      if (scene === 'decode') this.promptLeft.target = 0;
    }
    this.promptOn.target = reading ? 1 : 0;

    // Generazione: senza velocità non c'è nastro da disegnare.
    const writing = scene === 'decode' && known(inf?.decodeTps) && inf.decodeTps > 0;
    if (writing) {
      if (this.tps.value < 0.01) this.tps.jump(inf!.decodeTps!);
      this.tps.target = inf!.decodeTps!;
      if (this.tail.target === 1) {
        this.head.jump(0);
        this.tail.jump(0);
      }
      this.head.target = 1;
    } else {
      this.tps.target = 0;
      if (this.head.target === 1) this.tail.target = 1; // il flusso esce e si svuota
    }
    const acc = inf?.draftAcceptance;
    const hasDraft = writing && known(acc);
    if (hasDraft) {
      if (this.discardOn.value < 0.01) this.discardShare.jump(1 - clamp(acc, 0, 1));
      this.discardShare.target = 1 - clamp(acc, 0, 1);
    }
    this.discardOn.target = hasDraft ? 1 : 0;

    // Attività dichiarata senza la sua velocità: il nastro unico lo dice con il riflesso, non con le onde.
    const unmeasured = (reading && this.promptTps.target <= 0) || (scene === 'decode' && !writing);
    const waiting = scene === 'loading' && !this.progressKnown;
    this.sheen.target = waiting || (unmeasured && this.single.target === 1) ? 1 : 0;

    if (writing) this.readHistory(history, tick!);
    if (!this.started) {
      this.started = true;
      this.settle();
    }
  }

  /** Tiene solo la generazione in corso: il nastro non mescola richieste diverse. */
  private readHistory(history: readonly TelemetryTick[], tick: TelemetryTick): void {
    const list = history.length && history[history.length - 1].at === tick.at ? history : [...history, tick];
    const out: SpeedSample[] = [];
    for (let i = list.length - 1; i >= 0; i--) {
      const h = list[i];
      const v = h.inference?.decodeTps;
      const t = Date.parse(h.at) / 1000;
      if (h.inference?.activity !== 'decode' || !known(v) || !Number.isFinite(t)) break;
      if (out.length && out[out.length - 1].t - t > 3) break;
      out.push({ t, tps: v });
      if (out[0].t - t > MAX_WINDOW_SEC + 2) break;
    }
    if (!out.length) return;
    this.samples = out; // dal più recente al più vecchio
    if (out[0].t !== this.lastTickTime) {
      this.lastTickTime = out[0].t;
      this.lastTickClock = this.clock;
    }
    let peak = 0;
    for (const s of out) peak = Math.max(peak, s.tps);
    if (this.head.value < 0.02) this.peak.jump(peak);
    this.peak.target = Math.max(peak, 0.001);
  }

  private speedAt(t: number): number {
    const s = this.samples;
    if (!s.length) return 0;
    if (t >= s[0].t) return s[0].tps;
    for (let i = 1; i < s.length; i++) {
      if (t >= s[i].t) {
        const a = s[i];
        const b = s[i - 1];
        const k = (t - a.t) / Math.max(1e-6, b.t - a.t);
        const e = k * k * (3 - 2 * k);
        return mix(a.tps, b.tps, e);
      }
    }
    return s[s.length - 1].tps;
  }

  step(dt: number): void {
    this.clock += dt;
    for (const s of this.all) s.step(dt);
    this.wave += (this.tps.value / TOKENS_PER_WAVE) * dt;
    this.promptWave += (this.promptTps.value / PROMPT_TOKENS_PER_WAVE) * dt;
    if (this.sheen.value > 0) this.pulse += dt * 0.32;
    // mentre il flusso si svuota la seta scorre via con lui, invece di restare ferma
    if (this.tail.target === 1) this.wave += Math.max(0, this.tail.velocity) * 4.5 * dt;
    if (this.tail.target === 1 && !this.tail.moving) {
      this.head.jump(0);
      this.tail.jump(0);
    }
    this.sampleProfile(this.lastTickTime + Math.min(1, this.clock - this.lastTickClock) - 0.5);
  }

  settle(): void {
    for (const s of this.all) s.snap();
    if (this.tail.value === 1) {
      this.head.jump(0);
      this.tail.jump(0);
    }
    this.sampleProfile(this.lastTickTime);
  }

  private sampleProfile(now: number): void {
    const s = this.samples;
    if (!s.length) return;
    const age = Math.max(0, now - s[s.length - 1].t);
    this.windowSec = clamp(age, 1.5, MAX_WINDOW_SEC);
    const peak = Math.max(0.001, this.peak.value);
    for (let i = 0; i < PROFILE_SAMPLES; i++) {
      this.raw[i] = this.speedAt(now - (i / (PROFILE_SAMPLES - 1)) * this.windowSec) / peak;
    }
    // Media mobile binomiale (circa 3 s su 40): toglie gli spigoli del campionamento a 2 Hz, non i cali veri.
    for (let pass = 0; pass < 3; pass++) {
      let prev = this.raw[0];
      for (let i = 0; i < PROFILE_SAMPLES; i++) {
        const cur = this.raw[i];
        const next = this.raw[Math.min(PROFILE_SAMPLES - 1, i + 1)];
        this.raw[i] = (prev + 2 * cur + next) / 4;
        prev = cur;
      }
    }
    this.profile.set(this.raw);
  }

  /**
   * Campione ricevuto più vicino alla frazione k della finestra (0 = ultimo campione, 1 = il più vecchio in vista).
   * Null se non c'è nulla da leggere; mai più indietro del primo campione ricevuto.
   */
  readAt(k: number): SpeedReading | null {
    const s = this.samples;
    if (!s.length) return null;
    const oldest = this.lastTickTime - s[s.length - 1].t;
    const wanted = this.lastTickTime - clamp(k, 0, 1) * Math.min(this.windowSec, oldest);
    // il campione ricevuto più vicino, mai un valore ricostruito fra due campioni
    let best = s[0];
    for (const x of s) if (Math.abs(x.t - wanted) < Math.abs(best.t - wanted)) best = x;
    return { secondsAgo: this.lastTickTime - best.t, tps: best.tps };
  }

  /** Minimo, massimo e media dei campioni in vista. */
  summary(): { min: number; max: number; mean: number; seconds: number } | null {
    const seen = this.samples.filter((x) => this.lastTickTime - x.t <= MAX_WINDOW_SEC);
    if (!seen.length) return null;
    const v = seen.map((x) => x.tps);
    return {
      min: Math.min(...v),
      max: Math.max(...v),
      mean: v.reduce((a, b) => a + b, 0) / v.length,
      seconds: seen[0].t - seen[seen.length - 1].t,
    };
  }

  /** Vero finché c'è qualcosa in movimento: a riposo il ciclo si spegne. */
  get moving(): boolean {
    if (this.tps.value > 0.01 || this.promptTps.value > 0.01) return true;
    if (this.sheen.target === 1) return true;
    return this.all.some((s) => s.moving);
  }
}

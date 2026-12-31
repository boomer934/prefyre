/**
 * Corrente: il flusso del Monitoraggio disegnato come nastri.
 *
 *  - flowModel      dati del contratto -> valori animati
 *  - flowGeometry   valori animati -> strisce e ancoraggi delle etichette
 *  - flowPainters   WebGL2 e ripiego Canvas 2D
 *  - flowRibbon     ciclo di vita: quando disegnare, quando fermarsi
 */
import type { RunState, TelemetryTick } from '../contract';
import { buildGeometry, createScene, type FlowLayout, type Insets } from './flowGeometry';
import { FlowRibbonModel } from './flowModel';
import { CanvasPainter, WebGlPainter, type FlowPalette, type Painter } from './flowPainters';

const MAX_FPS = 60;
const MAX_DPR = 2;

/* ------------------------------------------------------------------ */
/* Ciclo di vita                                                        */
/* ------------------------------------------------------------------ */

export interface FlowRibbonOptions {
  palette: FlowPalette;
  insets?: Insets;
  /** versione piccola per la barra laterale: niente colonna delle etichette */
  compact?: boolean;
  backend?: 'auto' | 'canvas2d';
  /** chiamata solo quando le posizioni cambiano davvero */
  onLayout?: (l: FlowLayout) => void;
  onBackend?: (b: 'webgl2' | 'canvas2d' | 'lost') => void;
}

export class FlowRibbon {
  readonly model = new FlowRibbonModel();
  private readonly scene = createScene();
  private painter: Painter;
  private palette: FlowPalette;
  private insets: Insets;
  private readonly compact: boolean;
  private raf = 0;
  private last = 0;
  private hidden = false;
  private reduced = false;
  private lost = false;
  private w = 0;
  private h = 0;
  private layoutKey = '';
  /** facoltativa: riceve i millisecondi di CPU di ogni fotogramma */
  onFrame: ((cpuMs: number) => void) | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private readonly opt: FlowRibbonOptions,
  ) {
    this.palette = opt.palette;
    this.compact = opt.compact ?? false;
    this.insets = opt.insets ?? { top: 0, bottom: 0, left: this.compact ? 0 : 140 };
    this.painter = this.createPainter();
    this.painter.setPalette(this.palette);
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    opt.onBackend?.(this.painter.backend);
  }

  get backend(): 'webgl2' | 'canvas2d' {
    return this.painter.backend;
  }
  get running(): boolean {
    return this.raf !== 0;
  }
  get glContext(): WebGL2RenderingContext | null {
    return this.painter instanceof WebGlPainter ? this.painter.gl : null;
  }

  private createPainter(): Painter {
    if (this.opt.backend !== 'canvas2d') {
      const gl = WebGlPainter.create(this.canvas);
      if (gl) return gl;
    }
    let ctx = this.canvas.getContext('2d');
    if (!ctx) {
      // un canvas che ha già avuto un contesto WebGL non può passare al 2D: va sostituito
      const fresh = this.canvas.cloneNode(false) as HTMLCanvasElement;
      this.canvas.replaceWith(fresh);
      this.canvas = fresh;
      ctx = fresh.getContext('2d');
    }
    if (!ctx) throw new Error('Nessun contesto grafico disponibile');
    return new CanvasPainter(this.canvas, ctx);
  }

  private readonly onLost = (e: Event): void => {
    e.preventDefault();
    this.lost = true;
    this.stop();
    this.opt.onBackend?.('lost');
  };
  private readonly onRestored = (): void => {
    this.lost = false;
    if (this.painter instanceof WebGlPainter) this.painter.init();
    this.opt.onBackend?.(this.painter.backend);
    this.wake();
  };

  resize(w: number, h: number, dpr: number): void {
    if (w <= 0 || h <= 0) return;
    this.w = w;
    this.h = h;
    this.painter.resize(w, h, Math.min(MAX_DPR, Math.max(1, dpr)));
    this.draw();
  }
  setInsets(i: Insets): void {
    this.insets = i;
    this.draw();
  }
  setPalette(p: FlowPalette): void {
    this.palette = p;
    this.painter.setPalette(p);
    this.draw();
  }
  setData(run: RunState, tick: TelemetryTick | null, history: readonly TelemetryTick[]): void {
    const before = this.model.scene + this.model.bytes.join();
    this.model.ingest(run, tick, history);
    // un campione uguale al precedente non deve risvegliare la GPU
    if (this.model.moving || before !== this.model.scene + this.model.bytes.join()) this.wake();
  }
  setReducedMotion(on: boolean): void {
    this.reduced = on;
    this.wake();
  }
  setHidden(on: boolean): void {
    this.hidden = on;
    this.wake();
  }

  private wake(): void {
    if (this.hidden || this.lost) {
      this.stop();
      return;
    }
    if (this.reduced) {
      this.stop();
      this.model.settle();
      this.draw();
      return;
    }
    if (!this.raf) {
      this.last = 0;
      this.raf = requestAnimationFrame(this.frame);
    }
  }
  private stop(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private readonly frame = (now: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    if (this.last && now - this.last < 1000 / MAX_FPS - 2) return; // schermi oltre 60 Hz
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 1 / MAX_FPS;
    this.last = now;
    const t0 = this.onFrame ? performance.now() : 0;
    this.model.step(dt);
    this.draw();
    if (this.onFrame) this.onFrame(performance.now() - t0);
    if (!this.model.moving) this.stop();
  };

  private draw(): void {
    if (this.w <= 0 || this.lost || this.hidden) return;
    buildGeometry(this.model, this.w, this.h, this.insets, this.compact, this.scene);
    this.painter.paint(this.model, this.scene);
    if (this.opt.onLayout) {
      const l = this.scene.layout;
      const r = (n: number): string => n.toFixed(1);
      const key = [
        l.scene, ...l.lanes.map((a) => `${a.id}${r(a.y)}${a.alpha.toFixed(2)}${a.bytes}${a.share.toFixed(3)}`),
        r(l.engine.x), r(l.engine.y), l.engine.alpha.toFixed(2), l.stream.alpha.toFixed(2), l.stream.windowSec.toFixed(0),
        r(l.prompt.x1), l.prompt.alpha.toFixed(2), r(l.discard.x), r(l.discard.y), l.discard.alpha.toFixed(2),
      ].join('|');
      if (key !== this.layoutKey) {
        this.layoutKey = key;
        this.opt.onLayout(l);
      }
    }
  }

  dispose(): void {
    this.stop();
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    this.painter.dispose();
  }
}

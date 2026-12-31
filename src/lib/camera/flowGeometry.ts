/** Valori animati -> strisce di triangoli in pixel CSS, più i punti a cui agganciare le etichette HTML. */
import { PROFILE_SAMPLES, TIERS, clamp, mix, smooth, type FlowRibbonModel, type FlowScene, type TierId } from './flowModel';

export const SEGMENTS = 96;
export const FLOATS_PER_VERTEX = 6; // x, y, s, d, hw, u
/** Margine sinistro dei testi e del nastro unico, che porta l'etichetta sopra di sé. */
export const EDGE_X = 28;
export const MAX_STRIPS = 8; // tre memorie, nastro unico, scarto, prompt, uscita, motore

export interface Insets {
  top: number;
  bottom: number;
  /** colonna delle etichette a sinistra */
  left: number;
}

export interface LaneAnchor {
  id: TierId | 'model';
  x: number;
  /** centro del nastro; per il nastro unico il suo bordo superiore */
  y: number;
  alpha: number;
  bytes: number;
  share: number;
}

/** Punti a cui agganciare le etichette HTML, in pixel CSS. */
export interface FlowLayout {
  scene: FlowScene;
  lanes: LaneAnchor[];
  engine: { x: number; y: number; height: number; alpha: number };
  stream: { x0: number; x1: number; y: number; alpha: number; windowSec: number };
  prompt: { x0: number; x1: number; y: number; height: number; alpha: number };
  discard: { x: number; y: number; alpha: number };
}

/* ------------------------------------------------------------------ */
/* Geometria                                                            */
/* ------------------------------------------------------------------ */

export type StripKind = 0 | 1 | 2 | 3 | 4; // memoria, uscita, scarto, prompt, motore

export interface Strip {
  kind: StripKind;
  first: number;
  count: number;
  length: number;
  color: number; // indice tavolozza: 0..2 memorie, 3 token, 4 scarto, 5 motore
  alpha: number;
}

export interface Scene {
  vertices: Float32Array;
  strips: Strip[];
  layout: FlowLayout;
  cuts: [number, number];
  tierMix: number;
  blendPx: number;
  /** lunghezza in pixel del prompt ancora da leggere */
  read: number;
}

export function createScene(): Scene {
  return {
    vertices: new Float32Array(MAX_STRIPS * (SEGMENTS + 1) * 2 * FLOATS_PER_VERTEX),
    strips: [],
    layout: {
      scene: 'off',
      lanes: [],
      engine: { x: 0, y: 0, height: 0, alpha: 0 },
      stream: { x0: 0, x1: 0, y: 0, alpha: 0, windowSec: 0 },
      prompt: { x0: 0, x1: 0, y: 0, height: 0, alpha: 0 },
      discard: { x: 0, y: 0, alpha: 0 },
    },
    cuts: [0, 0],
    tierMix: 0,
    blendPx: 1,
    read: 0,
  };
}

/** Curva dei collegamenti Sankey: tangenti orizzontali ai due capi (da d3-shape linkHorizontal). */
function linkPoint(x0: number, y0: number, x1: number, y1: number, t: number, out: Float64Array): void {
  const m = (x0 + x1) / 2;
  const u = 1 - t;
  out[0] = u * u * u * x0 + 3 * u * u * t * m + 3 * u * t * t * m + t * t * t * x1;
  out[1] = u * u * (u + 3 * t) * y0 + t * t * (t + 3 * u) * y1;
  const dx = 3 * u * u * (m - x0) + 3 * t * t * (x1 - m);
  const dy = 6 * u * t * (y1 - y0);
  const l = Math.hypot(dx, dy) || 1;
  out[2] = -dy / l;
  out[3] = dx / l;
}

/**
 * Posizione lungo l'uscita (0 = «adesso», 1 = bordo destro) -> frazione della finestra di tempo.
 * Parte piano, così non resta uno spigolo dove finisce la gola; ai due estremi è esatta.
 * La usano sia il disegno sia la lettura col puntatore: quello che si legge è quello che si vede.
 */
export function streamFraction(z: number): number {
  const k = clamp(z, 0, 1);
  return (k * k * (1 + STREAM_EASE)) / (k + STREAM_EASE);
}
const STREAM_EASE = 0.05;

const pt = new Float64Array(4);

export function buildGeometry(m: FlowRibbonModel, w: number, h: number, inset: Insets, compact: boolean, scene: Scene): void {
  const v = scene.vertices;
  let o = 0;
  scene.strips.length = 0;
  const L = scene.layout;
  L.scene = m.scene;
  L.lanes.length = 0;

  const top = inset.top;
  const room = Math.max(8, h - inset.top - inset.bottom);
  const cy = top + room * (compact ? 0.5 : 0.48);
  const stack = room * (compact ? 0.5 : 0.34);
  const maxHalf = room * (compact ? 0.42 : 0.25);
  const xStart = inset.left;
  const xEngine = Math.round(mix(compact ? 6 : 28, w * (compact ? 0.4 : 0.47), m.split.value));
  const pad = 1.5; // spazio per il bordo sfumato di un pixel

  const push = (x: number, y: number, s: number, d: number, hw: number, u: number): void => {
    v[o++] = x;
    v[o++] = y;
    v[o++] = s;
    v[o++] = d;
    v[o++] = hw;
    v[o++] = u;
  };
  const begin = (): number => o / FLOATS_PER_VERTEX;
  const end = (kind: StripKind, first: number, length: number, color: number, alpha: number): void => {
    scene.strips.push({ kind, first, count: o / FLOATS_PER_VERTEX - first, length, color, alpha });
  };

  // --- quote delle memorie -------------------------------------------------
  const weight = [0, 1, 2].map((i) => m.share[i].value * m.present[i].value);
  const sum = weight[0] + weight[1] + weight[2];
  const presence = m.present.reduce((a, s) => a + s.value, 0);
  const engineAlpha = m.engine.value;
  const rest = mix(0.62, 1, Math.max(m.live.value, m.error.value));

  let yCursor = cy - stack / 2;
  let slot = 0;
  const cuts: number[] = [];
  const slotH = room / Math.max(1, presence);
  for (let i = 0; i < 3; i++) {
    const p = m.present[i].value;
    const width = sum > 0 ? (weight[i] / sum) * stack : 0;
    if (p > 0.004) {
      const laneY = top + slotH * (slot + p / 2);
      const y1 = yCursor + width / 2;
      const gap = compact ? 0.5 : 1.25; // filo di separazione fra memorie affiancate
      const hw = Math.max(0.75, width / 2 - gap);
      const first = begin();
      let s = 0;
      let px = xStart;
      let py = laneY;
      const reach = xEngine - xStart;
      for (let k = 0; k <= SEGMENTS; k++) {
        const t = k / SEGMENTS;
        linkPoint(xStart, laneY, xEngine, y1, t, pt);
        s += Math.hypot(pt[0] - px, pt[1] - py);
        px = pt[0];
        py = pt[1];
        for (const side of [-1, 1]) {
          const d = side * (hw + pad);
          push(px + pt[2] * d, py + pt[3] * d, s, d, hw, (px - xStart) / reach);
        }
      }
      end(0, first, s, i, p * engineAlpha * rest);
      L.lanes.push({ id: TIERS[i], x: xStart, y: laneY, alpha: p * engineAlpha, bytes: m.bytes[i], share: m.share[i].value });
      slot += p;
    }
    yCursor += width;
    if (i < 2) cuts.push(sum > 0 ? (yCursor - (cy - stack / 2)) / stack : 0);
  }
  scene.cuts[0] = cuts[0];
  scene.cuts[1] = cuts[1];
  scene.tierMix = clamp(presence, 0, 1);

  if (m.single.value > 0.004) {
    const first = begin();
    // tutto il modello è un nastro solo: largo quanto le quote messe insieme, e quanto l'uscita che ne nasce
    const hw = stack / 2;
    const x0 = compact ? xStart : EDGE_X;
    for (let k = 0; k <= SEGMENTS; k++) {
      const x = mix(x0, xEngine, k / SEGMENTS);
      for (const side of [-1, 1]) push(x, cy + side * (hw + pad), x - x0, side * (hw + pad), hw, k / SEGMENTS);
    }
    end(0, first, xEngine - x0, 3, m.single.value * engineAlpha * mix(0.4, 1, Math.max(m.tone.value, m.error.value)));
    L.lanes.push({ id: 'model', x: x0, y: cy - hw, alpha: m.single.value * engineAlpha, bytes: 0, share: 1 });
  }

  // --- bozza scartata: si stacca da sotto il flusso e si dissolve ------------
  const streamSpan = w - xEngine;
  const shown = m.head.value * (1 - m.tail.value);
  L.discard.alpha = 0;
  const discAlpha = m.discardOn.value * smooth(0.25, 0.8, shown);
  if (discAlpha > 0.004 && m.discardShare.value > 0.001) {
    const hw = Math.max(1, (m.discardShare.value * stack) / 2);
    const x0 = xEngine + streamSpan * 0.05;
    const x1 = xEngine + streamSpan * (compact ? 0.5 : 0.36);
    const y0 = cy + stack / 2 - hw - 2;
    const y1 = compact ? cy + room * 0.42 : top + room - hw - 4;
    const first = begin();
    let s = 0;
    let px = x0;
    let py = y0;
    for (let k = 0; k <= SEGMENTS; k++) {
      linkPoint(x0, y0, x1, y1, k / SEGMENTS, pt);
      s += Math.hypot(pt[0] - px, pt[1] - py);
      px = pt[0];
      py = pt[1];
      for (const side of [-1, 1]) {
        const d = side * (hw + pad);
        push(px + pt[2] * d, py + pt[3] * d, s, d, hw, k / SEGMENTS);
      }
    }
    end(2, first, s, 4, discAlpha);
    L.discard.x = x1 + 10;
    L.discard.y = y1;
    L.discard.alpha = discAlpha;
  }

  // --- prompt ancora da leggere: entra nel motore da destra ------------------
  L.prompt.alpha = 0;
  if (m.promptOn.value > 0.004 && m.promptLeft.value > 0.002) {
    const hw = stack * 0.3;
    const x0 = xEngine;
    const full = w - x0 - (compact ? 4 : 28);
    const len = full;
    scene.read = full * m.promptLeft.value;
    const first = begin();
    for (let k = 0; k <= SEGMENTS; k++) {
      const s = (len * k) / SEGMENTS;
      for (const side of [-1, 1]) push(x0 + s, cy + side * (hw + pad), s, side * (hw + pad), hw, k / SEGMENTS);
    }
    end(3, first, len, 3, m.promptOn.value);
    L.prompt.x0 = x0;
    L.prompt.x1 = x0 + scene.read;
    L.prompt.y = cy;
    L.prompt.height = hw * 2;
    L.prompt.alpha = m.promptOn.value;
  }

  // --- testo generato: la larghezza è la velocità, da adesso al passato ------
  const throat = Math.max(8, streamSpan * 0.2);
  scene.blendPx = streamSpan * 0.42;
  L.stream.alpha = 0;
  if (m.head.value > 0.002) {
    const x0 = xEngine + streamSpan * m.tail.value;
    const x1 = xEngine + streamSpan * m.head.value * 1.02;
    const hIn = stack / 2;
    const first = begin();
    const span = Math.max(1, x1 - x0);
    for (let k = 0; k <= SEGMENTS; k++) {
      const x = x0 + (span * k) / SEGMENTS;
      const s = x - xEngine;
      const q = streamFraction((s - throat) / Math.max(1, streamSpan - throat)) * (PROFILE_SAMPLES - 1);
      const i = Math.min(PROFILE_SAMPLES - 2, Math.floor(q));
      const p = mix(m.profile[i], m.profile[i + 1], q - i);
      let hw = mix(hIn, p * maxHalf, smooth(0, throat, s));
      // capi arrotondati mentre il flusso entra o esce
      const capR = 46;
      if (m.head.value < 1) hw *= Math.sqrt(1 - (1 - clamp((x1 - x) / capR, 0, 1)) ** 2);
      if (m.tail.value > 0) hw *= Math.sqrt(1 - (1 - clamp((x - x0) / capR, 0, 1)) ** 2);
      for (const side of [-1, 1]) push(x, cy + side * (hw + pad), s, side * (hw + pad), hw, s / streamSpan);
    }
    end(1, first, streamSpan, 3, 1);
    L.stream.alpha = smooth(0.6, 1, shown);
  }
  L.stream.x0 = xEngine + throat;
  L.stream.x1 = w;
  L.stream.y = cy;
  L.stream.windowSec = m.windowSec;

  // --- motore: il cursore che scrive ----------------------------------------
  if (engineAlpha > 0.004) {
    const hh = stack / 2 + (compact ? 3 : 11);
    const hw = compact ? 1 : 1.5;
    const first = begin();
    for (const y of [-hh - pad, hh + pad]) {
      for (const side of [-1, 1]) push(xEngine + side * (hw + pad), cy + y, y + hh, side * (hw + pad), hw, 0);
    }
    end(4, first, hh * 2, 5, engineAlpha);
    L.engine.height = hh * 2;
  }
  L.engine.x = xEngine;
  L.engine.y = cy;
  L.engine.alpha = engineAlpha;
}

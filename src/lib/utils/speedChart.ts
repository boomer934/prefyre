import type { TelemetryTick } from '../contract';

export interface SpeedPoint {
  index: number;
  at: string;
  tps: number;
  /** 0..1 posizione X normalizzata */
  xNorm: number;
  /** 0..1 posizione Y normalizzata nella scala adattata (0 = fondo, 1 = cima) */
  yNorm: number;
}

export interface AdaptiveSpeedSeries {
  points: SpeedPoint[];
  minScale: number;
  maxScale: number;
  avgTps: number;
  avgYNorm: number;
  minVal: number;
  maxVal: number;
}

/**
 * Calcola una scala verticale adattata e leggibile per lo storico velocità,
 * evitando che variazioni reali (es. 142–158 tok/s) appaiano come una linea piatta.
 */
export function buildAdaptiveSpeedSeries(history: readonly TelemetryTick[], maxPoints = 64): AdaptiveSpeedSeries | null {
  const raw: Array<{ at: string; tps: number }> = [];
  for (const tk of history) {
    const v = tk.inference?.decodeTps;
    if (v !== null && v !== undefined && Number.isFinite(v)) {
      raw.push({ at: tk.at, tps: v });
    }
  }
  const sliced = raw.slice(-maxPoints);
  if (sliced.length === 0) return null;

  let minVal = Infinity;
  let maxVal = -Infinity;
  let sum = 0;
  for (const p of sliced) {
    if (p.tps < minVal) minVal = p.tps;
    if (p.tps > maxVal) maxVal = p.tps;
    sum += p.tps;
  }
  const avgTps = sum / sliced.length;

  const spread = maxVal - minVal;
  // Margine minimo di leggibilità: almeno 12 tok/s oppure 25% dello spread
  const minSpan = Math.max(12, spread * 1.45, avgTps * 0.08);
  const center = (minVal + maxVal) / 2;

  let minScale = Math.max(0, center - minSpan / 2);
  let maxScale = minScale + minSpan;

  // Arrotonda gli estremi a multipli puliti (2 o 5 tok/s)
  const step = minSpan > 60 ? 10 : minSpan > 25 ? 5 : 2;
  minScale = Math.max(0, Math.floor(minScale / step) * step);
  maxScale = Math.ceil(maxScale / step) * step;
  if (maxScale - minScale < step) {
    maxScale = minScale + step;
  }

  const span = maxScale - minScale;
  const n = sliced.length;
  const points: SpeedPoint[] = sliced.map((item, idx) => ({
    index: idx,
    at: item.at,
    tps: item.tps,
    xNorm: n === 1 ? 0.5 : idx / (n - 1),
    yNorm: Math.max(0, Math.min(1, (item.tps - minScale) / span)),
  }));

  const avgYNorm = Math.max(0, Math.min(1, (avgTps - minScale) / span));

  return {
    points,
    minScale,
    maxScale,
    avgTps,
    avgYNorm,
    minVal,
    maxVal,
  };
}

export function findNearestSpeedPoint(series: AdaptiveSpeedSeries, xNorm: number): SpeedPoint | null {
  if (series.points.length === 0) return null;
  const clamped = Math.max(0, Math.min(1, xNorm));
  const idx = Math.round(clamped * (series.points.length - 1));
  return series.points[Math.max(0, Math.min(series.points.length - 1, idx))] ?? null;
}

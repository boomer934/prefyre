import type { BenchResult } from '../contract';

export interface ModelBenchSummary {
  modelId: string;
  runsCount: number;
  bestDecodeTps: number | null;
  bestPrefillTps: number | null;
  bestTtftMs: number | null;
  latestAt: string;
  latestEngineVersion: string | null;
  peakTempC: number | null;
  peakVramBytes: number | null;
  /** campi del riepilogo il cui valore viene da un dato calcolato dall'app */
  derived: string[];
}

export interface RunComparisonDelta {
  base: BenchResult;
  candidate: BenchResult;
  decodeDelta: number | null;
  decodeDeltaPct: number | null;
  prefillDelta: number | null;
  prefillDeltaPct: number | null;
  ttftDeltaMs: number | null;
  ttftDeltaPct: number | null;
  tempDeltaC: number | null;
  vramDeltaBytes: number | null;
}

function pctChange(from: number | null, to: number | null): number | null {
  if (from === null || to === null || from === 0) return null;
  return ((to - from) / from) * 100;
}

function diffVal(from: number | null, to: number | null): number | null {
  if (from === null || to === null) return null;
  return to - from;
}

/**
 * Si confrontano solo prove fatte con lo stesso testo: quello più recente fra le prove salvate.
 * Le prove di un testo precedente (o senza versione) restano nello storico.
 */
export function comparableRuns(results: readonly BenchResult[]): BenchResult[] {
  return results.filter((r) => isComparableRun(r, results));
}

/** false: prova con un testo precedente, da mostrare solo nello storico. */
export function isComparableRun(run: BenchResult, results: readonly BenchResult[]): boolean {
  const current = Math.max(...results.map((r) => r.promptVersion ?? -Infinity));
  return run.promptVersion === current;
}

export function summarizeBenchByModel(results: readonly BenchResult[]): ModelBenchSummary[] {
  const map = new Map<string, BenchResult[]>();
  for (const r of comparableRuns(results)) {
    const arr = map.get(r.modelId);
    if (arr) arr.push(r);
    else map.set(r.modelId, [r]);
  }

  const summaries: ModelBenchSummary[] = [];
  for (const [modelId, runs] of map.entries()) {
    const sorted = [...runs].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    let bestDecode: number | null = null;
    let bestPrefill: number | null = null;
    let bestTtft: number | null = null;
    let maxTemp: number | null = null;
    let maxVram: number | null = null;
    const derived: Record<string, boolean> = {};
    const note = (field: keyof BenchResult, r: BenchResult) => {
      derived[field] = r.derived.includes(field);
    };

    for (const r of sorted) {
      if (r.decodeTps !== null && (bestDecode === null || r.decodeTps > bestDecode)) {
        bestDecode = r.decodeTps;
        note('decodeTps', r);
      }
      if (r.prefillTps !== null && (bestPrefill === null || r.prefillTps > bestPrefill)) {
        bestPrefill = r.prefillTps;
        note('prefillTps', r);
      }
      if (r.ttftMs !== null && (bestTtft === null || r.ttftMs < bestTtft)) {
        bestTtft = r.ttftMs;
        note('ttftMs', r);
      }
      if (r.peakTempC !== null && (maxTemp === null || r.peakTempC > maxTemp)) {
        maxTemp = r.peakTempC;
        note('peakTempC', r);
      }
      if (r.peakVramBytes !== null && (maxVram === null || r.peakVramBytes > maxVram)) {
        maxVram = r.peakVramBytes;
        note('peakVramBytes', r);
      }
    }

    summaries.push({
      modelId,
      runsCount: sorted.length,
      bestDecodeTps: bestDecode,
      bestPrefillTps: bestPrefill,
      bestTtftMs: bestTtft,
      latestAt: sorted[0].at,
      latestEngineVersion: sorted[0].engineVersion,
      peakTempC: maxTemp,
      peakVramBytes: maxVram,
      derived: Object.keys(derived).filter((k) => derived[k]),
    });
  }

  return summaries.sort((a, b) => (b.bestDecodeTps ?? -1) - (a.bestDecodeTps ?? -1));
}

export function getRunsForModel(results: readonly BenchResult[], modelId: string): BenchResult[] {
  return results
    .filter((r) => r.modelId === modelId)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export function compareBenchRuns(base: BenchResult, candidate: BenchResult): RunComparisonDelta {
  return {
    base,
    candidate,
    decodeDelta: diffVal(base.decodeTps, candidate.decodeTps),
    decodeDeltaPct: pctChange(base.decodeTps, candidate.decodeTps),
    prefillDelta: diffVal(base.prefillTps, candidate.prefillTps),
    prefillDeltaPct: pctChange(base.prefillTps, candidate.prefillTps),
    ttftDeltaMs: diffVal(base.ttftMs, candidate.ttftMs),
    ttftDeltaPct: pctChange(base.ttftMs, candidate.ttftMs),
    tempDeltaC: diffVal(base.peakTempC, candidate.peakTempC),
    vramDeltaBytes: diffVal(base.peakVramBytes, candidate.peakVramBytes),
  };
}

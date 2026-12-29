import { describe, expect, it } from 'vitest';
import { asAppError, mergeHistory, mergeLogs } from '../state/appState.svelte';
import { fmtCacheMemory, fmtDateTimeShort } from '../format';
import { safeHttpUrl } from './externalLinks';
import { summarizeBenchByModel } from './bench';
import type { BenchResult, TelemetryTick } from '../contract';

const at = (time: string): TelemetryTick => ({
  at: `2026-12-29T${time}Z`,
  gpu: null,
  system: { cpuPct: 0, ramUsedBytes: 1, ramTotalBytes: 2, diskReadBytesPerSec: null },
  inference: null,
  experts: null,
  slots: null,
  conversationCache: null,
});

describe('revisione PR 5', () => {
  it('asAppError mostra la causa di un errore in forma di stringa o di JSON', () => {
    expect(asAppError('file mancante').message).toBe('file mancante');
    expect(asAppError('{"code":"io","message":"disco pieno","detail":null}')).toEqual({
      code: 'io',
      message: 'disco pieno',
      detail: null,
    });
  });

  it('unisce log e storia letti con quelli dal vivo senza doppioni', () => {
    expect(mergeLogs(['a', 'b', 'c'], ['c', 'd'])).toEqual(['a', 'b', 'c', 'd']);
    expect(mergeLogs(['a'], ['b'])).toEqual(['a', 'b']);
    const merged = mergeHistory([at('10:00:00'), at('10:00:05')], [at('10:00:05')]);
    expect(merged.map((t) => t.at)).toEqual(['2026-12-29T10:00:00Z', '2026-12-29T10:00:05Z']);
  });

  it('accetta solo link http e https', () => {
    expect(safeHttpUrl('https://example.com')).toBe('https://example.com/');
    expect(safeHttpUrl('http://127.0.0.1:8080/x')).toBe('http://127.0.0.1:8080/x');
    for (const bad of ['file:///C:/a', 'javascript:alert(1)', 'ms-settings:', 'non un url']) {
      expect(safeHttpUrl(bad)).toBeNull();
    }
  });

  it('il riepilogo prove marca solo il valore migliore calcolato', () => {
    const run = (id: string, decodeTps: number, ttftMs: number, derived: string[]): BenchResult => ({
      id,
      modelId: 'm',
      at: '2026-12-29T10:00:00Z',
      engineVersion: null,
      promptTokens: 1,
      outputTokens: 1,
      prefillTps: null,
      decodeTps,
      ttftMs,
      peakTempC: null,
      peakVramBytes: null,
      derived,
      promptVersion: 2,
    });
    const [summary] = summarizeBenchByModel([run('a', 90, 500, ['decodeTps']), run('b', 50, 100, ['ttftMs'])]);
    expect(summary.derived.sort()).toEqual(['decodeTps', 'ttftMs']);
  });

  it('la data compare insieme all’ora', () => {
    expect(fmtDateTimeShort('2026-12-29T12:00:00')).toBe('29/12/2026 12:00:00');
    expect(fmtDateTimeShort(null)).toBe('—');
  });
});

describe('prove con testo diverso', () => {
  it('il riepilogo usa solo le prove del testo più recente', () => {
    const run = (id: string, decodeTps: number, promptVersion: number | null): BenchResult => ({
      id,
      modelId: 'm',
      at: '2026-12-29T10:00:00Z',
      engineVersion: null,
      promptTokens: 1,
      outputTokens: 1,
      prefillTps: null,
      decodeTps,
      ttftMs: null,
      peakTempC: null,
      peakVramBytes: null,
      derived: [],
      promptVersion,
    });
    const [summary] = summarizeBenchByModel([run('a', 90, null), run('b', 80, 1), run('c', 50, 2)]);
    expect(summary.runsCount).toBe(1);
    expect(summary.bestDecodeTps).toBe(50);
    expect(summarizeBenchByModel([run('a', 90, null)])).toEqual([]);
  });
});

describe('cache conversazioni', () => {
  it('fmtCacheMemory mostra Non disp. senza / 0,0 GB e conserva i valori reali', () => {
    const GB = 1024 ** 3;
    expect(fmtCacheMemory(null, 0)).toBe('Non disp.');
    expect(fmtCacheMemory(null, null)).toBe('Non disp.');
    expect(fmtCacheMemory(Math.round(1.65 * GB), Math.round(2.5 * GB))).toBe('1,7 GB / 2,5 GB');
    expect(fmtCacheMemory(Math.round(1.2 * GB), 0)).toBe('1,2 GB');
    expect(fmtCacheMemory(null, Math.round(4.0 * GB))).toBe('Non disp. / 4,0 GB');
  });
});

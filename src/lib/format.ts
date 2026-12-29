import type { EngineKind } from './contract';

export function fmtDec(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Non disp.';
  return value.toFixed(digits).replace('.', ',');
}

export function fmtInt(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Non disp.';
  return Math.round(value).toLocaleString('it-IT');
}

export function fmtGb(bytes: number | null | undefined, digits = 1): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return 'Non disp.';
  return `${(bytes / 1024 ** 3).toFixed(digits).replace('.', ',')} GB`;
}

export function fmtCacheMemory(
  usedBytes: number | null | undefined,
  budgetBytes: number | null | undefined,
): string {
  const hasUsed = usedBytes !== null && usedBytes !== undefined && Number.isFinite(usedBytes);
  const hasBudget =
    budgetBytes !== null && budgetBytes !== undefined && Number.isFinite(budgetBytes) && budgetBytes > 0;
  if (!hasUsed && !hasBudget) return 'Non disp.';
  if (hasUsed && hasBudget) return `${fmtGb(usedBytes)} / ${fmtGb(budgetBytes)}`;
  if (hasUsed) return fmtGb(usedBytes);
  return `Non disp. / ${fmtGb(budgetBytes)}`;
}

export function fmtDiskSpeed(bytesPerSec: number | null | undefined): string {
  if (bytesPerSec === null || bytesPerSec === undefined || !Number.isFinite(bytesPerSec)) {
    return 'Non disp.';
  }
  const mb = bytesPerSec / 1024 ** 2;
  if (mb >= 1024) return `${(mb / 1024).toFixed(2).replace('.', ',')} GB/s`;
  return `${Math.round(mb)} MB/s`;
}

export function fmtDurationMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return 'Non disp.';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
}

export function fmtContextShort(tokens: number | null | undefined): string {
  if (tokens === null || tokens === undefined || !Number.isFinite(tokens)) return 'Non disp.';
  if (tokens >= 1024) return `${Math.round(tokens / 1024)}K`;
  return `${tokens}`;
}

export function fmtPct(ratio: number | null | undefined, digits = 0): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return 'Non disp.';
  return `${(ratio * 100).toFixed(digits).replace('.', ',')}%`;
}

export function fmtTimeShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toTimeString().slice(0, 8);
}

/** Data e ora, per gli elenchi che coprono più giorni (storico prove). */
export function fmtDateTimeShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()} ${fmtTimeShort(iso)}`;
}

export function engineLabel(engine: EngineKind): string {
  switch (engine) {
    case 'basalt':
      return 'Basalt';
    case 'llamacpp':
      return 'llama.cpp';
    case 'fermion':
      return 'Fermion';
    case 'strata':
      return 'Strata';
    case 'ollama':
      return 'Ollama';
    default:
      return 'Custom';
  }
}

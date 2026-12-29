import { MOCK_SCENARIOS, type MockScenarioId } from '../api';
import type { NavView, TerminalDataListener } from './appState.svelte';

export function parseInitialParams(): {
  scenario: MockScenarioId;
  theme: string | null;
  view: NavView | null;
} {
  if (typeof window === 'undefined') {
    return { scenario: 'decode-basalt', theme: null, view: null };
  }
  const qs = new URLSearchParams(window.location.search);
  const sc = qs.get('scenario') as MockScenarioId | null;
  const validSc = MOCK_SCENARIOS.some((s) => s.id === sc) ? (sc as MockScenarioId) : 'decode-basalt';
  const th = qs.get('theme');
  const vw = qs.get('view') as NavView | null;
  const validViews: NavView[] = ['monitor', 'library', 'harnesses', 'bench', 'chat', 'settings'];
  const validView = vw && validViews.includes(vw) ? vw : null;
  return { scenario: validSc, theme: th, view: validView };
}

export const DEFAULT_TERMINAL_PENDING_MAX_BYTES = 256 * 1024;

interface PendingData {
  chunks: Uint8Array[];
  totalBytes: number;
}

/**
 * Hub non-reattivo che instrada in modo byte-safe i flussi verso le istanze xterm.
 * Conserva (con un limite) solo i byte arrivati prima che l'istanza della sessione esista: da quel
 * momento è l'istanza, viva quanto la sessione, a tenere contenuto e modi del terminale.
 */
export class TerminalDataHub {
  private readonly pending = new Map<string, PendingData>();
  private readonly sinks = new Map<string, TerminalDataListener>();
  private readonly maxBytes: number;

  constructor(maxBytes = DEFAULT_TERMINAL_PENDING_MAX_BYTES) {
    this.maxBytes = Math.max(1024, maxBytes);
  }

  /** Collega l'istanza di una sessione: riceve subito i byte in attesa, poi quelli nuovi. */
  attach(sessionId: string, sink: TerminalDataListener): () => void {
    for (const chunk of this.pending.get(sessionId)?.chunks ?? []) sink(chunk);
    this.pending.delete(sessionId);
    this.sinks.set(sessionId, sink);
    return () => {
      if (this.sinks.get(sessionId) === sink) this.sinks.delete(sessionId);
    };
  }

  emit(sessionId: string, bytes: Uint8Array): void {
    const sink = this.sinks.get(sessionId);
    if (sink) {
      sink(bytes);
      return;
    }
    if (bytes.byteLength === 0) return;
    let entry = this.pending.get(sessionId);
    if (!entry) {
      entry = { chunks: [], totalBytes: 0 };
      this.pending.set(sessionId, entry);
    }
    const chunk = bytes.slice(Math.max(0, bytes.byteLength - this.maxBytes));
    entry.chunks.push(chunk);
    entry.totalBytes += chunk.byteLength;
    while (entry.totalBytes > this.maxBytes) {
      entry.totalBytes -= entry.chunks.shift()!.byteLength;
    }
  }

  getPendingBytes(sessionId: string): number {
    return this.pending.get(sessionId)?.totalBytes ?? 0;
  }

  clearSession(sessionId: string): void {
    this.pending.delete(sessionId);
    this.sinks.delete(sessionId);
  }
}

import type { EngineKind, ModelEntry } from '../contract';

export type LibraryStatusFilter = 'all' | 'startable' | 'issues' | 'favorites';
export type LibrarySortKey = 'recommended' | 'name' | 'speed' | 'size' | 'lastUsed';

export interface LibraryFilterOptions {
  query: string;
  status: LibraryStatusFilter;
  engine: 'all' | EngineKind;
  sort: LibrarySortKey;
  activeModelId: string | null;
}

export function hasRealProblems(model: ModelEntry): boolean {
  return model.issues.some((i) => i.code !== 'never-tested');
}

export function isNeverTested(model: ModelEntry): boolean {
  return model.issues.some((i) => i.code === 'never-tested');
}

export function filterAndSortModels(
  models: readonly ModelEntry[],
  opts: LibraryFilterOptions,
): ModelEntry[] {
  const q = opts.query.trim().toLowerCase();

  const filtered = models.filter((m) => {
    if (opts.engine !== 'all' && m.manifest.engine !== opts.engine) {
      return false;
    }

    if (opts.status === 'startable' && !m.startable) {
      return false;
    }
    if (opts.status === 'issues' && !hasRealProblems(m)) {
      return false;
    }
    if (opts.status === 'favorites' && !m.favorite) {
      return false;
    }

    if (!q) return true;
    return (
      m.manifest.name.toLowerCase().includes(q) ||
      m.manifest.id.toLowerCase().includes(q) ||
      m.manifest.engine.toLowerCase().includes(q) ||
      (m.manifest.quantization?.toLowerCase().includes(q) ?? false) ||
      (m.manifest.description?.toLowerCase().includes(q) ?? false) ||
      m.manifest.tags.some((t) => t.toLowerCase().includes(q))
    );
  });

  return [...filtered].sort((a, b) => {
    switch (opts.sort) {
      case 'name':
        return a.manifest.name.localeCompare(b.manifest.name, 'it');
      case 'speed': {
        const av = a.bestDecodeTps ?? -1;
        const bv = b.bestDecodeTps ?? -1;
        if (av !== bv) return bv - av;
        return a.manifest.name.localeCompare(b.manifest.name, 'it');
      }
      case 'size': {
        const av = a.sizeBytes ?? -1;
        const bv = b.sizeBytes ?? -1;
        if (av !== bv) return bv - av;
        return a.manifest.name.localeCompare(b.manifest.name, 'it');
      }
      case 'lastUsed': {
        const av = a.lastUsedAt ? Date.parse(a.lastUsedAt) : 0;
        const bv = b.lastUsedAt ? Date.parse(b.lastUsedAt) : 0;
        if (av !== bv) return bv - av;
        return a.manifest.name.localeCompare(b.manifest.name, 'it');
      }
      case 'recommended':
      default: {
        if (a.manifest.id === opts.activeModelId) return -1;
        if (b.manifest.id === opts.activeModelId) return 1;
        if (a.startable !== b.startable) return a.startable ? -1 : 1;
        if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
        return a.manifest.name.localeCompare(b.manifest.name, 'it');
      }
    }
  });
}

export function summarizeModelCounts(models: readonly ModelEntry[]): {
  total: number;
  startable: number;
  blocked: number;
  withIssues: number;
  favorites: number;
} {
  let startable = 0;
  let blocked = 0;
  let withIssues = 0;
  let favorites = 0;
  for (const m of models) {
    if (m.startable) startable++;
    else blocked++;
    if (hasRealProblems(m)) withIssues++;
    if (m.favorite) favorites++;
  }
  return { total: models.length, startable, blocked, withIssues, favorites };
}

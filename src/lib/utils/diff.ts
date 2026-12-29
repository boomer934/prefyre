export type DiffLineKind = 'add' | 'del' | 'hunk' | 'meta' | 'context';

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
}

export interface DiffStats {
  additions: number;
  deletions: number;
}

export function parseUnifiedDiff(diffText: string): { lines: DiffLine[]; stats: DiffStats } {
  const rawLines = diffText.replace(/\r\n/g, '\n').split('\n');
  const lines: DiffLine[] = [];
  let additions = 0;
  let deletions = 0;

  for (const line of rawLines) {
    if (line.startsWith('+++') || line.startsWith('---')) {
      lines.push({ kind: 'meta', text: line });
    } else if (line.startsWith('@@')) {
      lines.push({ kind: 'hunk', text: line });
    } else if (line.startsWith('+')) {
      additions++;
      lines.push({ kind: 'add', text: line });
    } else if (line.startsWith('-')) {
      deletions++;
      lines.push({ kind: 'del', text: line });
    } else {
      lines.push({ kind: 'context', text: line });
    }
  }

  return { lines, stats: { additions, deletions } };
}

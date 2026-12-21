export type DiffLineKind = 'meta' | 'hunk' | 'context' | 'add' | 'del';

export interface ParsedDiffLine {
  kind: DiffLineKind;
  text: string;
  filePath: string | null;
  oldLine: number | null;
  newLine: number | null;
}

export interface DiffLineAnchor {
  filePath: string;
  side: 'new' | 'old';
  line: number;
}

/** Return the stable anchor for a reviewable line, or null for headers/meta. */
export function diffLineAnchor(line: ParsedDiffLine): DiffLineAnchor | null {
  if (!line.filePath) return null;
  if (line.kind === 'del' && line.oldLine !== null) return { filePath: line.filePath, side: 'old', line: line.oldLine };
  if ((line.kind === 'add' || line.kind === 'context') && line.newLine !== null) {
    return { filePath: line.filePath, side: 'new', line: line.newLine };
  }
  return null;
}

/**
 * Parse a unified diff into displayable lines with old/new line numbers.
 * Hunk headers are required for line numbering; malformed meta lines simply
 * remain non-reviewable text and never throw.
 */
export function parseUnifiedDiff(patch: string): ParsedDiffLine[] {
  const result: ParsedDiffLine[] = [];
  let filePath: string | null = null;
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;

  const markerPath = (line: string, prefix: string): string | null => {
    const value = line.slice(4);
    if (value === '/dev/null') return null;
    return value.startsWith(prefix) ? value.slice(prefix.length) : value;
  };

  for (const line of patch.split('\n')) {
    if (line.startsWith('diff --git ')) {
      inHunk = false;
      filePath = null;
      result.push({ kind: 'meta', text: line, filePath, oldLine: null, newLine: null });
      continue;
    }
    if (line.startsWith('--- ')) {
      inHunk = false;
      const parsed = markerPath(line, 'a/');
      if (parsed) filePath = parsed;
      result.push({ kind: 'meta', text: line, filePath, oldLine: null, newLine: null });
      continue;
    }
    if (line.startsWith('+++ ')) {
      const parsed = markerPath(line, 'b/');
      if (parsed) filePath = parsed;
      result.push({ kind: 'meta', text: line, filePath, oldLine: null, newLine: null });
      continue;
    }
    if (line.startsWith('@@')) {
      const match = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (match) {
        oldLine = Number(match[1]);
        newLine = Number(match[2]);
        inHunk = true;
        result.push({ kind: 'hunk', text: line, filePath, oldLine: null, newLine: null });
        continue;
      }
    }
    if (inHunk && line.startsWith('\\')) {
      result.push({ kind: 'meta', text: line, filePath, oldLine: null, newLine: null });
      continue;
    }
    if (inHunk && line.startsWith('+')) {
      result.push({ kind: 'add', text: line, filePath, oldLine: null, newLine });
      newLine += 1;
      continue;
    }
    if (inHunk && line.startsWith('-')) {
      result.push({ kind: 'del', text: line, filePath, oldLine, newLine: null });
      oldLine += 1;
      continue;
    }
    if (inHunk && (line.startsWith(' ') || line === '')) {
      result.push({ kind: 'context', text: line, filePath, oldLine, newLine });
      oldLine += 1;
      newLine += 1;
      continue;
    }
    result.push({ kind: 'meta', text: line, filePath, oldLine: null, newLine: null });
  }
  return result;
}

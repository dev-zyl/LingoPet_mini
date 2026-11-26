export interface FrameCountCacheMetadata {
  source: string;
  cellWidth: number;
  cellHeight: number;
  columns: number;
  rows: number;
}

export function frameCountCacheKey(metadata: FrameCountCacheMetadata): string {
  const source = metadata.source.replace(/[?#].*$/, "");
  const value = `${source}|${metadata.cellWidth}|${metadata.cellHeight}|${metadata.columns}|${metadata.rows}`;
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  }
  return `lingopet:frame-counts:${(hash >>> 0).toString(36)}`;
}

export function readFrameCounts(
  serialized: string | null,
  revision: string,
  rows: number,
  columns: number,
): number[] | null {
  if (!serialized) return null;
  try {
    const entry = JSON.parse(serialized) as { revision?: unknown; counts?: unknown };
    if (entry.revision !== revision || !Array.isArray(entry.counts) || entry.counts.length !== rows) {
      return null;
    }
    if (!entry.counts.every((count) => Number.isInteger(count) && count >= 0 && count <= columns)) {
      return null;
    }
    return entry.counts as number[];
  } catch {
    return null;
  }
}

export function serializeFrameCounts(revision: string, counts: number[]): string {
  return JSON.stringify({ revision, counts });
}

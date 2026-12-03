// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"

export interface HighlightSegment {
  readonly id: string;
  readonly text: string;
  readonly matched: boolean;
}

export function normalizeSearchNeedle(query: string): string {
  return query.trim().toLowerCase();
}

export function textMatchesQuery(text: string, query: string): boolean {
  const needle = normalizeSearchNeedle(query);
  if (!needle) return false;
  return text.toLowerCase().includes(needle);
}

export function findMatchingIndices(items: readonly string[], query: string): readonly number[] {
  const needle = normalizeSearchNeedle(query);
  if (!needle) return [];
  const matches: number[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item !== undefined && item.toLowerCase().includes(needle)) {
      matches.push(i);
    }
  }
  return matches;
}

export function wrapMatchIndex(current: number, delta: number, total: number): number {
  if (total <= 0) return -1;
  const base = current >= 0 && current < total ? current : 0;
  return (((base + delta) % total) + total) % total;
}

export function splitHighlightSegments(text: string, query: string): readonly HighlightSegment[] {
  const needle = normalizeSearchNeedle(query);
  if (!needle || !text) {
    return [{ id: "seg:0", text, matched: false }];
  }
  const lower = text.toLowerCase();
  const segments: HighlightSegment[] = [];
  let cursor = 0;
  let seq = 0;
  while (cursor < text.length) {
    const idx = lower.indexOf(needle, cursor);
    if (idx === -1) {
      segments.push({ id: `seg:${seq}`, text: text.slice(cursor), matched: false });
      break;
    }
    if (idx > cursor) {
      segments.push({ id: `seg:${seq}`, text: text.slice(cursor, idx), matched: false });
      seq += 1;
    }
    const end = idx + needle.length;
    segments.push({ id: `seg:${seq}`, text: text.slice(idx, end), matched: true });
    seq += 1;
    cursor = end;
  }
  return segments;
}

import type { TranscriptSegment } from "../../lib/types";
import { relMs } from "../../lib/time";

export interface TimelineEntry {
  segment: TranscriptSegment;
  time: number;
}

/** Late arrivals and mixed epoch / relative stamps still share one elapsed-time axis. */
export function timelineEntries(segments: TranscriptSegment[], base: number | null): TimelineEntry[] {
  const entries = segments.map((segment) => ({ segment, time: relMs(segment.timestamp_ms, base) }));
  if (entries.some((item, i) => i > 0 && item.time < entries[i - 1].time)) {
    entries.sort((a, b) => a.time - b.time);
  }
  return entries;
}

/** Nearest timestamp, preferring the first occurrence on a tie. */
export function nearestEntry(entries: readonly TimelineEntry[], time: number): number {
  function lowerBound(value: number) {
    let low = 0;
    let high = entries.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (entries[mid].time < value) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  if (!entries.length) return -1;
  const next = lowerBound(time);
  if (next === 0) return 0;
  if (next < entries.length && entries[next].time - time < time - entries[next - 1].time) return next;
  const prev = next - 1;
  return prev > 0 && entries[prev - 1].time === entries[prev].time ? lowerBound(entries[prev].time) : prev;
}

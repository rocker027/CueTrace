import type { TranscriptSegment } from "../../lib/types";
import { relMs, transcriptBase } from "../../lib/time";

export { EPOCH_FLOOR_MS, relMs as relativeMs } from "../../lib/time";

/**
 * Which line of a transcript was being spoken at `atMs` (ms since the start, as citations carry it): the
 * nearest one that started at or before it (0 ms included: the first line), so a moment between two
 * lines lands on the earlier one. Null for an empty transcript.
 */
export function rawIndexAtMs(segments: TranscriptSegment[], meetingStartMs: number, atMs: number): number | null {
  if (segments.length === 0) return null;
  const base = transcriptBase(segments, meetingStartMs);
  let first = 0;
  let earliest = Infinity;
  let best = -1;
  let bestAt = -1;
  segments.forEach((s, i) => {
    const t = relMs(s.timestamp_ms, base);
    if (t < earliest) {
      first = i;
      earliest = t;
    }
    if (t <= atMs && t >= bestAt) {
      best = i;
      bestAt = t;
    }
  });
  return best >= 0 ? best : first;
}

/** An unmounted tab may leave focus on the body. A newly focused control wins. */
export function focusMovedFrom(origin: Element | null): boolean {
  return document.activeElement !== origin && document.activeElement !== document.body;
}

/** Finds the row of a merged index once the virtual list has drawn it, focuses it and marks it for a moment. */
export function focusAndMarkRow(root: ParentNode, mergedIndex: number, onDone?: () => void): () => void {
  const origin = document.activeElement;
  const deadline = performance.now() + 1200;
  let frame: number | undefined;
  let clear: ReturnType<typeof setTimeout> | undefined;
  let marked: HTMLElement | null = null;
  const unmark = () => marked?.classList.remove("ring-2", "ring-primary");
  const attempt = () => {
    if (focusMovedFrom(origin)) return;
    const el = root.querySelector<HTMLElement>(
      `[data-testid="transcript-row"][data-index="${mergedIndex}"], [data-testid="transcript-row-removed"][data-index="${mergedIndex}"]`
    );
    if (el) {
      el.focus({ preventScroll: true });
      el.classList.add("ring-2", "ring-primary");
      marked = el;
      clear = setTimeout(unmark, 2200);
      onDone?.();
      return;
    }
    if (performance.now() < deadline) frame = requestAnimationFrame(attempt);
  };
  attempt();
  return () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    if (clear) clearTimeout(clear);
    unmark();
  };
}

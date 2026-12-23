import type { TranscriptSegment } from "../lib/types";
import { bubbleIds, transcriptBubbles } from "../lib/transcriptSelection";

export interface TranscriptRows {
  finals: TranscriptSegment[];
  drafts: TranscriptSegment[];
  selected: readonly string[];
  confirmed: TranscriptSegment[];
  all: TranscriptSegment[];
}

// A changed line can split a group or shift every row below it. Reuse a group only
// when every source object is still there, in the same order, with the same boundaries.
function reuseGroups(
  changed: TranscriptSegment[], finals: TranscriptSegment[], previous: TranscriptRows,
  start: number, keep: number,
) {
  const byFirst = new Map<TranscriptSegment, { row: TranscriptSegment; offset: number }>();
  let offset = start;
  for (let i = keep; i < previous.confirmed.length; i++) {
    const row = previous.confirmed[i];
    byFirst.set(previous.finals[offset], { row, offset });
    offset += bubbleIds(row).length;
  }
  offset = start;
  for (let i = 0; i < changed.length; i++) {
    const prior = byFirst.get(finals[offset]);
    const size = bubbleIds(changed[i]).length;
    if (prior && bubbleIds(prior.row).length === size) {
      let j = 1;
      while (j < size && finals[offset + j] === previous.finals[prior.offset + j]) j++;
      if (j === size) changed[i] = prior.row;
    }
    offset += size;
  }
}

function mergeFinals(finals: TranscriptSegment[], selected: readonly string[], previous?: TranscriptRows) {
  if (!previous) return transcriptBubbles(finals, selected);
  // The store replaces edited segments. Keep complete rows strictly before the boundary:
  // the first changed line can still merge with its predecessor.
  let same = 0;
  const selectionChanged = selected !== previous.selected;
  const before = selectionChanged ? new Set(previous.selected) : null;
  const after = selectionChanged ? new Set(selected) : null;
  while (same < finals.length && finals[same] === previous.finals[same]) {
    const id = finals[same].id;
    if (before && after && before.has(id) !== after.has(id)) break;
    same++;
  }
  if (same === previous.finals.length && same === finals.length) return previous.confirmed;

  let keep = 0;
  let start = 0;
  for (const row of previous.confirmed) {
    const end = start + bubbleIds(row).length;
    if (end >= same) break;
    start = end;
    keep++;
  }
  const changed = transcriptBubbles(finals.slice(start), selected);
  reuseGroups(changed, finals, previous, start, keep);
  return previous.confirmed.slice(0, keep).concat(changed);
}

export function transcriptRows(segments: TranscriptSegment[], selected: readonly string[], previous?: TranscriptRows): TranscriptRows {
  const finals: TranscriptSegment[] = [];
  const drafts: TranscriptSegment[] = [];
  for (const s of segments) (s.is_final ? finals : drafts).push(s);
  const confirmed = mergeFinals(finals, selected, previous);
  return { finals, drafts, selected, confirmed, all: drafts.length ? confirmed.concat(drafts) : confirmed };
}

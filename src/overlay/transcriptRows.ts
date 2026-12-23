import type { TranscriptSegment } from "../lib/types";
import { bubbleIds, transcriptBubbles } from "../lib/transcriptSelection";

export interface TranscriptRows {
  finals: TranscriptSegment[];
  drafts: TranscriptSegment[];
  selected: readonly string[];
  confirmed: TranscriptSegment[];
  all: TranscriptSegment[];
}

function mergeFinals(finals: TranscriptSegment[], selected: readonly string[], previous?: TranscriptRows) {
  if (!previous || selected !== previous.selected) return transcriptBubbles(finals, selected);
  // The store replaces edited segments. Keep complete rows strictly before the boundary:
  // the first changed line can still merge with its predecessor.
  let same = 0;
  while (same < finals.length && finals[same] === previous.finals[same]) same++;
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
  return previous.confirmed.slice(0, keep).concat(changed);
}

export function transcriptRows(segments: TranscriptSegment[], selected: readonly string[], previous?: TranscriptRows): TranscriptRows {
  const finals: TranscriptSegment[] = [];
  const drafts: TranscriptSegment[] = [];
  for (const s of segments) (s.is_final ? finals : drafts).push(s);
  const confirmed = mergeFinals(finals, selected, previous);
  return { finals, drafts, selected, confirmed, all: drafts.length ? confirmed.concat(drafts) : confirmed };
}

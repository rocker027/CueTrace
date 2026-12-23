import { describe, it, expect } from "vitest";
import type { TranscriptSegment } from "../lib/types";
import { transcriptBubbles } from "../lib/transcriptSelection";
import { transcriptRows } from "./transcriptRows";

function line(n: number): TranscriptSegment {
  return { id: String(n), timestamp_ms: n * 1000, speaker: n % 5 ? "Them" : "User", text: "Words " + n, is_final: n % 6 !== 3, confidence: 1 };
}

describe("incremental live transcript", () => {
  it("reuses only the stable rows and allows a new line to join its neighbour", () => {
    const selection: string[] = [];
    const initial = transcriptRows([line(0), line(1)], selection);
    const next = transcriptRows([...initial.finals, line(2)], selection, initial);
    expect(next.all[0]).toBe(initial.all[0]);
    expect(next.all[1].text).toBe("Words 1 Words 2");
    const draft = transcriptRows([...next.finals, line(3)], selection, next);
    expect(draft.confirmed).toBe(next.confirmed);
    expect(draft.all[2].text).toBe("Words 3");
  });

  it("matches a fresh merge after replacements, removals, changes of speaker, drafts, selection and reset", () => {
    let selected: string[] = [];
    let segments = Array.from({ length: 24 }, (_, n) => line(n));
    let previous = transcriptRows(segments, selected);
    const check = () => {
      const next = transcriptRows(segments, selected, previous);
      expect(next.all).toEqual(transcriptBubbles(segments, selected));
      previous = next;
    };
    for (let i = 0; i < 60; i++) {
      const index = i * 7 % segments.length;
      const current = segments[index];
      segments = segments.slice();
      if (i % 9 === 0) selected = [current.id];
      if (i % 3 === 0) segments.splice(index, 1);
      else segments[index] = { ...current, speaker_id: String(i % 2), is_final: i % 5 !== 1, pending_text: i % 4 ? undefined : "Growing" };
      check();
      segments.push(line(24 + i));
      check();
    }
    segments = [];
    check();
    segments = [line(1), line(2)];
    check();
  });
});

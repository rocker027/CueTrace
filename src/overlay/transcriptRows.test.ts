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

  it("keeps unrelated groups stable through a correction, insertion and reselection", () => {
    const first = line(0);
    const a = line(1);
    const b = line(2);
    const c = line(4);
    const end = line(5);
    const base = transcriptRows([first, a, b, c, end], []);
    const edited = transcriptRows([{ ...first, text: "Changed" }, a, b, c, end], [], base);
    expect(edited.confirmed[0].text).toBe("Changed");
    expect(edited.confirmed[1]).toBe(base.confirmed[1]);
    expect(edited.confirmed[2]).toBe(base.confirmed[2]);
    const split = transcriptRows(edited.finals, [b.id], edited);
    expect(split.confirmed.map(s => s.id)).toEqual(["0", "1", "2", "4", "5"]);
    expect(split.confirmed[0]).toBe(edited.confirmed[0]);
    expect(split.confirmed[split.confirmed.length - 1]).toBe(edited.confirmed[edited.confirmed.length - 1]);
    const inserted = transcriptRows([line(6), ...edited.finals], [], split);
    expect(inserted.all).toEqual(transcriptBubbles(inserted.finals, []));
    expect(inserted.confirmed[inserted.confirmed.length - 1]).toBe(edited.confirmed[edited.confirmed.length - 1]);
    const changedMiddle = transcriptRows([line(6), edited.finals[0], a, { ...b, text: "Different" }, c, end], [], inserted);
    expect(changedMiddle.all).toEqual(transcriptBubbles(changedMiddle.finals, []));
    expect(changedMiddle.all.some(s => s.text.includes("Different"))).toBe(true);
    expect(changedMiddle.confirmed[changedMiddle.confirmed.length - 1]).toBe(inserted.confirmed[inserted.confirmed.length - 1]);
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

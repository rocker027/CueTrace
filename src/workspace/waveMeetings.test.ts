import { describe, expect, it } from "vitest";
import type { MeetingSummary } from "../lib/types";
import { waveMeetings } from "./waveMeetings";

const row = (id: string, day: number, seconds: number | null, month = 9): MeetingSummary => ({
  id, title: id, start_time: new Date(2026, month, day, 12).toISOString(), end_time: null,
  duration_seconds: seconds, segment_count: 1, has_summary: false,
});

describe("workspace timeline", () => {
  it("groups in local months, keeps the oldest date and stable ties without mutating input", () => {
    const rows = [row("a", 3, 100), row("b", 21, 130), row("c", 21, 70), row("d", 4, null, 8), row("e", 8, 20)];
    const saved = [...rows];
    const bars = waveMeetings(rows, 2);
    expect(rows).toEqual(saved);
    expect(bars.map((b) => b.id)).toEqual(["b", "c", "agg:2026-10", "agg:2026-09"]);
    expect(bars.slice(2)).toEqual([
      { id: "agg:2026-10", title: "2 earlier meetings", date: rows[0].start_time, duration_seconds: 120 },
      { id: "agg:2026-09", title: "1 earlier meeting", date: rows[3].start_time, duration_seconds: null },
    ]);
  });

  it("reads each timestamp once even for a crowded month in unsorted order", () => {
    let reads = 0;
    const rows = Array.from({ length: 1000 }, (_, i) => {
      const item = row(String(i), ((i * 17) % 29) + 1, 45);
      return { ...item, get start_time() { reads++; return item.start_time; } };
    });
    const bars = waveMeetings(rows);
    expect(bars).toHaveLength(61);
    expect(bars[60]).toMatchObject({ title: "940 earlier meetings", duration_seconds: 940 * 45 });
    expect(reads).toBe(1000);
  });
});

import { expect, it } from "vitest";
import type { TranscriptSegment } from "../../lib/types";
import { nearestEntry, timelineEntries } from "./timelineIndex";

const entries = (times: number[], base: number | null = null) => timelineEntries(
  times.map((timestamp_ms, i): TranscriptSegment => ({
    timestamp_ms, id: String(i), speaker: "User", confidence: 1, is_final: true, text: "test",
  })),
  base,
);

it("orders delayed segments on the same axis and preserves ties and original ids", () => {
  const start = 1_700_000_000_000;
  const mixed = entries([start + 2000, 1000, start + 1000, start - 1], start);
  expect(mixed.map(({ segment, time }) => [segment.id, time])).toEqual([
    ["3", 0], ["1", 1000], ["2", 1000], ["0", 2000],
  ]);
  expect(nearestEntry([], 0)).toBe(-1);
  expect(nearestEntry(mixed, 1000)).toBe(1);
  expect(nearestEntry(mixed, 1500)).toBe(1);
  expect(nearestEntry(mixed, 1501)).toBe(3);
});

it("matches a linear reference including duplicate stamps, endpoints, and gaps", () => {
  const list = entries(Array.from({ length: 300 }, (_, index) => (index * 719) % 113 * 10));
  for (let ms = -40; ms < 1240; ms += 3) {
    const expected = list.reduce((best, item, i) =>
      Math.abs(item.time - ms) < Math.abs(list[best].time - ms) ? i : best, 0);
    expect(nearestEntry(list, ms)).toBe(expected);
  }
});

it("avoids a full scan for every move on a long transcript", () => {
  let reads = 0;
  const list = new Proxy(entries(Array.from({ length: 12_000 }, (_, i) => i * 100)), {
    get(target, key, receiver) {
      if (typeof key === "string" && /^\d+$/.test(key)) reads++;
      return Reflect.get(target, key, receiver);
    },
  });
  expect(nearestEntry(list, 1_050_148)).toBe(10501);
  expect(reads).toBeLessThan(25);
});

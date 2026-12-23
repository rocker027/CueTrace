import { act, renderHook } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { mergeConsecutiveSegments } from "../lib/mergeSegments";
import type { TranscriptSegment } from "../lib/types";
import { useTranscriptSearch } from "./useTranscriptSearch";

function line(id: string, text: string, extra?: Partial<TranscriptSegment>): TranscriptSegment {
  return { id, text, timestamp_ms: Number(id) * 1000, is_final: true, speaker: "User", confidence: 1, ...extra };
}

const rows = mergeConsecutiveSegments([
  line("1", "a typo", { edited_text: "New" }),
  line("2", " Road map road "),
  line("3", "road", { hidden: true }),
  line("4", "İ [a+b]? 中文中文"),
]);

describe("the text as shown in a saved meeting", () => {
  it("finds the exact offsets in a merged, edited row, including across a join", () => {
    const { result } = renderHook(() => useTranscriptSearch(rows));
    act(() => result.current.setQuery("road"));
    expect(result.current.matches).toEqual([{ segmentIndex: 0, startOffset: 4 }, { segmentIndex: 0, startOffset: 13 }]);
    act(() => result.current.prevMatch());
    expect(result.current.currentMatchIndex).toBe(1);
    act(() => result.current.setQuery("New road"));
    expect(result.current.matches).toEqual([{ segmentIndex: 0, startOffset: 0 }]);
    expect(result.current.currentMatchIndex).toBe(0);
    act(() => result.current.setQuery("typo"));
    expect(result.current.totalMatches).toBe(0);
  });

  it("takes characters literally and preserves offsets across Unicode case changes", () => {
    const { result } = renderHook(() => useTranscriptSearch(rows));
    act(() => result.current.setQuery("[A+B]?"));
    expect(result.current.matches).toEqual([{ segmentIndex: 2, startOffset: 2 }]);
    act(() => result.current.setQuery("中文"));
    expect(result.current.matches.map((m) => m.startOffset)).toEqual([9, 11]);
  });

  it("does not revive an old query after close and reopen", () => {
    vi.useFakeTimers();
    try {
      const { result } = renderHook(() => useTranscriptSearch(rows));
      act(() => result.current.setQuery("中文"));
      act(() => result.current.close());
      act(() => result.current.open());
      act(() => vi.advanceTimersByTime(500));
      expect(result.current.totalMatches).toBe(0);
      expect(result.current.query).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  it("follows the visible version while keeping removed lines out of results", () => {
    const { result, rerender } = renderHook((original: boolean) => useTranscriptSearch(rows, original), { initialProps: false });
    act(() => result.current.setQuery("typo"));
    expect(result.current.totalMatches).toBe(0);
    rerender(true);
    expect(result.current.matches).toEqual([{ segmentIndex: 0, startOffset: 2 }]);
    act(() => result.current.setQuery("road"));
    expect(result.current.matches).toEqual([{ segmentIndex: 0, startOffset: 7 }, { segmentIndex: 0, startOffset: 16 }]);
  });
});

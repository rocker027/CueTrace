import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "../../i18n";
import { listMemory, listWorkspaceMeetings } from "../../lib/ipc";
import type { MeetingSummary, MemoryItem } from "../../lib/types";
import { useMeetingStore } from "../../stores/meetingStore";
import { buildExamples, useExamples } from "./StartState";

vi.mock("../../lib/ipc", async (original) => ({
  ...(await original<typeof import("../../lib/ipc")>()),
  listMemory: vi.fn(),
  listWorkspaceMeetings: vi.fn(),
}));

const meeting = (id: string, title: string, hidden = false): MeetingSummary => ({
  id, title, start_time: "2026-10-01T12:00:00Z", end_time: null, duration_seconds: 120,
  segment_count: 4, has_summary: true, ai_private: hidden,
});
const memory = (title: string, source_meeting: string | null = null): MemoryItem =>
  ({ title, source_meeting, kind: "person", status: "saved" } as MemoryItem);

beforeEach(() => {
  vi.mocked(listMemory).mockReset().mockResolvedValue([]);
  vi.mocked(listWorkspaceMeetings).mockReset().mockResolvedValue({ meetings: [meeting("m1", "Kickoff")], total: 1 });
});
afterEach(async () => {
  cleanup();
  useMeetingStore.setState({ aiPrivateNow: {} });
  await setLanguage("en");
});

describe("workspace question examples", () => {
  it("uses the existing page when available, hides private meetings and reacts to privacy changes", async () => {
    const page = [meeting("m1", "Private review", true), meeting("m2", "Roadmap")];
    vi.mocked(listMemory).mockResolvedValue([memory("Hidden speaker", "m1"), memory("Sam")]);
    const { result } = renderHook(() => useExamples("design", true, page));
    await waitFor(() => expect(result.current.join(" ")).toContain("Sam"));
    expect(result.current.join(" ")).toContain("Roadmap");
    expect(result.current.join(" ")).not.toMatch(/Private review|Hidden speaker/);
    expect(listWorkspaceMeetings).not.toHaveBeenCalled();
    act(() => useMeetingStore.setState({ aiPrivateNow: { m2: true } }));
    expect(result.current.join(" ")).not.toContain("Roadmap");
    expect(listMemory).toHaveBeenCalledOnce();
  });

  it("does not fetch suggestions for a conversation being read", async () => {
    const { result } = renderHook(() => useExamples("design", false));
    await act(async () => {});
    expect(result.current).toEqual([]);
    expect(listMemory).not.toHaveBeenCalled();
    expect(listWorkspaceMeetings).not.toHaveBeenCalled();
  });

  it("translates the same data when language changes without refetching", async () => {
    const { result } = renderHook(() => useExamples("design", true));
    await waitFor(() => expect(result.current[0]).toBe('What did we decide in "Kickoff"?'));
    await act(async () => setLanguage("zh-TW"));
    expect(result.current[0]).toContain("決定");
    expect(result.current[0]).toContain("Kickoff");
    expect(listMemory).toHaveBeenCalledOnce();
    expect(listWorkspaceMeetings).toHaveBeenCalledOnce();
  });

  it("does not let another workspace's late memory overwrite the current page", async () => {
    let release!: (v: MemoryItem[]) => void;
    vi.mocked(listMemory).mockReturnValueOnce(new Promise((r) => { release = r; })).mockResolvedValue([memory("Riley")]);
    const a = [meeting("old", "First")];
    const b = [meeting("new", "Second")];
    const { result, rerender } = renderHook((id) => useExamples(id, true, id === "a" ? a : b), { initialProps: "a" });
    rerender("b");
    await waitFor(() => expect(result.current.join(" ")).toContain("Riley"));
    await act(async () => release([memory("Taylor")]));
    expect(result.current.join(" ")).toContain("Second");
    expect(result.current.join(" ")).not.toMatch(/First|Taylor/);
  });

  it("truncates names at code point boundaries, leaving short names intact", () => {
    const long = "X".repeat(46) + "📅 Review";
    const result = buildExamples([meeting("one", long)], []);
    expect(result[0]).toContain("📅…");
    expect(result[0]).not.toMatch(/[\ud800-\udfff]/u);
  });
});
